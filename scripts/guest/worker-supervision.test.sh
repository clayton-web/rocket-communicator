#!/bin/bash
# Stop-script bytes match the provision heredocs, the installed paths agree,
# and a stop exit latches /var/lib/rocket/org-stop.
set -euo pipefail
if [[ "$(id -u)" -ne 0 ]]; then
  echo "worker supervision test must run as root" >&2
  exit 1
fi
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "${here}/../.." && pwd)"
provision="${here}/provision-guest.sh"
python3 - "${provision}" "${here}" <<'PY'
import pathlib, sys
provision = pathlib.Path(sys.argv[1]).read_text()
here = pathlib.Path(sys.argv[2])
for name in (
    "rocket-guest-stop-condition",
    "rocket-guest-stop-record",
    "rocket-guest-worker",
    "rocket-guest-worker.service",
    "rocket-guest-firewall",
):
    text = (here / name).read_text()
    if text not in provision:
        raise SystemExit(f"provision heredoc does not match {name}")
print("stop-script copies match the provisioning heredocs")
PY

rules_dir="$(python3 - "${repo}/packages/execution-host/src/guest-firewall.ts" <<'PY'
import pathlib, re, sys
text = pathlib.Path(sys.argv[1]).read_text()
match = re.search(r"GUEST_FIREWALL_RULES_DIR = '([^']+)'", text)
if not match:
    raise SystemExit("rules dir constant missing")
print(match.group(1))
PY
)"
exec_start="$(awk -F= '/^ExecStart=/{print $2; exit}' "${here}/rocket-guest-worker.service")"
wrapper_target="$(awk '/^exec /{print $3; exit}' "${here}/rocket-guest-worker")"
firewall_v4="$(awk -F= '/^V4=/{print $2; exit}' "${here}/rocket-guest-firewall")"
if [[ "${exec_start}" != "/usr/local/bin/rocket-guest-worker" ]]; then
  echo "unit ExecStart is ${exec_start}" >&2
  exit 1
fi
if [[ "$(dirname "${wrapper_target}")" != "${rules_dir}" ]]; then
  echo "wrapper target ${wrapper_target} is not in ${rules_dir}" >&2
  exit 1
fi
if [[ "${firewall_v4}" != "${rules_dir}/firewall.v4.rules" ]]; then
  echo "firewall unit rules path ${firewall_v4} disagrees with ${rules_dir}" >&2
  exit 1
fi
if ! grep -Fq "cat > ${rules_dir}/firewall.v4.rules" "${provision}"; then
  echo "provision does not install the v4 rules into ${rules_dir}" >&2
  exit 1
fi
if ! grep -Fq "cat > ${rules_dir}/firewall.v6.rules" "${provision}"; then
  echo "provision does not install the v6 rules into ${rules_dir}" >&2
  exit 1
fi
echo "unit ExecStart, wrapper target, and rules path agree"

install -d -m 0755 -o root -g root /var/lib/rocket
rm -f /var/lib/rocket/org-stop
if ! "${here}/rocket-guest-stop-condition"; then
  echo "condition refused a start with no latch" >&2
  exit 1
fi
EXIT_STATUS=1 "${here}/rocket-guest-stop-record"
if [[ -e /var/lib/rocket/org-stop ]]; then
  echo "a fail-closed exit wrote the stop latch" >&2
  exit 1
fi
EXIT_STATUS=77 "${here}/rocket-guest-stop-record"
if ! "${here}/rocket-guest-stop-condition"; then
  :
else
  echo "condition allowed a start while the stop is latched" >&2
  rm -f /var/lib/rocket/org-stop
  exit 1
fi
owner="$(stat -c '%u:%a' /var/lib/rocket)"
if [[ "${owner}" != "0:755" ]]; then
  echo "/var/lib/rocket is ${owner}, want 0:755" >&2
  rm -f /var/lib/rocket/org-stop
  exit 1
fi
rm -f /var/lib/rocket/org-stop
echo "stop latch blocks restart"
