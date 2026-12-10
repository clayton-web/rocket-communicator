/**
 * Shared credential-URL cases. The web prepared-action check uses this list.
 * A later classifier can import the same cases instead of copying them.
 * `problem` is null when the URL may be stored.
 */
export interface CredentialUrlCase {
  readonly url: string;
  readonly problem: 'userinfo' | 'query' | 'fragment' | null;
}

export const CREDENTIAL_URL_CASES: readonly CredentialUrlCase[] = [
  { url: 'https://10.88.1.1:8443/submit', problem: null },
  { url: 'https://10.88.1.1:8443/submit?x=1', problem: null },
  { url: 'https://10.88.1.1:8443/submit?zip_code=94107', problem: null },
  { url: 'https://10.88.1.1:8443/submit#section', problem: null },
  { url: 'https://user:secret@10.88.1.1:8443/submit', problem: 'userinfo' },
  { url: 'https://10.88.1.1:8443/submit?access_token=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?Access-Token=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?api-key=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?x-api-key=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?auth_token=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?sig=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?code=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?accessToken=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?authToken=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?refreshToken=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?auth_code=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?authorization_code=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?sessionid=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?session_id=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?otp=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?bearer=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?pwd=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?password1=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?AWSAccessKeyId=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?%20code=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?code%20=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?+code=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?jsessionid=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?sid=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?private_key=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?secret_key=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?access_key=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/a;jsessionid=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?signature=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?X-Amz-Signature=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?key=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?access_token[]=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit?foo=1;access_token=abc', problem: 'query' },
  { url: 'https://10.88.1.1:8443/submit#access_token=abc', problem: 'fragment' },
  { url: 'https://10.88.1.1:8443/submit#Access-Token=abc', problem: 'fragment' },
  { url: 'https://10.88.1.1:8443/cb#token', problem: 'fragment' },
  { url: 'https://10.88.1.1:8443/cb#/cb?code=abc', problem: 'fragment' },
  { url: 'https://10.88.1.1:8443/cb#!token=abc', problem: 'fragment' },
  { url: 'https://10.88.1.1:8443/cb#?token=abc', problem: 'fragment' },
];
