// U5.1 fake backend for end-to-end tests (TEST_PLAN section 3).
//
// Serves the committed contract fixtures (src/lib/__tests__/fixtures/contract) so the E2E suite
// never calls the live VPS. It is a harness, not the real server: it checks only the shapes and
// status codes the frontend relies on. Run with `node e2e/fake-api/server.mjs` (port from
// FAKE_API_PORT, default 8787). Accepted codes: family code 12345678, guest PIN 123456.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(here, '..', '..', 'src', 'lib', '__tests__', 'fixtures', 'contract');
const PORT = Number(process.env.FAKE_API_PORT || 8787);
const FAMILY_CODE = '12345678';
const GUEST_PIN = '123456';

const load = (name) => JSON.parse(readFileSync(path.join(FIXTURES, `${name}.json`), 'utf8'));

function send(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Cache-Control': 'no-store',
  });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

const readBody = (req) =>
  new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve(null);
      }
    });
  });

// Routes that do not need a bearer token.
const PUBLIC = new Set(['/api/auth/verify-code', '/api/auth/guest/login', '/api/auth/refresh', '/api/auth/bot/info']);

async function handleRequest(req, res) {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    return send(res, 400, { detail: 'Malformed request target' });
  }
  const p = url.pathname;
  if (req.method === 'OPTIONS') return send(res, 204);
  if (p === '/health') return send(res, 200, { status: 'ok' });
  if (!p.startsWith('/api/')) return send(res, 404, { detail: 'Not found' });

  const body = req.method === 'POST' ? await readBody(req) : {};
  if (body === null) return send(res, 400, { detail: 'Malformed JSON' });

  if (req.method === 'POST' && p === '/api/auth/verify-code') {
    if (body.code === FAMILY_CODE) return send(res, 200, load('auth-response'));
    // The backend answers every wrong family code with 400 (one generic message).
    return send(res, 400, load('error-invalid-code'));
  }
  if (req.method === 'POST' && p === '/api/auth/guest/login') {
    if (body.pin === GUEST_PIN) {
      const guest = load('auth-response');
      guest.user.role = 'guest';
      guest.user.username = 'fixture_guest';
      return send(res, 200, guest);
    }
    return send(res, 401, { detail: { code: 'WRONG_PIN', message: 'Wrong PIN' } });
  }

  if (!PUBLIC.has(p)) {
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ') || auth.length < 8) return send(res, 401, { detail: 'Not authenticated' });
  }

  if (req.method === 'GET' && p === '/api/auth/me') return send(res, 200, load('auth-response').user);
  if (req.method === 'POST' && p === '/api/auth/refresh') return send(res, 200, load('auth-response'));
  if (req.method === 'POST' && p === '/api/auth/logout') return send(res, 204);
  if (req.method === 'GET' && p === '/api/auth/bot/info') return send(res, 200, load('bot-info'));
  if (req.method === 'GET' && p === '/api/files') return send(res, 200, load('files-page'));
  if (req.method === 'GET' && p === '/api/playback/active') return send(res, 200, load('playback-active'));
  if (req.method === 'POST' && p === '/api/playback/start') return send(res, 200, load('playback-start'));
  if (req.method === 'POST' && p === '/api/playback/heartbeat') return send(res, 204);
  if (req.method === 'POST' && p === '/api/playback/stop') return send(res, 204);

  return send(res, 404, { detail: 'Not found' });
}

const server = createServer((req, res) => {
  void handleRequest(req, res).catch((error) => {
    console.error('fake-api request failed:', error);
    if (res.destroyed || res.writableEnded) return;
    if (res.headersSent) return res.destroy();
    send(res, 500, { detail: 'Internal server error' });
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`fake-api listening on http://127.0.0.1:${PORT}`);
});
