#!/bin/bash
# Root CI test. Load the checked-in rules inside a throwaway network namespace,
# run the verifier, and require the marker. Then delete the OUTPUT jump and
# flush the chain, and require the verifier to fail without leaving the marker.
set -euo pipefail
if [[ "$(id -u)" -ne 0 ]]; then
  echo "firewall namespace test must run as root" >&2
  exit 1
fi
here="$(cd "$(dirname "$0")" && pwd)"
install -d -m 0755 /usr/local/lib/rocket /usr/local/sbin
install -m 0644 "$here/firewall.v4.rules" /usr/local/lib/rocket/firewall.v4.rules
install -m 0644 "$here/firewall.v6.rules" /usr/local/lib/rocket/firewall.v6.rules
install -m 0755 "$here/rocket-guest-firewall" /usr/local/sbin/rocket-guest-firewall

unshare --net /bin/bash -s <<'EOF'
set -euo pipefail
/usr/local/sbin/rocket-guest-firewall
if [[ ! -f /run/rocket/guest-firewall ]]; then
  echo "marker was not written" >&2
  exit 1
fi
echo "canonical compare passed"
echo "marker $(tr '\n' ' ' </run/rocket/guest-firewall)"
iptables -D OUTPUT -j ROCKET_GUEST
iptables -F ROCKET_GUEST
ip6tables -D OUTPUT -j ROCKET_GUEST
ip6tables -F ROCKET_GUEST
if /usr/local/sbin/rocket-guest-firewall check; then
  echo "tamper was accepted" >&2
  exit 1
fi
if [[ -f /run/rocket/guest-firewall ]]; then
  echo "marker survived tamper" >&2
  exit 1
fi
echo "tamper failed closed; marker removed"
EOF
