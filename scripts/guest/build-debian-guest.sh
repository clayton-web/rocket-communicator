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
if ! grep -qx 'mounts: \[\]' "$TEMPLATE"; then
  echo "lima template must set mounts: []" >&2
  exit 2
fi
if grep -q '/Users' "$TEMPLATE"; then
  echo "lima template must not reference /Users" >&2
  exit 2
fi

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
lima_mounts: []
lima_install: no
host_security: unchanged
users_mount: absent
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

install -d -m 0755 "${ROOTFS}/etc/rocket"
cat >"${ROOTFS}/etc/subuid" <<EOF
root:65536:65536
rocket:${SUBUID_BASE}:${SUBUID_COUNT}
EOF
cp "${ROOTFS}/etc/subuid" "${ROOTFS}/etc/subgid"
cat >"${ROOTFS}/etc/rocket/slots" <<EOF
range ${SUBUID_COUNT}
span ${SLOT_SPAN}
slots ${SLOTS}
base ${SUBUID_BASE}
EOF
cat >"${ROOTFS}/etc/rocket/network-deny" <<EOF
# Filled on the Mac before a credential is placed. Empty denies nothing extra.
# gateway <guest-host-gateway>
# mac-lan <cidr>
EOF
# The guest has no /Users and no host home bind.
if [[ -e "${ROOTFS}/Users" ]]; then
  echo "rootfs contains /Users" >&2
  exit 2
fi
cp "$TEMPLATE" "${OUTPUT}/lima.yaml"
echo "prepared ${ROOTFS}"
echo "Lima was not installed and no VM was started."
