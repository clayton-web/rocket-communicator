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
install -d -m 0755 /etc/rocket
cat >/etc/rocket/network-deny <<'EOF'
# Not enforced. This file is not a packet filter and denies nothing.
# A launched scenario is confined by its unshare network namespace.
EOF

if [[ -f /etc/rocket/provisioned ]] \
  && [[ "$(tr -d '[:space:]' </etc/rocket/provisioned)" == "${NODE_VERSION}" ]] \
  && node --version 2>/dev/null | grep -q "^v${NODE_VERSION}$" \
  && test -u /usr/bin/newuidmap \
  && test -u /usr/bin/newgidmap \
  && id rocket >/dev/null 2>&1; then
  exit 0
fi

PACKAGES=(
  uidmap
  openssl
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
