import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/auth.mjs';

const root = new URL('../', import.meta.url);

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for (const name of readdirSync(new URL('migrations/', root)).filter(name => /^\d{4}_.*\.sql$/.test(name)).sort()) {
    db.exec(readFileSync(new URL('migrations/' + name, root), 'utf8'));
  }
  return {
    raw: db,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() { return db.prepare(sql).get(...args) ?? null; },
            async run() { return db.prepare(sql).run(...args); },
          };
        },
      };
    },
    async batch(queries) {
      db.exec('BEGIN');
      try {
        const results = [];
        for (const query of queries) results.push(await query.run());
        db.exec('COMMIT');
        return results;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  };
}

function smtp() {
  let controller;
  const messages = [];
  return {
    messages,
    connect() {
      return {
        readable: new ReadableStream({ start(value) {
          controller = value;
          controller.enqueue(new TextEncoder().encode('220 ready\r\n'));
        } }),
        writable: new WritableStream({ write(bytes) {
          const value = new TextDecoder().decode(bytes);
          const answer = (reply) => controller.enqueue(new TextEncoder().encode(reply));
          if (value.startsWith('EHLO ')) answer('250 hello\r\n');
          else if (value.startsWith('AUTH PLAIN ')) answer('235 ok\r\n');
          else if (value.startsWith('MAIL FROM:') || value.startsWith('RCPT TO:')) answer('250 ok\r\n');
          else if (value === 'DATA\r\n') answer('354 send\r\n');
          else if (value.endsWith('\r\n.\r\n')) { messages.push(value); answer('250 queued\r\n'); }
          else if (value === 'QUIT\r\n') answer('221 bye\r\n');
          else throw new Error('Unexpected SMTP command');
        } }),
        close() {},
      };
    },
  };
}

function codeFrom(message) {
  // The plain-text part is the first base64 block after the multipart boundary.
  const encoded = message.split(/\r\n--msc-[^\r]+\r\n/)[1].split('\r\n\r\n')[1].replace(/\r\n/g, '');
  return Buffer.from(encoded, 'base64').toString().match(/\b\d{6}\b/)[0];
}

function post(path, data, cookie) {
  return new Request('https://macsalt.example' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://macsalt.example',
      'CF-Connecting-IP': '203.0.113.10', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(data),
  });
}

const FIRST_PASSWORD = 'This is a long test password 2026!';
const NEW_PASSWORD = 'A different and longer password 2026!';

test('signup code verifies email; password login and reset revoke old sessions', async () => {
  const db = database();
  const mail = smtp();
  const env = { DB: db, AUTH_SECRET: 'a-test-secret-that-is-longer-than-32-characters', SMTP_APP_PASSWORD: 'test-secret' };
  try {
    let response = await handleApi(post('/api/auth/request-code', {
      intent: 'signup', email: 'Creator@Example.com', name: 'Test Creator', password: FIRST_PASSWORD,
    }), env, mail.connect);
    assert.equal(response.status, 202);
    assert.equal(mail.messages.length, 1);
    assert.equal(db.raw.prepare('SELECT status FROM users').get().status, 'pending_email');
    assert.ok(!db.raw.prepare('SELECT password_hash FROM users').get().password_hash.includes(FIRST_PASSWORD));
    const signupCode = codeFrom(mail.messages[0]);
    assert.equal(db.raw.prepare('SELECT token_hash FROM email_challenges').get().token_hash.length, 64);

    response = await handleApi(post('/api/auth/verify-signup', {
      email: 'creator@example.com', code: '999999',
    }), env, mail.connect);
    assert.equal(response.status, 400);
    response = await handleApi(post('/api/auth/verify-signup', {
      email: 'creator@example.com', code: signupCode,
    }), env, mail.connect);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.name, 'Test Creator');
    const signupCookie = response.headers.get('Set-Cookie').split(';')[0];
    assert.match(response.headers.get('Set-Cookie'), /HttpOnly/);
    assert.match(response.headers.get('Set-Cookie'), /Secure/);
    assert.equal(db.raw.prepare('SELECT status FROM users').get().status, 'active');
    response = await handleApi(post('/api/auth/verify-signup', {
      email: 'creator@example.com', code: signupCode,
    }), env, mail.connect);
    assert.equal(response.status, 400);

    response = await handleApi(post('/api/auth/login', {
      email: 'creator@example.com', password: 'incorrect password',
    }), env, mail.connect);
    assert.equal(response.status, 401);
    response = await handleApi(post('/api/auth/login', {
      email: 'creator@example.com', password: FIRST_PASSWORD,
    }), env, mail.connect);
    assert.equal(response.status, 200);
    const loginCookie = response.headers.get('Set-Cookie').split(';')[0];
    response = await handleApi(new Request('https://macsalt.example/api/auth/me', {
      headers: { Cookie: loginCookie },
    }), env, mail.connect);
    assert.equal(response.status, 200);

    response = await handleApi(post('/api/auth/request-code', {
      intent: 'reset', email: 'creator@example.com',
    }), env, mail.connect);
    assert.equal(response.status, 202);
    assert.equal(mail.messages.length, 3);
    assert.match(mail.messages[1], /Subject: Welcome to Mac Salt Campaign/, 'welcome email after verification');
    assert.match(mail.messages[2], /Reset your Mac Salt Campaign password/);
    const resetCode = codeFrom(mail.messages[2]);
    response = await handleApi(post('/api/auth/verify-signup', {
      email: 'creator@example.com', code: resetCode,
    }), env, mail.connect);
    assert.equal(response.status, 400);
    response = await handleApi(post('/api/auth/reset-password', {
      email: 'creator@example.com', code: '999999', newPassword: NEW_PASSWORD,
    }), env, mail.connect);
    assert.equal(response.status, 400);
    response = await handleApi(post('/api/auth/reset-password', {
      email: 'creator@example.com', code: resetCode, newPassword: NEW_PASSWORD,
    }), env, mail.connect);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Set-Cookie'), null);
    response = await handleApi(new Request('https://macsalt.example/api/auth/me', {
      headers: { Cookie: signupCookie },
    }), env, mail.connect);
    assert.equal(response.status, 401);
    response = await handleApi(new Request('https://macsalt.example/api/auth/me', {
      headers: { Cookie: loginCookie },
    }), env, mail.connect);
    assert.equal(response.status, 401);
    response = await handleApi(post('/api/auth/login', {
      email: 'creator@example.com', password: FIRST_PASSWORD,
    }), env, mail.connect);
    assert.equal(response.status, 401);
    response = await handleApi(post('/api/auth/login', {
      email: 'creator@example.com', password: NEW_PASSWORD,
    }), env, mail.connect);
    assert.equal(response.status, 200);
    response = await handleApi(post('/api/auth/reset-password', {
      email: 'creator@example.com', code: resetCode, newPassword: FIRST_PASSWORD,
    }), env, mail.connect);
    assert.equal(response.status, 400);
  } finally { db.raw.close(); }
});

test('unknown reset is generic and unknown password login fails', async () => {
  const db = database();
  const mail = smtp();
  const env = { DB: db, AUTH_SECRET: 'a-test-secret-that-is-longer-than-32-characters', SMTP_APP_PASSWORD: 'test-secret' };
  try {
    const response = await handleApi(post('/api/auth/request-code', {
      intent: 'reset', email: 'unknown@example.com',
    }), env, mail.connect);
    assert.equal(response.status, 202);
    assert.equal(mail.messages.length, 0);
    const login = await handleApi(post('/api/auth/login', {
      email: 'unknown@example.com', password: FIRST_PASSWORD,
    }), env, mail.connect);
    assert.equal(login.status, 401);
  } finally { db.raw.close(); }
});

test('code requests are limited by address and cross-origin posts are refused', async () => {
  const db = database();
  const mail = smtp();
  const env = { DB: db, AUTH_SECRET: 'a-test-secret-that-is-longer-than-32-characters', SMTP_APP_PASSWORD: 'test-secret' };
  try {
    for (let count = 0; count < 5; count++) {
      const response = await handleApi(post('/api/auth/request-code', {
        intent: 'reset', email: 'unknown@example.com',
      }), env, mail.connect);
      assert.equal(response.status, 202);
    }
    const limited = await handleApi(post('/api/auth/request-code', {
      intent: 'reset', email: 'unknown@example.com',
    }), env, mail.connect);
    assert.equal(limited.status, 429);
    const foreign = new Request('https://macsalt.example/api/auth/request-code', {
      method: 'POST', headers: { Origin: 'https://elsewhere.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ intent: 'signup', email: 'new@example.com', name: 'New Creator', password: FIRST_PASSWORD }),
    });
    assert.equal((await handleApi(foreign, env, mail.connect)).status, 403);
    assert.equal(mail.messages.length, 0);
  } finally { db.raw.close(); }
});
