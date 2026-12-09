/** Role uids inside the S2 user namespace. The host user is mapped to 0. */
export const GATE_UID = 0;
export const EXECUTOR_UID = 1;
export const AUTHORIZER_UID = 2;
export const OWNER_UID = 3;
export const IMITATOR_UID = 4;

export const GATE_HOST = '10.88.1.1';
export const GATE_PORT = 8443;
export const GATE_ORIGIN = `https://${GATE_HOST}:${GATE_PORT}`;

export const WORKFLOW_ID = 's2-action';

/** Exact-byte bodies. The gate does not parse or rebuild them. */
export const URLENCODED_TYPE = 'application/x-www-form-urlencoded';
export const JSON_TYPE = 'application/json';
export const URLENCODED_BODY = 'field=s2-secret-body-value';
export const JSON_BODY = '{"item":"s2-secret-body-value"}';
export const COOKIE_V1 = 'sid=s2-secret-cookie-v1';
export const COOKIE_V2 = 'sid=s2-secret-cookie-v2';
export const FORM_TEXT = 's2-form';

/** Action ids are random 16 hex characters. Paths are built from them. */
export const ACTION_ID_PATTERN = /^[0-9a-f]{16}$/;

export function isActionId(value: string): boolean {
  return ACTION_ID_PATTERN.test(value);
}

export const ACTION_TTL_MS = 120_000;
export const EXPIRY_TTL_MS = 400;
