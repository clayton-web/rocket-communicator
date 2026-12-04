#!/usr/bin/env bash
# WP-GEN-1: verify, or fetch exactly once (no retry, no redirect), the pinned
# OpenAPI Generator CLI JAR. Fails closed. Usage: generator-jar.sh verify|fetch
set -euo pipefail

VERSION=7.14.0
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONTRACTS_DIR="$(cd "${HERE}/.." && pwd)"
SUM_FILE="${CONTRACTS_DIR}/openapi-generator-cli-${VERSION}.jar.sha256"
CONFIG_FILE="${CONTRACTS_DIR}/openapitools.json"
DIR="${HOME}/.cache/openapi-generator-cli"
JAR="${DIR}/${VERSION}.jar"
URL="https://repo1.maven.org/maven2/org/openapitools/openapi-generator-cli/${VERSION}/openapi-generator-cli-${VERSION}.jar"

fail() { echo "::error::$*"; exit 1; }

EXPECTED="$(tr -d '[:space:]' < "${SUM_FILE}")"
[[ "${EXPECTED}" =~ ^[0-9a-f]{64}$ ]] || fail "invalid committed checksum in ${SUM_FILE}"

matches() { echo "${EXPECTED}  $1" | sha256sum --check --strict --status; }

# Evidence (G6) and storage-path consistency: recompute the path exactly as
# @openapitools/openapi-generator-cli 2.18.4 does:
#   path.resolve(cwd, storageDir.replace("~", os.homedir())),
#   cwd = process.env.PWD || process.env.INIT_CWD || process.cwd()
report_and_check_path() {
  local cli_path
  cli_path="$(node -e '
    const fs = require("fs"), os = require("os"), path = require("path");
    const dir = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))["generator-cli"].storageDir;
    if (typeof dir !== "string" || dir === "") { process.exit(3); }
    const cwd = process.env.PWD || process.env.INIT_CWD || process.cwd();
    process.stdout.write(path.resolve(cwd, dir.replace("~", os.homedir()), process.argv[2] + ".jar"));
  ' "${CONFIG_FILE}" "${VERSION}")" || fail "cannot resolve storageDir from ${CONFIG_FILE}"
  echo "EVIDENCE pwd=$(pwd) PWD=${PWD:-} INIT_CWD=${INIT_CWD:-<unset>} HOME=${HOME}"
  echo "EVIDENCE script_jar_path=${JAR}"
  echo "EVIDENCE cli_resolved_jar_path=${cli_path}"
  echo "EVIDENCE cli_invocation=java ${JAVA_OPTS:-} -jar \"${cli_path}\" generate ..."
  [[ "${cli_path}" == "${JAR}" ]] || fail "storage path mismatch: script checks ${JAR}, CLI would use ${cli_path}"
}

TMP=""
cleanup() { [[ -z "${TMP}" ]] || rm -f -- "${TMP}"; }
trap cleanup EXIT

case "${1:-}" in
  verify)
    report_and_check_path
    [[ -f "${JAR}" ]] || fail "JAR missing at ${JAR}; no external fetch in verify mode"
    matches "${JAR}" || fail "JAR SHA-256 mismatch at ${JAR}; failing closed, no re-download"
    echo "JAR_VERIFIED ${VERSION} sha256=${EXPECTED} path=${JAR}"
    ;;
  fetch)
    report_and_check_path
    [[ ! -e "${JAR}" ]] || fail "JAR already present at ${JAR} without an exact cache hit; failing closed"
    mkdir -p "${DIR}"
    TMP="$(mktemp "${DIR}/.download.XXXXXX")"
    echo "JAR_FETCH ${VERSION} url=${URL} (single attempt, no retry, no redirect)"
    # -q: ignore any curlrc. No --location, no --retry. --fail alone is not
    # enough (3xx returns exit 0), so the status code is checked explicitly.
    rc=0
    code="$(curl -q -sS --fail --proto '=https' --max-time 300 -o "${TMP}" -w '%{http_code}' "${URL}")" || rc=$?
    echo "JAR_FETCH_RESULT curl_exit=${rc} http_code=${code:-none}"
    [[ "${rc}" -eq 0 ]] || fail "JAR download failed (curl exit ${rc}); single attempt, no retry"
    [[ "${code}" == "200" ]] || fail "JAR download returned HTTP ${code}, expected exactly 200; no retry"
    matches "${TMP}" || fail "downloaded JAR SHA-256 mismatch; failing closed, no re-download"
    mv -- "${TMP}" "${JAR}"
    TMP=""
    echo "JAR_FETCH_VERIFIED ${VERSION} sha256=${EXPECTED} path=${JAR}"
    ;;
  *)
    echo "usage: generator-jar.sh verify|fetch" >&2
    exit 2
    ;;
esac
