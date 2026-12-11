#!/usr/bin/env bash
# Fetch or verify the Robolectric 4.14.1 android-all jar for SDK 31.
# One attempt, no retry, no redirect. Fails closed. Does not run during tests.
# Usage: robolectric-android-all.sh verify|fetch
#
# Unit tests are @Config(sdk = [31]). DefaultSdkProvider in Robolectric 4.14.1
# maps that SDK to android-all-instrumented 12-robolectric-7732740-i7.
# LocalDependencyResolver looks for that filename in robolectric.dependency.dir.
set -euo pipefail

VERSION="12-robolectric-7732740-i7"
ARTIFACT="android-all-instrumented-${VERSION}.jar"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ANDROID_DIR="$(cd "${HERE}/.." && pwd)"
SUM_FILE="${ANDROID_DIR}/robolectric-android-all.sha512"
DIR="${ROBOLECTRIC_DEPENDENCY_DIR:-${HOME}/.cache/robolectric}"
JAR="${DIR}/${ARTIFACT}"
URL="https://repo1.maven.org/maven2/org/robolectric/android-all-instrumented/${VERSION}/${ARTIFACT}"

fail() { echo "::error::$*"; exit 1; }

EXPECTED="$(tr -d '[:space:]' < "${SUM_FILE}")"
[[ "${EXPECTED}" =~ ^[0-9a-f]{128}$ ]] || fail "invalid committed checksum in ${SUM_FILE}"

matches() { echo "${EXPECTED}  $1" | sha512sum --check --strict --status; }

TMP=""
cleanup() { [[ -z "${TMP}" ]] || rm -f -- "${TMP}"; }
trap cleanup EXIT

case "${1:-}" in
  verify)
    [[ -f "${JAR}" ]] || fail "android-all missing at ${JAR}; no external fetch in verify mode"
    matches "${JAR}" || fail "android-all SHA-512 mismatch at ${JAR}; failing closed, no re-download"
    echo "ROBOLECTRIC_ANDROID_ALL_VERIFIED ${ARTIFACT} sha512=${EXPECTED} path=${JAR}"
    ;;
  fetch)
    [[ ! -e "${JAR}" ]] || fail "android-all already present at ${JAR} without an exact cache hit; failing closed"
    mkdir -p "${DIR}"
    TMP="$(mktemp "${DIR}/.download.XXXXXX")"
    echo "ROBOLECTRIC_ANDROID_ALL_FETCH ${ARTIFACT} url=${URL} (single attempt, no retry, no redirect)"
    rc=0
    code="$(curl -q -sS --fail --proto '=https' --max-time 300 -o "${TMP}" -w '%{http_code}' "${URL}")" || rc=$?
    echo "ROBOLECTRIC_ANDROID_ALL_FETCH_RESULT curl_exit=${rc} http_code=${code:-none}"
    [[ "${rc}" -eq 0 ]] || fail "android-all download failed (curl exit ${rc}); single attempt, no retry"
    [[ "${code}" == "200" ]] || fail "android-all download returned HTTP ${code}, expected exactly 200; no retry"
    matches "${TMP}" || fail "downloaded android-all SHA-512 mismatch; failing closed, no re-download"
    mv -- "${TMP}" "${JAR}"
    TMP=""
    chmod 0644 "${JAR}"
    echo "ROBOLECTRIC_ANDROID_ALL_FETCH_VERIFIED ${ARTIFACT} sha512=${EXPECTED} path=${JAR}"
    ;;
  *)
    echo "usage: robolectric-android-all.sh verify|fetch" >&2
    exit 2
    ;;
esac
