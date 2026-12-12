#!/usr/bin/env bash
# Exercises scripts/guest/preflight.sh without a Lima VM.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "${HERE}/../.." && pwd)"
# shellcheck disable=SC1091
source "${HERE}/preflight.sh"

fail() {
  printf 'TEST FAIL: %s\n' "$1" >&2
  exit 1
}

assert_eq() {
  local got="$1"
  local want="$2"
  local label="$3"
  if [[ "${got}" != "${want}" ]]; then
    fail "${label}: got [${got}] want [${want}]"
  fi
}

assert_grep() {
  local file="$1"
  local pattern="$2"
  if ! grep -q "${pattern}" "${file}"; then
    fail "missing /${pattern}/ in ${file}"
  fi
}

assert_not_grep() {
  local file="$1"
  local pattern="$2"
  if grep -q "${pattern}" "${file}"; then
    fail "unexpected /${pattern}/ in ${file}"
  fi
}

test_source_contract() {
  local major
  major="$(expected_node_major)"
  assert_eq "${major}" "22" "node major from provision-guest.sh"
  local problem=""
  if ! problem="$(yaml_problem "${ROOT}/scripts/guest/lima.template.yaml")"; then
    fail "template lima.yaml rejected: ${problem}"
  fi
  local broken
  broken="$(mktemp)"
  grep -vx 'mounts: \[\]' "${ROOT}/scripts/guest/lima.template.yaml" > "${broken}"
  if problem="$(yaml_problem "${broken}")"; then
    fail "broken yaml was accepted"
  fi
  rm -f "${broken}"
  [[ "${problem}" == *'mounts: []'* ]] || fail "broken yaml reason was [${problem}]"

  local line
  line="$(judge_loopback_text 'CLOSED 1 Connection refused')"
  [[ "${line}" == PASS* ]] || fail "refused should pass: ${line}"
  line="$(judge_loopback_text 'OPEN')"
  [[ "${line}" == FAIL* ]] || fail "open should fail: ${line}"
  line="$(judge_loopback_text 'CLOSED 1 Name or service not known')"
  [[ "${line}" == FAIL* ]] || fail "dns failure should fail: ${line}"
  line="$(judge_loopback_text 'CLOSED 124')"
  [[ "${line}" == PASS* ]] || fail "timeout should pass: ${line}"

  local repo_hash
  repo_hash="$(repo_ruleset_hash)" || fail "repo ruleset hash"
  FAILURES=0
  judge_guest_report "$(cat <<EOF
os-id debian
os-version 12
rocket-exists yes
rocket-uid 1001
rocket-groups rocket
sudo-admin yes
rocket-sudo no
node-exec yes
node-version v22.14.0
tool iptables /usr/sbin/iptables nft
tool ip6tables /usr/sbin/ip6tables nft
tool ip /usr/sbin/ip
tool pivot_root /usr/sbin/pivot_root
tool newuidmap /usr/bin/newuidmap
tool newgidmap /usr/bin/newgidmap
tool unshare /usr/bin/unshare
firewall-rundir ok
firewall-marker ok
firewall-hash ${repo_hash}
EOF
)" "22" >/dev/null
  [[ "${FAILURES}" -eq 0 ]] || fail "good report recorded failures"
  FAILURES=0
  judge_guest_report "$(cat <<'EOF'
os-id debian
os-version 12
rocket-exists yes
rocket-uid 1001
rocket-groups rocket sudo
sudo-admin yes
rocket-sudo yes
node-exec yes
node-version v20.0.0
tool iptables /usr/sbin/iptables legacy
tool ip6tables missing
tool ip /tmp/ip
tool pivot_root /usr/sbin/pivot_root
tool newuidmap /usr/bin/newuidmap
tool newgidmap /usr/bin/newgidmap
tool unshare /usr/bin/unshare
firewall-rundir ok
firewall-marker missing
firewall-hash missing
EOF
)" "22" > /tmp/preflight-bad-report.txt
  grep -q 'FAIL rocket-user' /tmp/preflight-bad-report.txt || fail "sudo rocket was not failed"
  grep -q 'FAIL node' /tmp/preflight-bad-report.txt || fail "node major was not failed"
  grep -q 'FAIL tool-iptables' /tmp/preflight-bad-report.txt || fail "legacy iptables was not failed"
  grep -q 'FAIL tool-ip6tables' /tmp/preflight-bad-report.txt || fail "missing ip6tables was not failed"
  grep -q 'FAIL tool-ip' /tmp/preflight-bad-report.txt || fail "relative ip was not failed"
  grep -q 'FAIL firewall-attestation: marker missing' /tmp/preflight-bad-report.txt || fail "missing marker was not failed"
  rm -f /tmp/preflight-bad-report.txt
  FAILURES=0
  judge_guest_report "$(cat <<'EOF'
firewall-rundir ok
firewall-marker ok
firewall-hash aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
EOF
)" "22" > /tmp/preflight-hash-report.txt
  grep -q 'FAIL firewall-attestation: marker hash does not match' /tmp/preflight-hash-report.txt || fail "hash mismatch was not failed"
  rm -f /tmp/preflight-hash-report.txt
  FAILURES=0
  judge_guest_report "$(cat <<'EOF'
firewall-rundir writable
firewall-marker ok
firewall-hash aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
EOF
)" "22" > /tmp/preflight-rundir-report.txt
  grep -q 'FAIL firewall-attestation: /run/rocket is writable' /tmp/preflight-rundir-report.txt || fail "writable /run/rocket was not failed"
  rm -f /tmp/preflight-rundir-report.txt
}

write_tool() {
  local path="$1"
  local body="$2"
  mkdir -p "$(dirname "${path}")"
  printf '%s\n' "${body}" > "${path}"
  chmod 0755 "${path}"
}

prepare_fixture() {
  local with_firewall="$1"
  FIXTURE="$(mktemp -d)"
  INSTANCE="${FIXTURE}/instance"
  ROOTFS="${FIXTURE}/root"
  OVERLAY_LOCAL="${FIXTURE}/local"
  OVERLAY_SBIN="${FIXTURE}/sbin"
  mkdir -p "${INSTANCE}" "${ROOTFS}/etc" "${ROOTFS}/proc/sys/kernel/random" "${ROOTFS}/dev" \
    "${ROOTFS}/bin" "${ROOTFS}/lib" "${ROOTFS}/usr/bin" "${ROOTFS}/run/rocket" \
    "${OVERLAY_LOCAL}/bin" "${OVERLAY_LOCAL}/sbin" "${OVERLAY_SBIN}"
  chmod 0755 "${ROOTFS}/run/rocket"
  cp "${ROOT}/scripts/guest/lima.template.yaml" "${INSTANCE}/lima.yaml"
  printf 'ID=debian\nVERSION_ID="12"\nVERSION_CODENAME=bookworm\n' > "${ROOTFS}/etc/os-release"
  printf 'passwd: files\ngroup: files\n' > "${ROOTFS}/etc/nsswitch.conf"
  printf 'root:x:0:0:root:/root:/bin/bash\nrocket:x:1001:1001::/home/rocket:/bin/bash\n' > "${ROOTFS}/etc/passwd"
  printf 'root:x:0:\nrocket:x:1001:\n' > "${ROOTFS}/etc/group"
  printf '11111111-2222-3333-4444-555555555555\n' > "${ROOTFS}/proc/sys/kernel/random/boot_id"
  touch "${ROOTFS}/dev/null"
  write_tool "${OVERLAY_LOCAL}/bin/node" '#!/bin/sh
echo v22.14.0'
  write_tool "${OVERLAY_SBIN}/iptables" '#!/bin/sh
echo "iptables v1.8.9 (nf_tables)"'
  write_tool "${OVERLAY_SBIN}/ip6tables" '#!/bin/sh
echo "ip6tables v1.8.9 (nf_tables)"'
  local name
  for name in ip pivot_root newuidmap newgidmap unshare; do
    write_tool "${OVERLAY_SBIN}/${name}" '#!/bin/sh
echo "refusing to run" >&2
exit 99'
  done
  write_tool "${FIXTURE}/sudo" '#!/bin/bash
while [[ $# -gt 0 ]]; do
  case "$1" in
    -n) shift ;;
    -u) shift 2 ;;
    --) shift; break ;;
    *) break ;;
  esac
done
if [[ "${1:-}" == "sudo" ]]; then
  exit 1
fi
if [[ "${1:-}" == "true" ]]; then
  exit 0
fi
exec "$@"
'
  local boot="11111111-2222-3333-4444-555555555555"
  local repo_hash wrong_hash
  repo_hash="$(repo_ruleset_hash)"
  wrong_hash="$(printf 'a%.0s' {1..64})"
  case "${with_firewall}" in
    yes)
      printf 'boot-id %s\nhash %s\n' "${boot}" "${repo_hash}" > "${ROOTFS}/run/rocket/guest-firewall"
      chmod 0444 "${ROOTFS}/run/rocket/guest-firewall"
      ;;
    mismatch)
      printf 'boot-id %s\nhash %s\n' "${boot}" "${wrong_hash}" > "${ROOTFS}/run/rocket/guest-firewall"
      chmod 0444 "${ROOTFS}/run/rocket/guest-firewall"
      ;;
    digest)
      printf 'boot-id %s\ndigest %s\n' "${boot}" "${repo_hash}" > "${ROOTFS}/run/rocket/guest-firewall"
      chmod 0444 "${ROOTFS}/run/rocket/guest-firewall"
      ;;
    rundir)
      printf 'boot-id %s\nhash %s\n' "${boot}" "${repo_hash}" > "${ROOTFS}/run/rocket/guest-firewall"
      chmod 0444 "${ROOTFS}/run/rocket/guest-firewall"
      chmod 0777 "${ROOTFS}/run/rocket"
      ;;
  esac
  write_tool "${OVERLAY_LOCAL}/sbin/rocket-guest-firewall" '#!/bin/bash
echo MUTATED >&2
exit 99'
  cat > "${FIXTURE}/limactl" <<EOF
#!/bin/bash
set -euo pipefail
if [[ "\${1:-}" == "list" ]]; then
  expr=""
  while [[ \$# -gt 0 ]]; do
    if [[ "\$1" == "--yq" ]]; then
      expr="\$2"
      break
    fi
    shift
  done
  case "\${expr}" in
    .name) printf '"%s"\\n' "\${VM_NAME}" ;;
    .status) printf '"%s"\\n' "\${VM_STATUS}" ;;
    .dir) printf '"%s"\\n' "${INSTANCE}" ;;
    *) printf '"%s"\\n' "\${SUMMARY}" ;;
  esac
  exit 0
fi
if [[ "\${1:-}" == "shell" ]]; then
  script="\$(cat)"
  if [[ "\${script}" == *host.lima.internal* ]]; then
    if [[ "\${LOOPBACK_MODE:-refused}" == "open" ]]; then
      printf 'OPEN\\n'
    else
      printf 'CLOSED 1 Connection refused\\n'
    fi
    exit 0
  fi
  unshare --user --map-root-user --mount bash -c "
    set -e
    mount --bind /bin '${ROOTFS}/bin'
    mount --bind /lib '${ROOTFS}/lib'
    if [[ -d /lib64 ]]; then
      mkdir -p '${ROOTFS}/lib64'
      mount --bind /lib64 '${ROOTFS}/lib64'
    fi
    mount --bind /usr '${ROOTFS}/usr'
    if [[ -d /etc/alternatives ]]; then
      mkdir -p '${ROOTFS}/etc/alternatives'
      mount --bind /etc/alternatives '${ROOTFS}/etc/alternatives'
    fi
    mount --bind '${OVERLAY_LOCAL}' '${ROOTFS}/usr/local'
    mount --bind '${OVERLAY_SBIN}' '${ROOTFS}/usr/sbin'
    mount --bind '${FIXTURE}/sudo' '${ROOTFS}/usr/bin/sudo'
    mount --bind /dev/null '${ROOTFS}/dev/null'
    chroot '${ROOTFS}' /bin/bash -s
  " <<<"\${script}"
  exit 0
fi
echo "unexpected limactl args: \$*" >&2
exit 2
EOF
  chmod 0755 "${FIXTURE}/limactl"
}

run_preflight() {
  local out="$1"
  shift
  local rc
  set +e
  PATH="${FIXTURE}:${PATH}" bash "${HERE}/preflight.sh" "$@" > "${out}" 2>&1
  rc=$?
  set -e
  printf '%s' "${rc}"
}

test_running_guest() {
  local with_firewall="$1"
  local expect_firewall="$2"
  prepare_fixture "${with_firewall}"
  VM_NAME="rocket-guest"
  VM_STATUS="Running"
  SUMMARY="0 false 0 1 60022"
  export VM_NAME VM_STATUS SUMMARY LOOPBACK_MODE
  local out rc
  out="$(mktemp)"
  rc="$(run_preflight "${out}")"
  if [[ "${rc}" != "0" && "${expect_firewall}" == "pass" ]]; then
    printf '%s\n' '----- preflight output -----' >&2
    cat "${out}" >&2
  fi
  case "${expect_firewall}" in
    fail)
      assert_eq "${rc}" "1" "missing-firewall exit"
      assert_grep "${out}" 'FAIL firewall-attestation: marker missing'
      assert_not_grep "${out}" 'SKIP firewall-attestation'
      assert_not_grep "${out}" 'MUTATED'
      assert_grep "${out}" 'PASS host-loopback'
      ;;
    hash)
      assert_eq "${rc}" "1" "hash-mismatch exit"
      assert_grep "${out}" 'FAIL firewall-attestation: marker hash does not match'
      assert_not_grep "${out}" 'MUTATED'
      ;;
    digest)
      assert_eq "${rc}" "1" "digest-key exit"
      assert_grep "${out}" 'FAIL firewall-attestation: marker has no hash field'
      assert_not_grep "${out}" 'PASS firewall-attestation'
      assert_not_grep "${out}" 'MUTATED'
      ;;
    rundir)
      assert_eq "${rc}" "1" "writable-rundir exit"
      assert_grep "${out}" 'FAIL firewall-attestation: /run/rocket is writable'
      assert_not_grep "${out}" 'MUTATED'
      ;;
    *)
      assert_eq "${rc}" "0" "firewall-present exit"
      assert_grep "${out}" 'PASS firewall-attestation'
      assert_not_grep "${out}" 'SKIP firewall-attestation'
      assert_not_grep "${out}" 'MUTATED'
      assert_grep "${out}" 'PASS host-loopback'
      ;;
  esac
  rm -rf "${FIXTURE}" "${out}"
}

test_failures() {
  prepare_fixture "no"
  VM_NAME="rocket-guest"
  VM_STATUS="Stopped"
  SUMMARY="0 false 0 1 0"
  export VM_NAME VM_STATUS SUMMARY
  local out rc
  out="$(mktemp)"
  rc="$(run_preflight "${out}")"
  assert_eq "${rc}" "1" "stopped vm exit"
  assert_grep "${out}" 'PASS vm-exists'
  assert_grep "${out}" 'FAIL guest-os: vm status is Stopped'
  rm -rf "${FIXTURE}" "${out}"

  prepare_fixture "no"
  VM_NAME="rocket-guest"
  VM_STATUS="Running"
  SUMMARY="0 false 2 1 60022"
  LOOPBACK_MODE="open"
  export VM_NAME VM_STATUS SUMMARY LOOPBACK_MODE
  out="$(mktemp)"
  rc="$(run_preflight "${out}")"
  assert_eq "${rc}" "1" "open loopback exit"
  assert_grep "${out}" 'FAIL port-forwards'
  assert_grep "${out}" 'FAIL host-loopback'
  rm -rf "${FIXTURE}" "${out}"

  local saved="${PATH}"
  out="$(mktemp)"
  set +e
  PATH="/usr/bin:/bin" bash "${HERE}/preflight.sh" > "${out}" 2>&1
  rc=$?
  set -e
  PATH="${saved}"
  assert_eq "${rc}" "1" "missing limactl exit"
  assert_grep "${out}" 'FAIL vm-exists: limactl is not on PATH'
  rm -f "${out}"
}

if grep -E '^[[:space:]]*(/usr/local/sbin/rocket-guest-firewall|iptables-restore|apt-get|limactl start|limactl edit)' "${HERE}/preflight.sh"; then
  fail "preflight executes a mutating command"
fi
grep -q 'first step' "${HERE}/preflight.sh" || fail "usage does not say this is the first step"

test_source_contract
LOOPBACK_MODE="refused"
test_running_guest "no" "fail"
LOOPBACK_MODE="refused"
test_running_guest "yes" "pass"
LOOPBACK_MODE="refused"
test_running_guest "mismatch" "hash"
LOOPBACK_MODE="refused"
test_running_guest "digest" "digest"
LOOPBACK_MODE="refused"
test_running_guest "rundir" "rundir"
test_failures

printf 'preflight tests passed\n'
