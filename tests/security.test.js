import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiot-test-'));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tempDir;
process.env.PUBLIC_ORIGIN = 'http://127.0.0.1:4598';
process.env.SESSION_SECRET = 'test-secret-com-mais-de-32-caracteres-para-assinatura';
process.env.COOKIE_SECURE = 'false';
process.env.NEWS_AUTOFETCH = '0';
process.env.ADMIN_EMAIL = 'admin@test.local';
process.env.ADMIN_PASSWORD = 'Test!Password1234';
process.env.TRUST_PROXY = '0';

const { createApp } = await import('../src/app.js');
const { seed } = await import('../src/seed-data.js');
const { closeDatabase } = await import('../src/db.js');
const { getPublicSettings } = await import('../src/services/settings.js');

await seed();
const app = createApp();

let server;
let base;
const jar = new Map();

function storeCookies(response) {
  for (const raw of response.headers.getSetCookie?.() ?? []) {
    const [pair] = raw.split(';');
    const index = pair.indexOf('=');
    jar.set(pair.slice(0, index), pair.slice(index + 1));
  }
}

function cookieHeader() {
  return [...jar.entries()].map(([key, value]) => `${key}=${value}`).join('; ');
}

async function request(urlPath, options = {}) {
  const response = await fetch(base + urlPath, {
    redirect: 'manual',
    ...options,
    headers: { cookie: cookieHeader(), ...(options.headers ?? {}) },
  });
  storeCookies(response);
  return response;
}

function jsonRequest(body, { method = 'POST', csrf = null, origin = base } = {}) {
  return request('/api/test-harness', {
    method,
    headers: {
      'content-type': 'application/json',
      origin,
      ...(csrf ? { 'x-csrf-token': csrf } : {}),
    },
    body: JSON.stringify(body),
  });
}

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  closeDatabase();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('saúde e headers de segurança do app', async () => {
  const response = await request('/api/health');
  assert.equal(response.status, 200);
  const headers = Object.fromEntries(response.headers.entries());
  assert.match(headers['x-frame-options'] ?? '', /DENY/);
  assert.match(headers['x-content-type-options'] ?? '', /nosniff/);
  assert.match(headers['content-security-policy'] ?? '', /default-src/);
  assert.match(headers['content-security-policy'] ?? '', /script-src/);
  assert.equal(headers['referrer-policy'], 'no-referrer');
});

test('rotas inexistentes respondem sem stack trace', async () => {
  const htmlResponse = await request('/rota-que-nao-existe');
  assert.equal(htmlResponse.status, 404);
  assert.doesNotMatch((await htmlResponse.text()).slice(0, 2000), /stack|\.js|at /);
  const apiResponse = await request('/api/rota-que-nao-existe');
  assert.equal(apiResponse.status, 404);
});

test('admin API sem sessão responde 401', async () => {
  const response = await request('/api/admin/overview');
  assert.equal(response.status, 401);
});

test('login com credenciais validas abre sessão com cookie seguro', async () => {
  jar.clear();
  const home = await request('/');
  const homeHtml = await home.text();
  const token = homeHtml.match(/name="csrf-token" content="([^"]+)"/)?.[1] ?? '';
  assert.ok(token, 'token csrf no site');

  const login = await request('/api/admin/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': token, origin: base },
    body: JSON.stringify({ email: 'admin@test.local', password: 'Test!Password1234' }),
  });
  assert.equal(login.status, 200);

  const cookies = login.headers.getSetCookie?.() ?? [];
  const sidCookie = cookies.find((cookie) => cookie.startsWith('fiot_sid='));
  assert.ok(sidCookie);
  assert.match(sidCookie, /HttpOnly/i);
  assert.match(sidCookie, /SameSite=Strict/i);
  assert.match(sidCookie, /Path=\//);

  const overview = await request('/api/admin/overview');
  assert.equal(overview.status, 200);
});

test('login com senha invalida retorna 401 sem descobrir falha', async () => {
  const csrfResponse = await request('/api/csrf');
  const token = (await csrfResponse.json()).token;
  const login = await request('/api/admin/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': token, origin: base },
    body: JSON.stringify({ email: 'admin@test.local', password: 'Test!Password1239' }),
  });
  assert.equal(login.status, 401);
});

test('admin mutations exigem token csrf da sessao', async () => {
  const logout = await request('/api/admin/logout', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({}) });
  assert.equal(logout.status, 403);
});test('contato sem token csrf e com payload invalido sao rejeitados', async () => {
  const csrfResponse = await request('/api/csrf');
  const token = (await csrfResponse.json()).token;

  const invalid = await request('/api/contact', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': token, origin: base },
    body: JSON.stringify({ name: 'a', email: 'email-invalido', subject: 'x', message: 'short', consent: true }),
  });
  assert.equal(invalid.status, 400);

  const noToken = await request('/api/contact', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ name: 'Teste', email: 'teste@test.local', subject: 'Assunto', message: 'Mensagem valida para teste.', consent: true }),
  });
  assert.equal(noToken.status, 403);
});

test('fonte com url arbitraria nao pode ser cadastrada', async () => {
  const token = await adminPanelToken();
  const sources = await request('/api/admin/sources');
  const list = await sources.json();
  const source = list.items[0];
  const patch = await request(`/api/admin/sources/${source.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', 'x-csrf-token': token, origin: base },
    body: JSON.stringify({ enabled: true, url: 'http://169.254.169.254/latest/meta-data/' }),
  });
  assert.equal(patch.status, 400);
});

async function adminPanelToken() {
  const response = await request('/admin');
  const html = await response.text();
  return html.match(/name="csrf-token" content="([^"]+)"/)?.[1] ?? '';
}
