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
  install -d -m 0755 -o root -g root /usr/local/lib/rocket/guest /var/lib/rocket
  cat > /usr/local/lib/rocket/guest/firewall.v4.rules <<'ENDV4'
*filter
:INPUT ACCEPT [0:0]
:FORWARD ACCEPT [0:0]
:OUTPUT ACCEPT [0:0]
:ROCKET_GUEST - [0:0]
-A ROCKET_GUEST -o lo -j RETURN
-A ROCKET_GUEST -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
-A ROCKET_GUEST -p udp -d 192.168.5.3 --dport 53 -j RETURN
-A ROCKET_GUEST -p tcp -d 192.168.5.3 --dport 53 -j RETURN
-A ROCKET_GUEST -p udp -d 192.168.5.2 --dport 53 -j RETURN
-A ROCKET_GUEST -p tcp -d 192.168.5.2 --dport 53 -j RETURN
-A ROCKET_GUEST -p udp -d 192.168.5.2 --dport 67 -j RETURN
-A ROCKET_GUEST -p udp -d 192.168.5.2 --dport 68 -j RETURN
-A ROCKET_GUEST -p udp -d 192.168.5.255 --dport 67 -j RETURN
-A ROCKET_GUEST -p udp -d 192.168.5.255 --dport 68 -j RETURN
-A ROCKET_GUEST -p udp -d 255.255.255.255 --dport 67 -j RETURN
-A ROCKET_GUEST -p udp -d 255.255.255.255 --dport 68 -j RETURN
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
-A OUTPUT -j ROCKET_GUEST
COMMIT
ENDV4
  cat > /usr/local/lib/rocket/guest/firewall.v6.rules <<'ENDV6'
*filter
:INPUT ACCEPT [0:0]
:FORWARD ACCEPT [0:0]
:OUTPUT ACCEPT [0:0]
:ROCKET_GUEST - [0:0]
-A ROCKET_GUEST -o lo -j RETURN
-A ROCKET_GUEST -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
-A ROCKET_GUEST -p ipv6-icmp --icmpv6-type 133 -j RETURN
-A ROCKET_GUEST -p ipv6-icmp --icmpv6-type 134 -j RETURN
-A ROCKET_GUEST -p ipv6-icmp --icmpv6-type 135 -j RETURN
-A ROCKET_GUEST -p ipv6-icmp --icmpv6-type 136 -j RETURN
-A ROCKET_GUEST -d fc00::/7 -j DROP
-A ROCKET_GUEST -d fe80::/10 -j DROP
-A OUTPUT -j ROCKET_GUEST
COMMIT
ENDV6
  chown root:root /usr/local/lib/rocket/guest /usr/local/lib/rocket/guest/firewall.v4.rules /usr/local/lib/rocket/guest/firewall.v6.rules /var/lib/rocket
  chmod 0755 /usr/local/lib/rocket/guest /var/lib/rocket
  chmod 0644 /usr/local/lib/rocket/guest/firewall.v4.rules /usr/local/lib/rocket/guest/firewall.v6.rules
  cat >/usr/local/sbin/rocket-guest-firewall <<'FIREWALL'
#!/bin/bash
# Load the authoritative ruleset and attest it. The worker does not run iptables.
# The checked-in file is not iptables-save's canonical text. This renders that
# file in a throwaway network namespace and compares the live save to that
# rendering. `check` compares without loading. A rules mismatch removes the
# marker immediately. An inability to run the check (missing tool, unshare,
# or save failure) must happen twice in a row before the marker is removed.
# The first one writes the suspend flag: the worker claims and launches no new
# task and the gate forwards no consequential request until a check matches.
# The oneshot calls this with no argument, which loads first.
set -euo pipefail
V4=/usr/local/lib/rocket/guest/firewall.v4.rules
V6=/usr/local/lib/rocket/guest/firewall.v6.rules
MARKER=/run/rocket/guest-firewall
COUNTER=/run/rocket/firewall-check-failures
SUSPEND=/run/rocket/guest-firewall-suspend

# Root-owned flag beside the counter. Any failure is returned to the caller.
write_suspend() {
  local suspend="$1" count="$2" tmp
  tmp="$(mktemp "$(dirname "${suspend}")/guest-firewall-suspend.XXXXXX")" || return 1
  printf 'failures %s\n' "${count}" >"${tmp}" &&
    chmod 0644 "${tmp}" &&
    { [[ "$(id -u)" -ne 0 ]] || chown root:root "${tmp}"; } &&
    mv -f "${tmp}" "${suspend}" && return 0
  rm -f "${tmp}"
  return 1
}

note_inability() {
  local counter="$1" marker="$2" reason="$3"
  local suspend="${4:-$(dirname "$1")/guest-firewall-suspend}"
  local count=0 dir tmp
  echo "firewall check inability: ${reason}" >&2
  if [[ -f "${counter}" ]]; then
    count="$(tr -d '[:space:]' < "${counter}")"
    [[ "${count}" =~ ^[0-9]+$ ]] || count=0
  fi
  count=$((count + 1))
  dir="$(dirname "${counter}")"
  install -d -m 0755 "${dir}"
  tmp="$(mktemp "${dir}/firewall-check-failures.XXXXXX")"
  printf '%s\n' "${count}" >"${tmp}"
  chmod 0644 "${tmp}"
  if [[ "$(id -u)" -eq 0 ]]; then
    chown root:root "${tmp}"
  fi
  mv -f "${tmp}" "${counter}"
  if ! write_suspend "${suspend}" "${count}"; then
    rm -f "${marker}"
    echo "ALERT: guest firewall suspend flag could not be written; marker removed" >&2
  fi
  if [[ "${count}" -ge 2 ]]; then
    rm -f "${marker}"
    echo "ALERT: guest firewall could not be checked twice; marker removed" >&2
  fi
}

note_success() {
  rm -f "$1" "${2:-$(dirname "$1")/guest-firewall-suspend}"
}

if [[ "${BASH_SOURCE[0]}" != "$0" ]]; then
  return 0
fi

mode="${1:-apply}"

tool() {
  local name="$1" dir
  for dir in /usr/sbin /sbin /usr/bin /bin; do
    if [[ -x "${dir}/${name}" ]]; then
      printf '%s\n' "${dir}/${name}"
      return 0
    fi
  done
  echo "missing ${name}" >&2
  return 1
}
normalize() {
  grep -v '^#' | sed -E 's/\[[0-9]+:[0-9]+\]/[0:0]/g; s/[[:space:]]+$//' | sed '/^$/d'
}
canonical_save() {
  local restore="$1" save="$2" rules="$3"
  "$UNSHARE" --net /bin/bash -c '
    set -euo pipefail
    "$1" <"$3"
    "$2" -t filter
  ' bash "$restore" "$save" "$rules"
}

IPT="$(tool iptables-restore)" || {
  note_inability "${COUNTER}" "${MARKER}" "iptables-restore"
  exit 1
}
IP6="$(tool ip6tables-restore)" || {
  note_inability "${COUNTER}" "${MARKER}" "ip6tables-restore"
  exit 1
}
SAVE4="$(tool iptables-save)" || {
  note_inability "${COUNTER}" "${MARKER}" "iptables-save"
  exit 1
}
SAVE6="$(tool ip6tables-save)" || {
  note_inability "${COUNTER}" "${MARKER}" "ip6tables-save"
  exit 1
}
UNSHARE="$(tool unshare)" || {
  note_inability "${COUNTER}" "${MARKER}" "unshare"
  exit 1
}

if [[ "${mode}" == "apply" ]]; then
  if ! "${IPT}" <"${V4}" || ! "${IP6}" <"${V6}"; then
    rm -f "${MARKER}"
    echo "firewall load failed" >&2
    exit 1
  fi
elif [[ "${mode}" != "check" ]]; then
  echo "unknown firewall mode: ${mode}" >&2
  exit 1
fi

live4="$("${SAVE4}" -t filter | normalize)" || {
  note_inability "${COUNTER}" "${MARKER}" "iptables-save"
  exit 1
}
live6="$("${SAVE6}" -t filter | normalize)" || {
  note_inability "${COUNTER}" "${MARKER}" "ip6tables-save"
  exit 1
}
canon4="$(canonical_save "${IPT}" "${SAVE4}" "${V4}" | normalize)" || {
  note_inability "${COUNTER}" "${MARKER}" "unshare"
  exit 1
}
canon6="$(canonical_save "${IP6}" "${SAVE6}" "${V6}" | normalize)" || {
  note_inability "${COUNTER}" "${MARKER}" "unshare"
  exit 1
}
if [[ "${live4}" != "${canon4}" || "${live6}" != "${canon6}" ]]; then
  rm -f "${MARKER}" "${COUNTER}"
  echo "live firewall rules differ from the canonical save" >&2
  diff -u <(printf '%s\n' "${canon4}") <(printf '%s\n' "${live4}") >&2 || true
  diff -u <(printf '%s\n' "${canon6}") <(printf '%s\n' "${live6}") >&2 || true
  exit 1
fi

note_success "${COUNTER}" "${SUSPEND}"
hash="$(cat "${V4}" "${V6}" | sha256sum | awk '{print $1}')"
boot="$(tr -d '[:space:]' </proc/sys/kernel/random/boot_id)"
next="$(printf 'boot-id %s\nhash %s\n' "${boot}" "${hash}")"
if [[ "${mode}" == "check" && -f "${MARKER}" && "$(cat "${MARKER}")" == "${next}" ]]; then
  exit 0
fi
install -d -m 0755 /run/rocket
tmp="$(mktemp /run/rocket/guest-firewall.XXXXXX)"
printf '%s' "${next}" >"${tmp}"
chown root:root "${tmp}"
chmod 0444 "${tmp}"
mv -f "${tmp}" "${MARKER}"
FIREWALL
  chmod 0755 /usr/local/sbin/rocket-guest-firewall
  cat >/etc/systemd/system/rocket-guest-firewall.service <<'EOF'
[Unit]
Description=Drop guest traffic to private addresses and the Lima host gateway
DefaultDependencies=no
After=local-fs.target
Before=network-pre.target
Before=sysinit.target
Wants=network-pre.target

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

  install -d -m 0755 /usr/local/bin /etc/systemd/system/timers.target.wants
  cat > /usr/local/sbin/rocket-guest-stop-condition <<'STOP_CONDITION'
#!/bin/bash
# Exit 0 when the worker may start. A latched stop refuses the start.
set -euo pipefail
if [[ -e /var/lib/rocket/org-stop ]]; then
  echo "org stop is latched" >&2
  exit 1
fi
STOP_CONDITION
  chmod 0755 /usr/local/sbin/rocket-guest-stop-condition
  cat > /usr/local/sbin/rocket-guest-stop-record <<'STOP_RECORD'
#!/bin/bash
# Record a durable stop when the worker exits because it was stopped.
# Other exit statuses must not latch, so a fail-closed exit can still restart.
set -euo pipefail
if [[ "${EXIT_STATUS:-}" != "77" ]]; then
  exit 0
fi
install -d -m 0755 -o root -g root /var/lib/rocket
printf 'stopped\n' >/var/lib/rocket/org-stop
chown root:root /var/lib/rocket/org-stop
chmod 0644 /var/lib/rocket/org-stop
STOP_RECORD
  chmod 0755 /usr/local/sbin/rocket-guest-stop-record
  cat > /usr/local/bin/rocket-guest-worker <<'WORKER_BIN'
#!/bin/bash
# Live worker. The unit supplies PATH and /etc/rocket/worker.env.
# That file is root:root mode 0600 and is not written by this script.
set -euo pipefail
exec /usr/local/bin/node /usr/local/lib/rocket/guest/cli.js --live \
  --worker-id "${ROCKET_WORKER_ID}" \
  --organization-id "${ROCKET_ORGANIZATION_ID}"
WORKER_BIN
  chmod 0755 /usr/local/bin/rocket-guest-worker
  cat > /etc/systemd/system/rocket-guest-worker.service <<'WORKER_UNIT'
[Unit]
Description=Rocket guest execution worker
Requires=rocket-guest-firewall.service
After=rocket-guest-firewall.service
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
Type=simple
User=rocket
Group=rocket
Environment=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
EnvironmentFile=/etc/rocket/worker.env
ExecCondition=/usr/local/sbin/rocket-guest-stop-condition
ExecStartPre=+/usr/local/sbin/rocket-guest-firewall check
ExecStart=/usr/local/bin/rocket-guest-worker
ExecStopPost=+/usr/local/sbin/rocket-guest-stop-record
Restart=on-failure
RestartSec=15
RestartPreventExitStatus=77
KillMode=control-group
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
WORKER_UNIT
  chmod 0644 /etc/systemd/system/rocket-guest-worker.service
  cat > /etc/systemd/system/rocket-guest-firewall-check.service <<'CHECK_UNIT'
[Unit]
Description=Compare the live guest firewall to the authoritative rules

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/rocket-guest-firewall check
CHECK_UNIT
  chmod 0644 /etc/systemd/system/rocket-guest-firewall-check.service
  cat > /etc/systemd/system/rocket-guest-firewall-check.timer <<'CHECK_TIMER'
[Unit]
Description=Re-check the guest firewall about every 30 seconds

[Timer]
OnBootSec=30
OnUnitInactiveSec=30
AccuracySec=1s

[Install]
WantedBy=timers.target
CHECK_TIMER
  chmod 0644 /etc/systemd/system/rocket-guest-firewall-check.timer
  ln -sfn /etc/systemd/system/rocket-guest-worker.service \
    /etc/systemd/system/multi-user.target.wants/rocket-guest-worker.service
  ln -sfn /etc/systemd/system/rocket-guest-firewall-check.timer \
    /etc/systemd/system/timers.target.wants/rocket-guest-firewall-check.timer
  if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
    systemctl daemon-reload
    systemctl enable rocket-guest-firewall.service
    systemctl enable rocket-guest-worker.service
    systemctl enable --now rocket-guest-firewall-check.timer
  fi
}

run_guest_firewall() {
  local marker=/run/rocket/guest-firewall
  if [[ -f "${marker}" && ! -L "${marker}" ]]; then
    local uid mode boot marker_boot marker_hash
    uid="$(stat -c '%u' "${marker}")"
    mode="$(stat -c '%a' "${marker}")"
    boot="$(tr -d '[:space:]' </proc/sys/kernel/random/boot_id)"
    marker_boot="$(awk '$1 == "boot-id" { print $2; exit }' "${marker}")"
    marker_hash="$(awk '$1 == "hash" { print $2; exit }' "${marker}")"
    if [[ "${uid}" == "0" && "${mode}" == "444" && "${marker_boot}" == "${boot}" && "${marker_hash}" =~ ^[0-9a-f]{64}$ ]]; then
      /usr/local/sbin/rocket-guest-firewall check
      return
    fi
  fi
  /usr/local/sbin/rocket-guest-firewall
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
  run_guest_firewall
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
run_guest_firewall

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
