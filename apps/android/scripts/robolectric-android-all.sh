#!/usr/bin/env bash
# Fetch or verify Robolectric 4.14.1 android-all jars.
# One attempt per jar, no retry, no redirect. Fails closed. Does not run during tests.
# Usage: robolectric-android-all.sh verify|fetch
#
# robolectric-android-all.sha512 lists "<version> <sha512>".
# LocalDependencyResolver looks for android-all-instrumented-<version>.jar
# in robolectric.dependency.dir.
# @Config(sdk = [31]) is 12-robolectric-7732740-i7.
# compileSdk/targetSdk 35 is 15-robolectric-12650502-i7. Screen tests open that
# jar even when the class @Config says 31.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ANDROID_DIR="$(cd "${HERE}/.." && pwd)"
SUM_FILE="${ANDROID_DIR}/robolectric-android-all.sha512"
DIR="${ROBOLECTRIC_DEPENDENCY_DIR:-${HOME}/.cache/robolectric}"

fail() { echo "::error::$*"; exit 1; }

TMP=""
cleanup() { [[ -z "${TMP}" ]] || rm -f -- "${TMP}"; }
trap cleanup EXIT

fetch_one() {
  local version="$1"
  local expected="$2"
  local artifact="android-all-instrumented-${version}.jar"
  local jar="${DIR}/${artifact}"
  local url="https://repo1.maven.org/maven2/org/robolectric/android-all-instrumented/${version}/${artifact}"
  [[ ! -e "${jar}" ]] || fail "android-all already present at ${jar} without an exact cache hit; failing closed"
  mkdir -p "${DIR}"
  TMP="$(mktemp "${DIR}/.download.XXXXXX")"
  echo "ROBOLECTRIC_ANDROID_ALL_FETCH ${artifact} url=${url} (single attempt, no retry, no redirect)"
  local rc=0
  local code
  code="$(curl -q -sS --fail --proto '=https' --max-time 300 -o "${TMP}" -w '%{http_code}' "${url}")" || rc=$?
  echo "ROBOLECTRIC_ANDROID_ALL_FETCH_RESULT curl_exit=${rc} http_code=${code:-none}"
  [[ "${rc}" -eq 0 ]] || fail "android-all download failed (curl exit ${rc}); single attempt, no retry"
  [[ "${code}" == "200" ]] || fail "android-all download returned HTTP ${code}, expected exactly 200; no retry"
  echo "${expected}  ${TMP}" | sha512sum --check --strict --status \
    || fail "downloaded android-all SHA-512 mismatch; failing closed, no re-download"
  mv -- "${TMP}" "${jar}"
  TMP=""
  chmod 0644 "${jar}"
  echo "ROBOLECTRIC_ANDROID_ALL_FETCH_VERIFIED ${artifact} sha512=${expected} path=${jar}"
}

verify_one() {
  local version="$1"
  local expected="$2"
  local artifact="android-all-instrumented-${version}.jar"
  local jar="${DIR}/${artifact}"
  [[ -f "${jar}" ]] || fail "android-all missing at ${jar}; no external fetch in verify mode"
  echo "${expected}  ${jar}" | sha512sum --check --strict --status \
    || fail "android-all SHA-512 mismatch at ${jar}; failing closed, no re-download"
  echo "ROBOLECTRIC_ANDROID_ALL_VERIFIED ${artifact} sha512=${expected} path=${jar}"
}

read_pins() {
  local version expected count=0
  while read -r version expected; do
    [[ -z "${version}" || "${version}" == \#* ]] && continue
    [[ "${version}" =~ ^[0-9][A-Za-z0-9._-]*$ ]] || fail "invalid version in ${SUM_FILE}"
    [[ "${expected}" =~ ^[0-9a-f]{128}$ ]] || fail "invalid checksum for ${version} in ${SUM_FILE}"
    count=$((count + 1))
    if [[ "${1}" == "fetch" ]]; then
      fetch_one "${version}" "${expected}"
    else
      verify_one "${version}" "${expected}"
    fi
  done < "${SUM_FILE}"
  [[ "${count}" -gt 0 ]] || fail "no pins in ${SUM_FILE}"
}

case "${1:-}" in
  verify) read_pins verify ;;
  fetch) read_pins fetch ;;
  *)
    echo "usage: robolectric-android-all.sh verify|fetch" >&2
    exit 2
    ;;
esac
