#!/bin/bash
# The stop latch blocks a start, and a non-stop exit does not write it.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(mktemp -d)"
trap 'rm -rf "$root"' EXIT
file="${root}/org-stop"
export ROCKET_ORG_STOP_FILE="${file}"

if ! "${here}/rocket-guest-stop-condition"; then
  echo "condition refused a start with no latch" >&2
  exit 1
fi

EXIT_STATUS=1 "${here}/rocket-guest-stop-record"
if [[ -e "${file}" ]]; then
  echo "a fail-closed exit wrote the stop latch" >&2
  exit 1
fi
if ! "${here}/rocket-guest-stop-condition"; then
  echo "condition refused a start after a non-stop exit" >&2
  exit 1
fi

EXIT_STATUS=77 "${here}/rocket-guest-stop-record"
if ! [[ -f "${file}" ]]; then
  echo "a stop exit did not write the latch" >&2
  exit 1
fi
if "${here}/rocket-guest-stop-condition"; then
  echo "condition allowed a start while the stop is latched" >&2
  exit 1
fi
echo "stop latch blocks restart"

provision="${here}/provision-guest.sh"
for line in \
  'User=rocket' \
  'Environment=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' \
  'KillMode=control-group' \
  'TimeoutStopSec=30' \
  'Restart=on-failure' \
  'RestartSec=15' \
  'RestartPreventExitStatus=77' \
  'Requires=rocket-guest-firewall.service' \
  'After=rocket-guest-firewall.service' \
  'ExecCondition=/usr/local/sbin/rocket-guest-stop-condition' \
  'ExecStartPre=+/usr/local/sbin/rocket-guest-firewall check' \
  'OnUnitInactiveSec=30' \
  'AccuracySec=1s'; do
  if ! grep -Fxq "${line}" "${provision}"; then
    echo "provision is missing: ${line}" >&2
    exit 1
  fi
done
echo "worker unit directives are in the provision script"
