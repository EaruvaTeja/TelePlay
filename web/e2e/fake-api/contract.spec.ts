import { test, expect } from '../fixtures/network';

// U5.1 harness check: the fake backend serves the contract fixtures with the status codes
// the frontend relies on. Runs in every project; it is API-only.
const API = 'http://127.0.0.1:8787/api';
const AUTH = { Authorization: 'Bearer FIXTURE_ACCESS_TOKEN' };

test('fake API: family code signs in and /auth/me returns the user', async ({ request }) => {
  const login = await request.post(`${API}/auth/verify-code`, { data: { code: '12345678' } });
  expect(login.status()).toBe(200);
  const body = await login.json();
  expect(body.user.role).toBe('admin');
  const me = await request.get(`${API}/auth/me`, { headers: AUTH });
  expect(me.status()).toBe(200);
});

test('fake API: wrong family code is rejected with the contract error shape', async ({ request }) => {
  const res = await request.post(`${API}/auth/verify-code`, { data: { code: '00000000' } });
  expect(res.status()).toBe(400);
  expect(await res.json()).toEqual({
    detail: { code: 'INVALID_CODE', message: 'Invalid or expired code' },
  });
});

test('fake API: guest PIN returns a guest role', async ({ request }) => {
  const res = await request.post(`${API}/auth/guest/login`, { data: { pin: '123456' } });
  expect(res.status()).toBe(200);
  expect((await res.json()).user.role).toBe('guest');
});

test('fake API: protected routes need a bearer token', async ({ request }) => {
  expect((await request.get(`${API}/files`)).status()).toBe(401);
  const files = await request.get(`${API}/files`, { headers: AUTH });
  expect(files.status()).toBe(200);
  expect(Array.isArray((await files.json()).files)).toBe(true);
});

test('fake API: unknown routes return 404', async ({ request }) => {
  expect((await request.get(`${API}/nope`, { headers: AUTH })).status()).toBe(404);
});
