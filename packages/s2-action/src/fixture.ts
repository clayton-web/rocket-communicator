import { createServer } from 'node:tls';
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  appendFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { sha256 } from './binding.js';
import { COOKIE_V1, COOKIE_V2, FORM_TEXT, JSON_BODY, URLENCODED_BODY } from './ids.js';

const FORM_PAGE = `<!doctype html>
<html><head><title>s2</title></head><body>
<p id="form-text">${FORM_TEXT}</p>
<form id="urlencoded" method="POST" action="/submit">
<input name="field" value="s2-secret-body-value">
<button id="send-form" type="submit">send</button>
</form>
<script>
window.__s2Post = async (kind) => {
  const json = kind === 'json';
  const response = await fetch('/submit', {
    method: 'POST',
    headers: { 'content-type': json ? 'application/json' : 'application/x-www-form-urlencoded' },
    body: json ? ${JSON.stringify(JSON_BODY)} : ${JSON.stringify(URLENCODED_BODY)},
    credentials: 'include',
  });
  return (response.status + ' ' + (response.headers.get('x-s2-reason') || '')).trim();
};
</script>
</body></html>
`;
import { tryParseRequest } from './http-message.js';

const runDir = process.argv[2];
if (!runDir) throw new Error('fixture requires a run directory');

const sock = path.join(runDir, 'private', 'fixture.sock');
mkdirSync(path.dirname(sock), { recursive: true });
try {
  unlinkSync(sock);
} catch {
  // first listen
}

const server = createServer(
  {
    key: readFileSync(path.join(runDir, 'certs', 'fixture.key')),
    cert: readFileSync(path.join(runDir, 'certs', 'fixture.pem')),
  },
  (socket) => {
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const request = tryParseRequest(buffer);
      if (request === null) return;
      if (request === 'too-large') {
        socket.end(
          'HTTP/1.1 413 Payload Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n',
        );
        return;
      }
      if (request === 'bad-framing') {
        socket.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
        return;
      }
      const cookie = request.headers.get('cookie') ?? '';
      const contentType = request.headers.get('content-type') ?? '';
      const logPath = path.join(runDir, 'fixture.log');
      if (request.method === 'POST' && request.target.split('?')[0] === '/submit') {
        appendFileSync(
          logPath,
          `${JSON.stringify({
            kind: 'effect',
            method: request.method,
            path: '/submit',
            bodySha256: sha256(request.body),
            cookieSha256: sha256(cookie),
            contentType,
          })}\n`,
        );
        socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok');
        return;
      }
      if (request.method === 'GET' && request.target === '/form') {
        const setCookie = cookie ? '' : `Set-Cookie: ${COOKIE_V1}\r\n`;
        const body = Buffer.from(FORM_PAGE);
        socket.end(
          `HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${body.length}\r\n${setCookie}Connection: close\r\n\r\n${body.toString('latin1')}`,
        );
        return;
      }
      if (request.method === 'GET' && request.target === '/rotate') {
        const body = Buffer.from('rotated');
        socket.end(
          `HTTP/1.1 200 OK\r\nContent-Length: ${body.length}\r\nSet-Cookie: ${COOKIE_V2}\r\nConnection: close\r\n\r\n${body.toString('latin1')}`,
        );
        return;
      }
      socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    });
  },
);

server.listen(sock, () => {
  chmodSync(sock, 0o600);
  writeFileSync(path.join(runDir, 'fixture-ready'), '1');
});
