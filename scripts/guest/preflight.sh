#!/usr/bin/env bash
# Read-only preflight for a Lima VM test session.
#
# Run this on the host as the first step, before any test command:
#   scripts/guest/preflight.sh [vm-name]
# Default vm name: rocket-guest.
# The s2 package script does that, then runs the tests:
#   pnpm --filter @aicaa/s2-action test:vm
#
# Prints one PASS or FAIL line per check. Exits 1 if any check fails.
# Does not install packages, write guest files, edit lima.yaml, start or stop
# the VM, or execute the firewall oneshot.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PROVISION="${ROOT}/scripts/guest/provision-guest.sh"
RULES_V4="${ROOT}/scripts/guest/firewall.v4.rules"
RULES_V6="${ROOT}/scripts/guest/firewall.v6.rules"
VM="${1:-rocket-guest}"
FAILURES=0
LISTENER_PID=""

say() {
  printf '%s\n' "$1"
  case "$1" in
    FAIL*) FAILURES=$((FAILURES + 1)) ;;
  esac
}

cleanup() {
  if [[ -n "${LISTENER_PID}" ]]; then
    kill "${LISTENER_PID}" 2>/dev/null || true
    wait "${LISTENER_PID}" 2>/dev/null || true
    LISTENER_PID=""
  fi
  if [[ -n "${guest_err:-}" && -f "${guest_err}" ]]; then
    rm -f "${guest_err}"
  fi
}
trap cleanup EXIT

# Bash 3.2 (macOS /bin/bash) has no namerefs. Strip one layer of JSON quotes.
strip_json() {
  local value="$1"
  value="${value%"${value##*[![:space:]]}"}"
  value="${value#"${value%%[![:space:]]*}"}"
  if [[ "${value}" == \"*\" ]]; then
    value="${value#\"}"
    value="${value%\"}"
    value="${value//\\\//\/}"
  fi
  printf '%s' "${value}"
}

expected_node_major() {
  local line version
  line="$(grep -E '^NODE_VERSION=[0-9]+\.[0-9]+\.[0-9]+$' "${PROVISION}" | head -n 1)"
  version="${line#NODE_VERSION=}"
  printf '%s' "${version%%.*}"
}

# sha256 of the v4 file bytes followed by the v6 file bytes.
# guest-firewall.ts rulesetHash() does the same concatenation.
repo_ruleset_hash() {
  local sum=""
  if [[ ! -f "${RULES_V4}" || ! -f "${RULES_V6}" ]]; then
    return 1
  fi
  if command -v sha256sum >/dev/null 2>&1; then
    sum="$(cat "${RULES_V4}" "${RULES_V6}" | sha256sum | awk '{ print $1 }')"
  elif command -v shasum >/dev/null 2>&1; then
    sum="$(cat "${RULES_V4}" "${RULES_V6}" | shasum -a 256 | awk '{ print $1 }')"
  else
    return 1
  fi
  if [[ ! "${sum}" =~ ^[0-9a-f]{64}$ ]]; then
    return 1
  fi
  printf '%s' "${sum}"
}

yaml_problem() {
  local file="$1"
  local line
  local -a required
  required=(
    'mounts: []'
    'networkOpts: { hostLoopback: false }'
    '  - guestIP: 0.0.0.0'
    '    guestIPMustBeZero: false'
    '    guestPortRange: [1, 65535]'
    '    proto: any'
    '    ignore: true'
  )
  if [[ ! -f "${file}" ]]; then
    printf 'missing %s' "${file}"
    return 1
  fi
  for line in "${required[@]}"; do
    if ! grep -Fxq "${line}" "${file}"; then
      printf 'missing exact line: %s' "${line}"
      return 1
    fi
  done
  if grep -q 'hostLoopback: true' "${file}"; then
    printf 'hostLoopback is true'
    return 1
  fi
  if grep -q '/Users' "${file}"; then
    printf 'references /Users'
    return 1
  fi
  return 0
}

lima_yq() {
  local expr="$1"
  local err out rc
  err="$(mktemp)"
  set +e
  out="$(limactl list --json "${VM}" --yq "${expr}" 2>"${err}")"
  rc=$?
  set -e
  if [[ "${rc}" -ne 0 ]]; then
    LIMA_ERR="$(tr '\n' ' ' < "${err}")"
    rm -f "${err}"
    return "${rc}"
  fi
  rm -f "${err}"
  strip_json "${out}"
}

judge_loopback_text() {
  local text="$1"
  local lower
  lower="$(printf '%s' "${text}" | tr '[:upper:]' '[:lower:]')"
  case "${text}" in
    OPEN*)
      printf 'FAIL host-loopback: guest reached the host loopback listener (%s)\n' "${text}"
      return 0
      ;;
    CLOSED*)
      case "${lower}" in
        *'name or service'* | *servname* | *'could not resolve'* | *'name resolution'* | *'temporary failure'*)
          printf 'FAIL host-loopback: host.lima.internal did not resolve (%s)\n' "${text}"
          return 0
          ;;
        *refused* | *unreachable* | *'timed out'* | *timeout*)
          printf 'PASS host-loopback: guest could not open host.lima.internal (%s)\n' "${text}"
          return 0
          ;;
      esac
      case "${text}" in
        'CLOSED 124'* | *' 124 '*)
          printf 'PASS host-loopback: guest could not open host.lima.internal (%s)\n' "${text}"
          return 0
          ;;
      esac
      printf 'FAIL host-loopback: probe was not a refusal (%s)\n' "${text}"
      return 0
      ;;
    *)
      printf 'FAIL host-loopback: unexpected probe result (%s)\n' "${text}"
      return 0
      ;;
  esac
}

start_loopback_listener() {
  local port="$1"
  perl -MIO::Socket::INET -e '
    my $port = shift;
    my $srv = IO::Socket::INET->new(
      LocalAddr => "127.0.0.1",
      LocalPort => $port,
      Proto => "tcp",
      Listen => 1,
      Reuse => 1,
    ) or die "bind: $!\n";
    $SIG{TERM} = sub { exit 0 };
    $SIG{PIPE} = "IGNORE";
    while (my $client = $srv->accept) {
      print $client "rocket-host-loopback\n";
      close $client;
    }
  ' "${port}" &
  LISTENER_PID=$!
}

local_loopback_banner() {
  local port="$1"
  perl -MIO::Socket::INET -e '
    my $port = shift;
    my $client = IO::Socket::INET->new(
      PeerAddr => "127.0.0.1",
      PeerPort => $port,
      Proto => "tcp",
      Timeout => 2,
    ) or exit 1;
    my $line = <$client>;
    print $line if defined $line;
  ' "${port}" 2>/dev/null || true
}

pick_loopback_port() {
  perl -MIO::Socket::INET -e '
    my $sock = IO::Socket::INET->new(
      LocalAddr => "127.0.0.1",
      LocalPort => 0,
      Proto => "tcp",
      Listen => 1,
      Reuse => 1,
    ) or die "bind: $!\n";
    print $sock->sockport;
  '
}

check_loopback() {
  local port ready attempt banner probe
  if ! command -v perl >/dev/null 2>&1; then
    say "FAIL host-loopback: perl is not on the host, so the loopback probe cannot bind 127.0.0.1"
    return
  fi
  port="$(pick_loopback_port)"
  start_loopback_listener "${port}"
  ready=0
  attempt=0
  while [[ "${attempt}" -lt 20 ]]; do
    banner="$(local_loopback_banner "${port}")"
    if [[ "${banner}" == rocket-host-loopback* ]]; then
      ready=1
      break
    fi
    attempt=$((attempt + 1))
    sleep 0.1
  done
  if [[ "${ready}" -ne 1 ]]; then
    say "FAIL host-loopback: probe listener did not answer on 127.0.0.1:${port}"
    cleanup
    return
  fi
  set +e
  probe="$(limactl shell "${VM}" -- bash -s -- "${port}" 2>/dev/null <<'PROBE'
port="$1"
rc=0
err="$(timeout 3 bash -c "exec 3<>/dev/tcp/host.lima.internal/${port}" 2>&1)" || rc=$?
if [[ "${rc}" -eq 0 ]]; then
  printf 'OPEN\n'
else
  printf 'CLOSED %s %s\n' "${rc}" "${err}"
fi
PROBE
)"
  set -e
  cleanup
  say "$(judge_loopback_text "${probe}")"
}

judge_guest_report() {
  local report="$1"
  local expected_major="$2"
  local line key rest
  local os_version="" os_id="" rocket_exists="" rocket_uid="" rocket_groups=""
  local sudo_admin="" rocket_sudo="" node_exec="" node_version=""
  local firewall_rundir="" firewall_marker="" firewall_hash=""
  local -a tool_lines
  tool_lines=()

  while IFS= read -r line; do
    [[ -z "${line}" ]] && continue
    key="${line%% *}"
    rest="${line#* }"
    case "${key}" in
      os-version) os_version="${rest}" ;;
      os-id) os_id="${rest}" ;;
      rocket-exists) rocket_exists="${rest}" ;;
      rocket-uid) rocket_uid="${rest}" ;;
      rocket-groups) rocket_groups="${rest}" ;;
      sudo-admin) sudo_admin="${rest}" ;;
      rocket-sudo) rocket_sudo="${rest}" ;;
      node-exec) node_exec="${rest}" ;;
      node-version) node_version="${rest}" ;;
      tool) tool_lines+=("${rest}") ;;
      firewall-rundir) firewall_rundir="${rest}" ;;
      firewall-marker) firewall_marker="${rest}" ;;
      firewall-hash) firewall_hash="${rest}" ;;
    esac
  done <<< "${report}"

  if [[ "${os_id}" == "debian" && "${os_version}" == "12" ]]; then
    say "PASS guest-os: Debian ${os_version}"
  else
    say "FAIL guest-os: want Debian 12, got id=${os_id:-missing} version=${os_version:-missing}"
  fi

  if [[ "${rocket_exists}" != "yes" ]]; then
    say "FAIL rocket-user: rocket does not exist"
  elif [[ "${rocket_uid}" == "0" ]]; then
    say "FAIL rocket-user: rocket is uid 0"
  elif [[ "${sudo_admin}" != "yes" ]]; then
    say "FAIL rocket-user: the Lima user cannot sudo -n, so rocket's sudo rights were not read"
  elif [[ "${rocket_sudo}" == "yes" ]]; then
    say "FAIL rocket-user: rocket can sudo"
  else
    local group bad
    bad=0
    for group in ${rocket_groups}; do
      case "${group}" in
        sudo | wheel | admin) bad=1 ;;
      esac
    done
    if [[ "${bad}" -ne 0 ]]; then
      say "FAIL rocket-user: rocket is in a sudo group (${rocket_groups})"
    else
      say "PASS rocket-user: rocket uid=${rocket_uid} groups=${rocket_groups} sudo=no"
    fi
  fi

  local major=""
  if [[ "${node_version}" == v* ]]; then
    major="${node_version#v}"
    major="${major%%.*}"
  fi
  if [[ "${node_exec}" == "yes" && "${major}" == "${expected_major}" ]]; then
    say "PASS node: /usr/local/bin/node ${node_version} (major ${expected_major})"
  else
    say "FAIL node: want /usr/local/bin/node major ${expected_major}, exec=${node_exec:-missing} version=${node_version:-missing}"
  fi

    local name
  for name in iptables ip6tables ip pivot_root newuidmap newgidmap unshare; do
    local found="" path="" nft="" tool_line tool_name
    for tool_line in "${tool_lines[@]+"${tool_lines[@]}"}"; do
      tool_name="${tool_line%% *}"
      if [[ "${tool_name}" == "${name}" ]]; then
        rest="${tool_line#"${tool_name}" }"
        path="${rest%% *}"
        nft="${rest#"${path}"}"
        nft="${nft# }"
        found="${path}"
      fi
    done
    if [[ -z "${found}" || "${found}" == "missing" ]]; then
      say "FAIL tool-${name}: not executable under /usr/sbin, /sbin, /usr/bin, or /bin"
      continue
    fi
    case "${path}" in
      /usr/sbin/* | /sbin/* | /usr/bin/* | /bin/*) ;;
      *)
        say "FAIL tool-${name}: ${path} is not an absolute path in the tool directories"
        continue
        ;;
    esac
    if [[ "${name}" == "iptables" || "${name}" == "ip6tables" ]]; then
      if [[ "${nft}" == "nft" ]]; then
        say "PASS tool-${name}: ${path} (nf_tables)"
      else
        say "FAIL tool-${name}: ${path} is not the nft backend"
      fi
    else
      say "PASS tool-${name}: ${path}"
    fi
  done

  local expected=""
  if ! expected="$(repo_ruleset_hash)"; then
    say "FAIL firewall-attestation: could not hash scripts/guest/firewall.v4.rules and firewall.v6.rules"
  elif [[ "${firewall_rundir}" != "ok" ]]; then
    say "FAIL firewall-attestation: /run/rocket is ${firewall_rundir:-missing}"
  elif [[ "${firewall_marker}" == "hash" ]]; then
    say "FAIL firewall-attestation: marker has no hash field"
  elif [[ "${firewall_marker}" != "ok" ]]; then
    say "FAIL firewall-attestation: marker ${firewall_marker:-missing}"
  elif [[ "${firewall_hash}" != "${expected}" ]]; then
    say "FAIL firewall-attestation: marker hash does not match scripts/guest/firewall.v4.rules and firewall.v6.rules"
  else
    say "PASS firewall-attestation: marker hash matches the repo ruleset (oneshot was not executed)"
  fi
}

guest_report() {
  limactl shell "${VM}" -- bash -s <<'GUEST'
set -u
if [[ -r /etc/os-release ]]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  printf 'os-id %s\n' "${ID:-}"
  printf 'os-version %s\n' "${VERSION_ID:-}"
else
  printf 'os-id missing\n'
  printf 'os-version missing\n'
fi

if id rocket >/dev/null 2>&1; then
  printf 'rocket-exists yes\n'
  printf 'rocket-uid %s\n' "$(id -u rocket)"
  printf 'rocket-groups %s\n' "$(id -nG rocket | tr '\n' ' ')"
else
  printf 'rocket-exists no\n'
fi

if sudo -n true >/dev/null 2>&1; then
  printf 'sudo-admin yes\n'
  if sudo -n -u rocket sudo -n -l >/dev/null 2>&1; then
    printf 'rocket-sudo yes\n'
  else
    printf 'rocket-sudo no\n'
  fi
else
  printf 'sudo-admin no\n'
  printf 'rocket-sudo unchecked\n'
fi

if [[ -x /usr/local/bin/node ]]; then
  printf 'node-exec yes\n'
  printf 'node-version %s\n' "$(/usr/local/bin/node --version 2>/dev/null | tr -d '\r')"
else
  printf 'node-exec no\n'
  printf 'node-version missing\n'
fi

resolve_tool() {
  local name="$1"
  local dir
  for dir in /usr/sbin /sbin /usr/bin /bin; do
    if [[ -x "${dir}/${name}" ]]; then
      printf '%s\n' "${dir}/${name}"
      return 0
    fi
  done
  return 1
}

tool_name=""
for tool_name in iptables ip6tables ip pivot_root newuidmap newgidmap unshare; do
  tool_path=""
  if tool_path="$(resolve_tool "${tool_name}")"; then
    if [[ "${tool_name}" == "iptables" || "${tool_name}" == "ip6tables" ]]; then
      tool_ver="$("${tool_path}" --version 2>&1 || true)"
      if [[ "${tool_ver}" == *nf_tables* ]]; then
        printf 'tool %s %s nft\n' "${tool_name}" "${tool_path}"
      else
        printf 'tool %s %s legacy\n' "${tool_name}" "${tool_path}"
      fi
    else
      printf 'tool %s %s\n' "${tool_name}" "${tool_path}"
    fi
  else
    printf 'tool %s missing\n' "${tool_name}"
  fi
done

rundir=/run/rocket
marker=/run/rocket/guest-firewall
if [[ -L "${rundir}" ]]; then
  printf 'firewall-rundir symlink\n'
elif [[ ! -d "${rundir}" ]]; then
  printf 'firewall-rundir missing\n'
else
  rundir_raw="$(stat -c '%f' "${rundir}" 2>/dev/null || true)"
  rundir_uid="$(stat -c '%u' "${rundir}" 2>/dev/null || true)"
  if [[ ! "${rundir_raw}" =~ ^[0-9a-fA-F]+$ || -z "${rundir_uid}" ]]; then
    printf 'firewall-rundir unreadable\n'
  else
    rundir_perm=$((16#${rundir_raw} & 511))
    if [[ "${rundir_uid}" != "0" ]]; then
      printf 'firewall-rundir owner-%s\n' "${rundir_uid}"
    elif (( (rundir_perm & 022) != 0 )); then
      printf 'firewall-rundir writable\n'
    else
      printf 'firewall-rundir ok\n'
    fi
  fi
fi
if [[ -L "${marker}" ]]; then
  printf 'firewall-marker symlink\n'
  printf 'firewall-hash missing\n'
elif [[ ! -f "${marker}" ]]; then
  printf 'firewall-marker missing\n'
  printf 'firewall-hash missing\n'
else
  raw="$(stat -c '%f' "${marker}" 2>/dev/null || true)"
  uid="$(stat -c '%u' "${marker}" 2>/dev/null || true)"
  boot="$(tr -d '[:space:]' < /proc/sys/kernel/random/boot_id)"
  marker_boot="$(awk '$1 == "boot-id" { print $2; exit }' "${marker}")"
  marker_hash="$(awk '$1 == "hash" { print $2; exit }' "${marker}")"
  marker_state="ok"
  if [[ ! "${raw}" =~ ^[0-9a-fA-F]+$ || -z "${uid}" ]]; then
    marker_state="unreadable"
  else
    perm=$((16#${raw} & 511))
    if [[ "${uid}" != "0" ]]; then
      marker_state="owner-${uid}"
    elif (( (perm & 022) != 0 )); then
      marker_state="writable"
    elif [[ -z "${marker_boot}" || "${marker_boot}" != "${boot}" ]]; then
      marker_state="boot-id"
    elif [[ ! "${marker_hash}" =~ ^[0-9a-f]{64}$ ]]; then
      marker_state="hash"
    fi
  fi
  printf 'firewall-marker %s\n' "${marker_state}"
  if [[ "${marker_state}" == "ok" ]]; then
    printf 'firewall-hash %s\n' "${marker_hash}"
  else
    printf 'firewall-hash missing\n'
  fi
fi
GUEST
}

main() {
  local status="" name="" dir="" summary="" problem=""
  local mounts_len="" loopback="" non_ignore="" ignore_rules="" ssh_port=""
  local major facts guest_rc
  guest_err="$(mktemp)"

  if ! command -v limactl >/dev/null 2>&1; then
    say "FAIL vm-exists: limactl is not on PATH"
    say "FAIL lima-yaml: limactl is not on PATH"
    say "FAIL guest-os: limactl is not on PATH"
    say "FAIL rocket-user: limactl is not on PATH"
    say "FAIL node: limactl is not on PATH"
    say "FAIL tool-iptables: limactl is not on PATH"
    say "FAIL tool-ip6tables: limactl is not on PATH"
    say "FAIL tool-ip: limactl is not on PATH"
    say "FAIL tool-pivot_root: limactl is not on PATH"
    say "FAIL tool-newuidmap: limactl is not on PATH"
    say "FAIL tool-newgidmap: limactl is not on PATH"
    say "FAIL tool-unshare: limactl is not on PATH"
    say "FAIL firewall-attestation: limactl is not on PATH"
    say "FAIL port-forwards: limactl is not on PATH"
    say "FAIL host-loopback: limactl is not on PATH"
    exit 1
  fi

  LIMA_ERR=""
  if ! name="$(lima_yq '.name')"; then
    say "FAIL vm-exists: limactl list --json ${VM} failed (${LIMA_ERR:-no instance})"
    say "FAIL lima-yaml: no instance directory"
    say "FAIL guest-os: vm is absent"
    say "FAIL rocket-user: vm is absent"
    say "FAIL node: vm is absent"
    say "FAIL tool-iptables: vm is absent"
    say "FAIL tool-ip6tables: vm is absent"
    say "FAIL tool-ip: vm is absent"
    say "FAIL tool-pivot_root: vm is absent"
    say "FAIL tool-newuidmap: vm is absent"
    say "FAIL tool-newgidmap: vm is absent"
    say "FAIL tool-unshare: vm is absent"
    say "FAIL firewall-attestation: vm is absent"
    say "FAIL port-forwards: no limactl list --json output"
    say "FAIL host-loopback: vm is absent"
    exit 1
  fi
  if [[ "${name}" != "${VM}" ]]; then
    say "FAIL vm-exists: limactl returned ${name}, want ${VM}"
  else
    status="$(lima_yq '.status')"
    say "PASS vm-exists: ${name} status=${status}"
  fi

  dir="$(lima_yq '.dir')"
  problem=""
  summary="$(lima_yq '[ (.config.mounts // [] | length | tostring), (.config.networkOpts.hostLoopback | tostring), ([ .config.portForwards[]? | select(.ignore != true) ] | length | tostring), ([ .config.portForwards[]? | select(.ignore == true and .proto == "any" and .guestIPMustBeZero == false) ] | length | tostring), (.sshLocalPort // 0 | tostring) ] | join(" ")')"
  # shellcheck disable=SC2086
  read -r mounts_len loopback non_ignore ignore_rules ssh_port <<< "${summary}"
  if ! problem="$(yaml_problem "${dir}/lima.yaml")"; then
    say "FAIL lima-yaml: ${problem}"
  elif [[ "${mounts_len}" != "0" || "${loopback}" != "false" || "${ignore_rules}" == "0" || -z "${ignore_rules}" ]]; then
    say "FAIL lima-yaml: resolved config mounts=${mounts_len:-missing} hostLoopback=${loopback:-missing} ignore_rules=${ignore_rules:-missing}"
  else
    say "PASS lima-yaml: mounts=[] hostLoopback=false port-forward ignore rule present"
  fi

  say_port_forwards() {
    if [[ "${non_ignore}" != "0" || -z "${non_ignore}" ]]; then
      say "FAIL port-forwards: limactl list --json has ${non_ignore:-none} host-facing portForwards"
    else
      say "PASS port-forwards: no host-facing portForwards (Lima SSH control port ${ssh_port:-0} is not a guest publish)"
    fi
  }

  if [[ "${status}" != "Running" ]]; then
    say "FAIL guest-os: vm status is ${status:-unknown}"
    say "FAIL rocket-user: vm status is ${status:-unknown}"
    say "FAIL node: vm status is ${status:-unknown}"
    say "FAIL tool-iptables: vm status is ${status:-unknown}"
    say "FAIL tool-ip6tables: vm status is ${status:-unknown}"
    say "FAIL tool-ip: vm status is ${status:-unknown}"
    say "FAIL tool-pivot_root: vm status is ${status:-unknown}"
    say "FAIL tool-newuidmap: vm status is ${status:-unknown}"
    say "FAIL tool-newgidmap: vm status is ${status:-unknown}"
    say "FAIL tool-unshare: vm status is ${status:-unknown}"
    say "FAIL firewall-attestation: vm status is ${status:-unknown}"
    say_port_forwards
    say "FAIL host-loopback: vm status is ${status:-unknown}"
  else
    major="$(expected_node_major)"
    set +e
    facts="$(guest_report 2>"${guest_err}")"
    guest_rc=$?
    set -e
    if [[ "${guest_rc}" -ne 0 ]]; then
      say "FAIL guest-os: limactl shell failed ($(tr '\n' ' ' < "${guest_err}"))"
      say "FAIL rocket-user: limactl shell failed"
      say "FAIL node: limactl shell failed"
      say "FAIL tool-iptables: limactl shell failed"
      say "FAIL tool-ip6tables: limactl shell failed"
      say "FAIL tool-ip: limactl shell failed"
      say "FAIL tool-pivot_root: limactl shell failed"
      say "FAIL tool-newuidmap: limactl shell failed"
      say "FAIL tool-newgidmap: limactl shell failed"
      say "FAIL tool-unshare: limactl shell failed"
      say "FAIL firewall-attestation: limactl shell failed"
      say_port_forwards
      say "FAIL host-loopback: limactl shell failed"
    else
      judge_guest_report "${facts}" "${major}"
      say_port_forwards
      check_loopback
    fi
  fi

  if [[ "${FAILURES}" -ne 0 ]]; then
    exit 1
  fi
}

if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
  main "$@"
fi
