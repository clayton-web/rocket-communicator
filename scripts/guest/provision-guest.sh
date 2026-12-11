#!/bin/bash
# Install the confined execution host inside a Debian guest. Run this as root
# in the guest, not on the Mac. It does not add Linux capabilities.
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive

NODE_VERSION=22.14.0
# From https://nodejs.org/dist/v22.14.0/SHASUMS256.txt
NODE_SHA256_ARM64=08bfbf538bad0e8cbb0269f0173cca28d705874a67a22f60b57d99dc99e30050
NODE_SHA256_X64=69b09dba5c8dcb05c4e4273a4340db1005abeafe3927efda2bc5b249e80437ec
SUBUID_BASE=100000
SUBUID_COUNT=64
SLOT_SPAN=16
SLOTS=3

# systemd-resolved otherwise listens for LLMNR (5355) and mDNS (5353), and Lima
# publishes those listeners on the host. Apply this before the idempotent exit
# so a later run still turns them off.
install -d -m 0755 /etc/systemd/resolved.conf.d
cat >/etc/systemd/resolved.conf.d/rocket.conf <<'EOF'
[Resolve]
LLMNR=no
MulticastDNS=no
EOF
if command -v systemctl >/dev/null 2>&1; then
  systemctl try-reload-or-restart systemd-resolved.service || true
fi

# Not enforced. This file is not a packet filter and denies nothing.
# A launched scenario is confined by its unshare network namespace.
# Write it once. Rewriting it on later boots wiped operator notes.
install -d -m 0755 /etc/rocket
if [[ ! -f /etc/rocket/network-deny ]]; then
  cat >/etc/rocket/network-deny <<'EOF'
# Not enforced. This file is not a packet filter and denies nothing.
# A launched scenario is confined by its unshare network namespace.
EOF
fi

rocket_path() {
  local home file
  home="$(getent passwd rocket 2>/dev/null | awk -F: 'NR==1 { print $6 }')"
  if [[ -z "$home" || ! -d "$home" ]]; then
    return 0
  fi
  file="${home}/.profile"
  if [[ -f "$file" ]] && grep -q '/usr/sbin' "$file"; then
    return 0
  fi
  # Login shells only. A service does not read this file; its unit must set PATH.
  printf '%s\n' 'PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin${PATH:+:$PATH}"' 'export PATH' >>"$file"
  chown rocket:rocket "$file" || true
}

install_firewall_files() {
  install -d -m 0755 /usr/local/sbin /etc/systemd/system/sysinit.target.wants /etc/systemd/system/multi-user.target.wants
  rm -f /etc/systemd/system/network-pre.target.wants/rocket-guest-firewall.service
  cat >/usr/local/sbin/rocket-guest-firewall <<'FIREWALL'
#!/bin/bash
# Apply the guest drops atomically, then attest them for the rocket user.
# The worker does not run iptables. It trusts only this root-owned file.
set -euo pipefail
tool() {
  local name="$1"
  local dir
  for dir in /usr/sbin /sbin /usr/bin /bin; do
    if [[ -x "${dir}/${name}" ]]; then
      printf '%s\n' "${dir}/${name}"
      return 0
    fi
  done
  echo "missing ${name}" >&2
  return 1
}
# rocket-firewall-canon-begin
CANON="$(cat <<'CANON'
-A ROCKET_GUEST -o lo -j RETURN
-A ROCKET_GUEST -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
-A ROCKET_GUEST -p udp -d 192.168.5.3 --dport 53 -j RETURN
-A ROCKET_GUEST -p tcp -d 192.168.5.3 --dport 53 -j RETURN
-A ROCKET_GUEST -p udp -d 192.168.5.2 --dport 53 -j RETURN
-A ROCKET_GUEST -p tcp -d 192.168.5.2 --dport 53 -j RETURN
-A ROCKET_GUEST -p udp --dport 67 -j RETURN
-A ROCKET_GUEST -p udp --dport 68 -j RETURN
-A ROCKET_GUEST -d 0.0.0.0/8 -j DROP
-A ROCKET_GUEST -d 10.0.0.0/8 -j DROP
-A ROCKET_GUEST -d 127.0.0.0/8 -j DROP
-A ROCKET_GUEST -d 100.64.0.0/10 -j DROP
-A ROCKET_GUEST -d 169.254.0.0/16 -j DROP
-A ROCKET_GUEST -d 172.16.0.0/12 -j DROP
-A ROCKET_GUEST -d 192.0.0.0/24 -j DROP
-A ROCKET_GUEST -d 192.0.2.0/24 -j DROP
-A ROCKET_GUEST -d 192.168.0.0/16 -j DROP
-A ROCKET_GUEST -d 198.18.0.0/15 -j DROP
-A ROCKET_GUEST -d 198.51.100.0/24 -j DROP
-A ROCKET_GUEST -d 203.0.113.0/24 -j DROP
-A ROCKET_GUEST -d 240.0.0.0/4 -j DROP
---
-A ROCKET_GUEST -o lo -j RETURN
-A ROCKET_GUEST -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
-A ROCKET_GUEST -p ipv6-icmp --icmpv6-type 133 -j RETURN
-A ROCKET_GUEST -p ipv6-icmp --icmpv6-type 134 -j RETURN
-A ROCKET_GUEST -p ipv6-icmp --icmpv6-type 135 -j RETURN
-A ROCKET_GUEST -p ipv6-icmp --icmpv6-type 136 -j RETURN
-A ROCKET_GUEST -d fc00::/7 -j DROP
-A ROCKET_GUEST -d fe80::/10 -j DROP
CANON
)"
# rocket-firewall-canon-end
V4="${CANON%%---*}"
V6="${CANON#*---$'\n'}"
restore_family() {
  local restore="$1"
  local rules="$2"
  "$restore" <<EOF
*filter
:INPUT ACCEPT [0:0]
:FORWARD ACCEPT [0:0]
:OUTPUT ACCEPT [0:0]
:ROCKET_GUEST - [0:0]
${rules}-A OUTPUT -j ROCKET_GUEST
COMMIT
EOF
}
verify_family() {
  local save="$1"
  local expected="$2"
  local first actual
  first="$(printf '%s\n' "$save" | awk '/^-A OUTPUT / { print; exit }')"
  [[ "$first" == "-A OUTPUT -j ROCKET_GUEST" ]] || return 1
  actual="$(printf '%s\n' "$save" | awk '/^-A ROCKET_GUEST /')"
  [[ "${actual}"$'\n' == "$expected" ]] || return 1
}
IPT="$(tool iptables)"
IP6="$(tool ip6tables)"
RESTORE="$(tool iptables-restore)"
RESTORE6="$(tool ip6tables-restore)"
restore_family "$RESTORE" "$V4"
restore_family "$RESTORE6" "$V6"
verify_family "$("$IPT" -S)" "$V4"
verify_family "$("$IP6" -S)" "$V6"
install -d -m 0755 /run/rocket
digest="$(printf '%s' "$CANON" | sha256sum | awk '{print $1}')"
stamp="$(date +%s%3N)"
boot="$(tr -d '[:space:]' </proc/sys/kernel/random/boot_id)"
tmp="$(mktemp /run/rocket/guest-firewall.XXXXXX)"
printf 'boot-id %s\nat %s\ndigest %s\n' "$boot" "$stamp" "$digest" >"$tmp"
chown root:root "$tmp"
chmod 0444 "$tmp"
mv -f "$tmp" /run/rocket/guest-firewall
FIREWALL
  chmod 0755 /usr/local/sbin/rocket-guest-firewall
  cat >/etc/systemd/system/rocket-guest-firewall.service <<'EOF'
[Unit]
Description=Drop guest traffic to private addresses and the Lima host gateway
DefaultDependencies=no
After=local-fs.target
Before=network-pre.target
Before=sysinit.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/rocket-guest-firewall

[Install]
WantedBy=sysinit.target
WantedBy=multi-user.target
EOF
  ln -sfn /etc/systemd/system/rocket-guest-firewall.service \
    /etc/systemd/system/sysinit.target.wants/rocket-guest-firewall.service
  ln -sfn /etc/systemd/system/rocket-guest-firewall.service \
    /etc/systemd/system/multi-user.target.wants/rocket-guest-firewall.service
}

install_firewall_files
rocket_path

if [[ -f /etc/rocket/provisioned ]] \
  && [[ "$(tr -d '[:space:]' </etc/rocket/provisioned)" == "${NODE_VERSION}" ]] \
  && node --version 2>/dev/null | grep -q "^v${NODE_VERSION}$" \
  && test -u /usr/bin/newuidmap \
  && test -u /usr/bin/newgidmap \
  && id rocket >/dev/null 2>&1 \
  && [[ -x /usr/sbin/iptables ]] \
  && [[ -x /usr/sbin/ip6tables ]] \
  && [[ -x /usr/local/sbin/rocket-guest-firewall ]]; then
  /usr/local/sbin/rocket-guest-firewall
  exit 0
fi

PACKAGES=(
  uidmap
  openssl
  iptables
  ca-certificates
  curl
  xz-utils
  passwd
  libasound2
  libatk-bridge2.0-0
  libatk1.0-0
  libatspi2.0-0
  libcairo2
  libcups2
  libdbus-1-3
  libdrm2
  libgbm1
  libglib2.0-0
  libnspr4
  libnss3
  libpango-1.0-0
  libx11-6
  libxcb1
  libxcomposite1
  libxdamage1
  libxext6
  libxfixes3
  libxkbcommon0
  libxrandr2
  libxshmfence1
)

apt-get update
apt-get install -y --no-install-recommends "${PACKAGES[@]}"

machine="$(dpkg --print-architecture)"
case "${machine}" in
  arm64) node_arch="arm64" ;;
  amd64) node_arch="x64" ;;
  *)
    echo "unsupported guest architecture: ${machine}" >&2
    exit 1
    ;;
esac
tarball="node-v${NODE_VERSION}-linux-${node_arch}.tar.xz"
case "${node_arch}" in
  arm64) expected="${NODE_SHA256_ARM64}" ;;
  x64) expected="${NODE_SHA256_X64}" ;;
esac
tmp="$(mktemp)"
curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/${tarball}" -o "${tmp}"
actual="$(sha256sum "${tmp}" | awk '{print $1}')"
if [[ "${actual}" != "${expected}" ]]; then
  rm -f "${tmp}"
  echo "node tarball checksum mismatch" >&2
  exit 1
fi
tar -xJf "${tmp}" -C /usr/local --strip-components=1
rm -f "${tmp}"
node --version | grep -q "^v${NODE_VERSION}"

if ! id rocket >/dev/null 2>&1; then
  useradd --create-home --user-group --shell /bin/bash rocket
fi
rocket_path
/usr/local/sbin/rocket-guest-firewall

cat >/etc/subuid <<EOF
root:65536:65536
rocket:${SUBUID_BASE}:${SUBUID_COUNT}
EOF
cp /etc/subuid /etc/subgid

chmod u+s /usr/bin/newuidmap /usr/bin/newgidmap
test -u /usr/bin/newuidmap
test -u /usr/bin/newgidmap

install -d -m 0755 /etc/rocket
cat >/etc/rocket/slots <<EOF
range ${SUBUID_COUNT}
span ${SLOT_SPAN}
slots ${SLOTS}
base ${SUBUID_BASE}
EOF
printf '%s\n' "${NODE_VERSION}" >/etc/rocket/provisioned
