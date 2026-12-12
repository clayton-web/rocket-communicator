#!/usr/bin/env bash
# Prepare a Debian arm64 rootfs for the Lima fallback on an arm64 Mac.
# This script does not install or start a VM, and it does not change host
# security settings. Installing Lima needs a separate owner approval.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE="${ROOT}/lima.template.yaml"
ARCH="arm64"
RELEASE="bookworm"
SUBUID_COUNT=64
SLOT_SPAN=16
SLOTS=3
SUBUID_BASE=100000
NODE_VERSION=22.14.0
OUTPUT=""
PLAN=0

usage() {
  echo "usage: build-debian-guest.sh --plan | --output DIR [--release bookworm]" >&2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --plan)
      PLAN=1
      shift
      ;;
    --output)
      OUTPUT="${2:-}"
      shift 2
      ;;
    --release)
      RELEASE="${2:-}"
      shift 2
      ;;
    --install-lima | --install)
      echo "Lima is not installed by this script; that needs separate approval." >&2
      exit 2
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      echo "unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

if [[ ! -f "$TEMPLATE" ]]; then
  echo "lima template is missing" >&2
  exit 2
fi
if ! grep -Fxq 'mounts: []' "$TEMPLATE"; then
  echo "lima template must set mounts: []" >&2
  exit 2
fi
if grep -q '/Users' "$TEMPLATE"; then
  echo "lima template must not reference /Users" >&2
  exit 2
fi
if grep -q 'CAP_SYS_ADMIN' "$TEMPLATE"; then
  echo "lima template must not grant CAP_SYS_ADMIN" >&2
  exit 2
fi
if grep -Eq 'privileged:[[:space:]]*true' "$TEMPLATE"; then
  echo "lima template must not enable privileged mode" >&2
  exit 2
fi
for required in \
  'cpus: 4' \
  'memory: 6GiB' \
  'disk: 40GiB' \
  'nestedVirtualization: false' \
  'mounts: []' \
  'networkOpts: { hostLoopback: false }' \
  "minimumLimaVersion: '2.3.0'" \
  '    proto: any' \
  '  - guestIP: 0.0.0.0' \
  '    guestIPMustBeZero: false'; do
  if ! grep -Fxq "$required" "$TEMPLATE"; then
    echo "lima template missing ${required}" >&2
    exit 2
  fi
done
PROVISION_SCRIPT="${ROOT}/provision-guest.sh"
for required in 'LLMNR=no' 'MulticastDNS=no' '# A launched scenario is confined by its unshare network namespace.'; do
  if ! grep -Fxq "$required" "$PROVISION_SCRIPT"; then
    echo "guest provision script missing ${required}" >&2
    exit 2
  fi
done

plan_text() {
  cat <<EOF
action: prepare-debian-guest
arch: aarch64
debian: ${RELEASE}
debootstrap: debootstrap --arch=${ARCH} --variant=minbase ${RELEASE}
subuid_count: ${SUBUID_COUNT}
slot_span: ${SLOT_SPAN}
slots: ${SLOTS}
subuid: rocket:${SUBUID_BASE}:${SUBUID_COUNT}
packages: uidmap openssl iptables node-${NODE_VERSION} chromium-runtime
user: rocket
setuid: newuidmap newgidmap
cpus: 4
memory: 6GiB
disk: 40GiB
lima_mounts: []
lima_install: no
host_security: unchanged
users_mount: absent
privileged: no
cap_sys_admin: no
host_loopback: false
minimum_lima_version: 2.3.0
port_forward_proto: any
port_forward_guest_ip: 0.0.0.0
llmnr: no
multicast_dns: no
EOF
}

if [[ "$PLAN" == "1" ]]; then
  plan_text
  exit 0
fi

if [[ -z "$OUTPUT" ]]; then
  usage
  exit 2
fi
if [[ "$OUTPUT" == "/" || "$OUTPUT" == "/usr" || "$OUTPUT" == "/etc" ]]; then
  echo "refusing to build into ${OUTPUT}" >&2
  exit 2
fi
if ! command -v debootstrap >/dev/null 2>&1; then
  echo "debootstrap is not on PATH; this script will not install it" >&2
  exit 2
fi

mkdir -p "$OUTPUT"
ROOTFS="${OUTPUT}/rootfs"
debootstrap --arch="${ARCH}" --variant=minbase "${RELEASE}" "$ROOTFS" http://deb.debian.org/debian

PROVISION="${ROOT}/provision-guest.sh"
if [[ ! -f "$PROVISION" ]]; then
  echo "guest provision script is missing" >&2
  exit 2
fi
install -d -m 0755 "${ROOTFS}/tmp"
install -m 0755 "$PROVISION" "${ROOTFS}/tmp/provision-guest.sh"
if [[ -r /etc/resolv.conf ]]; then
  cp /etc/resolv.conf "${ROOTFS}/etc/resolv.conf"
fi
mkdir -p "${ROOTFS}/proc" "${ROOTFS}/sys" "${ROOTFS}/dev"
cleanup_mounts() {
  umount "${ROOTFS}/proc" 2>/dev/null || true
  umount "${ROOTFS}/sys" 2>/dev/null || true
  umount "${ROOTFS}/dev" 2>/dev/null || true
}
trap cleanup_mounts EXIT
mount -t proc proc "${ROOTFS}/proc"
mount -t sysfs sysfs "${ROOTFS}/sys"
mount --bind /dev "${ROOTFS}/dev"
chroot "$ROOTFS" /tmp/provision-guest.sh
rm -f "${ROOTFS}/tmp/provision-guest.sh"
cleanup_mounts
trap - EXIT

# The guest has no /Users and no host home bind.
if [[ -e "${ROOTFS}/Users" ]]; then
  echo "rootfs contains /Users" >&2
  exit 2
fi
if ! grep -q '^rocket:' "${ROOTFS}/etc/passwd"; then
  echo "rocket user was not created" >&2
  exit 2
fi
if ! grep -q "^rocket:${SUBUID_BASE}:${SUBUID_COUNT}$" "${ROOTFS}/etc/subuid"; then
  echo "rocket subuid range was not written" >&2
  exit 2
fi
if ! grep -q "^rocket:${SUBUID_BASE}:${SUBUID_COUNT}$" "${ROOTFS}/etc/subgid"; then
  echo "rocket subgid range was not written" >&2
  exit 2
fi
cp "$TEMPLATE" "${OUTPUT}/lima.yaml"
echo "prepared ${ROOTFS}"
echo "Lima was not installed and no VM was started."
