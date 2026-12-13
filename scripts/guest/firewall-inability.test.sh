#!/bin/bash
# Stub the inability counter. No iptables, no unshare.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck disable=SC1091
source "${here}/rocket-guest-firewall"
dir="$(mktemp -d)"
trap 'rm -rf "${dir}"' EXIT
marker="${dir}/marker"
counter="${dir}/counter"
suspend="${dir}/guest-firewall-suspend"
printf 'boot-id x\nhash y\n' >"${marker}"

note_inability "${counter}" "${marker}" "iptables-save" >/tmp/firewall-inability-1.err 2>&1 || true
if [[ ! -f "${marker}" ]]; then
  echo "first inability removed the marker" >&2
  exit 1
fi
if [[ "$(tr -d '[:space:]' <"${counter}")" != "1" ]]; then
  echo "first inability did not record 1" >&2
  exit 1
fi
echo "first inability kept the marker"
if [[ ! -f "${suspend}" ]]; then
  echo "first inability did not write the suspend flag" >&2
  exit 1
fi
if [[ "$(stat -c '%a' "${suspend}")" != "644" ]]; then
  echo "suspend flag mode is $(stat -c '%a' "${suspend}")" >&2
  exit 1
fi
echo "first inability wrote the suspend flag"

alert="$(note_inability "${counter}" "${marker}" "unshare" 2>&1 || true)"
if [[ -f "${marker}" ]]; then
  echo "second inability kept the marker" >&2
  exit 1
fi
if [[ "${alert}" != *ALERT:* ]]; then
  echo "second inability did not log an alert" >&2
  exit 1
fi
if [[ ! -f "${suspend}" ]]; then
  echo "second inability removed the suspend flag" >&2
  exit 1
fi
echo "second inability removed the marker and kept the suspend flag"

note_success "${counter}"
if [[ -e "${counter}" ]]; then
  echo "success did not reset the counter" >&2
  exit 1
fi
if [[ -e "${suspend}" ]]; then
  echo "success did not clear the suspend flag" >&2
  exit 1
fi
printf 'boot-id x\nhash y\n' >"${marker}"
note_inability "${counter}" "${marker}" "ip6tables-save" >/dev/null 2>&1 || true
if [[ ! -f "${marker}" || "$(tr -d '[:space:]' <"${counter}")" != "1" || ! -f "${suspend}" ]]; then
  echo "reset did not make the next inability the first strike" >&2
  exit 1
fi
echo "success reset the inability counter and the suspend flag"

# A flag that cannot be written must not leave a usable marker.
note_success "${counter}"
printf 'boot-id x\nhash y\n' >"${marker}"
alert="$(note_inability "${counter}" "${marker}" "unshare" "${dir}/missing/guest-firewall-suspend" 2>&1 || true)"
if [[ -f "${marker}" || "${alert}" != *"suspend flag could not be written"* ]]; then
  echo "an unwritable suspend flag kept the marker" >&2
  exit 1
fi
echo "an unwritable suspend flag removed the marker"
