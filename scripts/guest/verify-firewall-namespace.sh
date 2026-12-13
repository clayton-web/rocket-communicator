#!/bin/bash
# Root CI test. Load the checked-in rules inside a throwaway network namespace,
# run the verifier, and require the marker. A check of those same rules must
# leave the marker in place. Each tamper must fail closed and remove it at
# once, without counting it as an inability or waiting for a second failure.
set -euo pipefail
if [[ "$(id -u)" -ne 0 ]]; then
  echo "firewall namespace test must run as root" >&2
  exit 1
fi
if [[ ! -x /usr/sbin/nft && ! -x /sbin/nft && ! -x /usr/bin/nft ]]; then
  echo "nft is not installed" >&2
  exit 1
fi
here="$(cd "$(dirname "$0")" && pwd)"
install -d -m 0755 -o root -g root /usr/local/lib/rocket/guest /usr/local/sbin
install -m 0644 -o root -g root "$here/firewall.v4.rules" /usr/local/lib/rocket/guest/firewall.v4.rules
install -m 0644 -o root -g root "$here/firewall.v6.rules" /usr/local/lib/rocket/guest/firewall.v6.rules
install -m 0755 "$here/rocket-guest-firewall" /usr/local/sbin/rocket-guest-firewall

unshare --net /bin/bash -s <<'EOF'
set -euo pipefail
marker=/run/rocket/guest-firewall
counter=/run/rocket/firewall-check-failures
suspend=/run/rocket/guest-firewall-suspend
apply() {
  /usr/local/sbin/rocket-guest-firewall
  if [[ ! -f "$marker" ]]; then
    echo "marker was not written" >&2
    exit 1
  fi
}
expect_removed() {
  local name="$1"
  if /usr/local/sbin/rocket-guest-firewall check; then
    echo "tamper ${name} was accepted" >&2
    exit 1
  fi
  if [[ -f "$marker" ]]; then
    echo "tamper ${name} left the marker" >&2
    exit 1
  fi
  if [[ -e "$counter" ]]; then
    echo "tamper ${name} was counted as an inability" >&2
    exit 1
  fi
  echo "tamper ${name} failed closed; marker removed"
  apply
}

apply
echo "canonical compare passed"
echo "marker $(tr '\n' ' ' <"$marker")"
inode="$(stat -c '%i' "$marker")"
text="$(cat "$marker")"
/usr/local/sbin/rocket-guest-firewall check
if [[ "$(stat -c '%i' "$marker")" != "$inode" || "$(cat "$marker")" != "$text" ]]; then
  echo "check replaced the marker" >&2
  exit 1
fi
echo "check left the marker in place"

printf '1\n' >"$counter"
printf 'failures 1\n' >"$suspend"
/usr/local/sbin/rocket-guest-firewall check
if [[ -e "$counter" || -e "$suspend" ]]; then
  echo "a matching check left the counter or the suspend flag" >&2
  exit 1
fi
echo "a matching check cleared the counter and the suspend flag"

iptables -D OUTPUT -j ROCKET_GUEST
iptables -F ROCKET_GUEST
ip6tables -D OUTPUT -j ROCKET_GUEST
ip6tables -F ROCKET_GUEST
expect_removed "output-jump"

nft flush ruleset
expect_removed "nft-flush"

iptables -D ROCKET_GUEST -d 10.0.0.0/8 -j DROP
iptables -I ROCKET_GUEST 1 -d 10.0.0.0/8 -j ACCEPT
expect_removed "drop-to-accept"

ip6tables -D ROCKET_GUEST -d fc00::/7 -j DROP
ip6tables -I ROCKET_GUEST 1 -d fc00::/7 -j ACCEPT
expect_removed "v6-only"
EOF
