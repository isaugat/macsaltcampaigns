import { mailer, sendVerificationEmail, welcomeEmail } from './email.mjs';
import { InputError } from '../site/assets/dashboard-model.mjs';
import { DUMMY_PASSWORD_HASH, hashPassword, validNewPassword, verifyPassword } from './password.mjs';

const SESSION_COOKIE = 'mac_session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const CODE_SECONDS = 10 * 60;
const MAX_BODY_BYTES = 2048;
const enc = new TextEncoder();

export function json(data, status = 200, extraHeaders = {}) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extraHeaders },
  });
}

function emailAddress(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 320 && /^[^\s\x00-\x1f\x7f<>@]+@[^\s\x00-\x1f\x7f<>@]+\.[^\s\x00-\x1f\x7f<>@]+$/.test(email)
    ? email : null;
}

export async function bodyJson(request, maxBytes = MAX_BODY_BYTES) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) throw new InputError('Invalid request');
  const reader = request.body?.getReader();
  if (!reader) throw new InputError('Invalid request');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new InputError('This is too long to save.');
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let parsed;
  try { parsed = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new InputError('Invalid request'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new InputError('Invalid request');
  return parsed;
}

async function hmac(secret, value) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('AUTH_SECRET is missing or too short');
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(value)));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

function randomCode() {
  const sample = new Uint32Array(1);
  const limit = 2 ** 32 - ((2 ** 32) % 1_000_000);
  do { crypto.getRandomValues(sample); } while (sample[0] >= limit);
  return String(sample[0] % 1_000_000).padStart(6, '0');
}

function sessionToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function cookie(request, value, maxAge = SESSION_SECONDS) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}

function sessionFromRequest(request) {
  const match = request.headers.get('Cookie')?.match(/(?:^|;\s*)mac_session=([A-Za-z0-9_-]{43})/);
  return match?.[1] ?? null;
}

export async function allowRequest(db, secret, scope, subject, limit, now) {
  const subjectHash = await hmac(secret, `rate:${scope}:${subject}`);
  const windowStart = Math.floor(now / 3600) * 3600;
  const result = await db.prepare(
    'INSERT INTO auth_rate_limits(scope,subject_hash,window_start,request_count) VALUES (?,?,?,1) '
    + 'ON CONFLICT(scope,subject_hash,window_start) DO UPDATE SET request_count=request_count+1 '
    + 'WHERE request_count < ? RETURNING request_count'
  ).bind(scope, subjectHash, windowStart, limit).first();
  return Boolean(result);
}

const CODE_MESSAGE = 'If this address is eligible, check your email for a code.';

async function issueSession(request, env, user, now) {
  const token = sessionToken();
  const tokenHash = await hmac(env.AUTH_SECRET, `session:${token}`);
  await env.DB.prepare('INSERT INTO auth_sessions(id,user_id,token_hash,expires_at) VALUES (?,?,?,?)')
    .bind(crypto.randomUUID(), user.id, tokenHash, now + SESSION_SECONDS).run();
  const member = await env.DB.prepare('SELECT role FROM admin_members WHERE user_id=? AND disabled_at IS NULL').bind(user.id).first();
  return json({ user: { id: user.id, email: user.email, name: user.display_name, admin: Boolean(member) } }, 200,
    { 'Set-Cookie': cookie(request, token) });
}

async function requestCode(request, env, connectSocket, ctx) {
  if (!env.SMTP_APP_PASSWORD && typeof env.sendCode !== 'function') return json({ error: 'Email service is not configured' }, 503);
  let input;
  try { input = await bodyJson(request); } catch { return json({ error: 'Invalid request' }, 400); }
  const email = emailAddress(input.email);
  const intent = input.intent;
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!email || !['signup', 'reset'].includes(intent)) return json({ error: 'Invalid email or request' }, 400);
  if (intent === 'signup' && (name.length < 2 || name.length > 120 || !validNewPassword(input.password))) {
    return json({ error: 'Use a name and a password of 6 to 128 characters' }, 400);
  }
  const now = Math.floor(Date.now() / 1000);
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  if (!await allowRequest(env.DB, env.AUTH_SECRET, 'email', `code:${email}`, 5, now)
      || !await allowRequest(env.DB, env.AUTH_SECRET, 'ip', `code:${ip}`, 20, now)) {
    return json({ error: 'Too many code requests. Try again later.' }, 429);
  }

  let user = await env.DB.prepare('SELECT id,status FROM users WHERE email=?').bind(email).first();
  let purpose;
  if (intent === 'signup') {
    // The code authorizes this pending password; no account becomes active before verification.
    const passwordHash = await hashPassword(input.password);
    if (user?.status === 'active' || user?.status === 'suspended' || user?.status === 'closed') {
      return json({ message: CODE_MESSAGE }, 202);
    }
    if (!user) {
      await env.DB.prepare('INSERT OR IGNORE INTO users(id,email,display_name,password_hash) VALUES (?,?,?,?)')
        .bind(crypto.randomUUID(), email, name, passwordHash).run();
      user = await env.DB.prepare('SELECT id,status FROM users WHERE email=?').bind(email).first();
    }
    if (user?.status !== 'pending_email') return json({ message: CODE_MESSAGE }, 202);
    await env.DB.prepare('UPDATE users SET display_name=?,password_hash=?,updated_at=? WHERE id=? AND status=?')
      .bind(name, passwordHash, now, user.id, 'pending_email').run();
    purpose = 'verify_email';
  } else {
    if (user?.status !== 'active') return json({ message: CODE_MESSAGE }, 202);
    purpose = 'reset_access';
  }
  const code = randomCode();
  const challengeId = crypto.randomUUID();
  const tokenHash = await hmac(env.AUTH_SECRET, `code:${challengeId}:${email}:${code}`);
  await env.DB.batch([
    env.DB.prepare('UPDATE email_challenges SET consumed_at=? WHERE email=? AND purpose=? AND consumed_at IS NULL')
      .bind(now, email, purpose),
    env.DB.prepare('INSERT INTO email_challenges(id,user_id,email,purpose,token_hash,expires_at) '
      + 'VALUES (?,?,?,?,?,?)').bind(challengeId, user.id, email, purpose, tokenHash, now + CODE_SECONDS),
  ]);

  const deliver = async () => {
    try {
      // sendCode is injected only by the loopback dev server; Worker variables are never functions.
      await (typeof env.sendCode === 'function' ? env.sendCode : sendVerificationEmail)({ recipient: email, code, purpose,
        smtpAppPassword: env.SMTP_APP_PASSWORD, sender: env.SMTP_SENDER || undefined, connectSocket });
    } catch (error) {
      await env.DB.prepare('UPDATE email_challenges SET consumed_at=? WHERE id=? AND consumed_at IS NULL')
        .bind(Math.floor(Date.now() / 1000), challengeId).run();
      console.error('Verification email delivery failed', error?.name || 'Error');
    }
  };
  if (ctx?.waitUntil) ctx.waitUntil(deliver());
  else await deliver();
  return json({ message: CODE_MESSAGE }, 202);
}

async function consumeCode(env, email, code, purpose) {
  const now = Math.floor(Date.now() / 1000);
  const challenge = await env.DB.prepare(
    'SELECT id,attempts,expires_at FROM email_challenges WHERE email=? AND purpose=? '
    + 'AND consumed_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1'
  ).bind(email, purpose).first();
  if (!challenge || challenge.expires_at <= now || challenge.attempts >= 5) return null;
  const expectedHash = await hmac(env.AUTH_SECRET, `code:${challenge.id}:${email}:${code}`);
  const used = await env.DB.prepare(
    'UPDATE email_challenges SET consumed_at=? WHERE id=? AND token_hash=? '
    + 'AND consumed_at IS NULL AND expires_at>? AND attempts<5 RETURNING user_id,purpose'
  ).bind(now, challenge.id, expectedHash, now).first();
  if (!used) {
    await env.DB.prepare('UPDATE email_challenges SET attempts=attempts+1 WHERE id=? AND consumed_at IS NULL AND attempts<5')
      .bind(challenge.id).run();
    return null;
  }
  return used;
}

async function verifySignup(request, env, connectSocket, ctx) {
  let input;
  try { input = await bodyJson(request); } catch { return json({ error: 'Invalid request' }, 400); }
  const email = emailAddress(input.email);
  const code = input.code;
  if (!email || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    return json({ error: 'Enter the six-digit code' }, 400);
  }
  const used = await consumeCode(env, email, code, 'verify_email');
  if (!used) return json({ error: 'Code expired or invalid. Request a new one.' }, 400);

  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare('UPDATE users SET status=?,email_verified_at=?,updated_at=? '
    + 'WHERE id=? AND status=? AND password_hash IS NOT NULL')
    .bind('active', now, now, used.user_id, 'pending_email').run();
  const user = await env.DB.prepare('SELECT id,email,display_name,status FROM users WHERE id=?')
    .bind(used.user_id).first();
  if (!user || user.status !== 'active') return json({ error: 'Account unavailable' }, 403);
  // The first owner is created once, from a verified inbox. Later members are added on the Team page.
  if (env.OWNER_EMAIL && user.email.toLowerCase() === env.OWNER_EMAIL.toLowerCase()) {
    await env.DB.prepare("INSERT INTO admin_members(user_id,role,title) SELECT ?,'owner','Salt Clips team' WHERE NOT EXISTS (SELECT 1 FROM admin_members)").bind(user.id).run();
  }
  await mailer(env, connectSocket, ctx)(user.email, welcomeEmail({ name: user.display_name, site: new URL(request.url).origin }));
  return issueSession(request, env, user, now);
}

async function login(request, env) {
  let input;
  try { input = await bodyJson(request); } catch { return json({ error: 'Invalid request' }, 400); }
  const email = emailAddress(input.email);
  const password = input.password;
  if (!email || typeof password !== 'string' || enc.encode(password).length > 512) {
    return json({ error: 'Invalid email or password' }, 400);
  }
  const now = Math.floor(Date.now() / 1000);
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  if (!await allowRequest(env.DB, env.AUTH_SECRET, 'email', `login:${email}`, 10, now)
      || !await allowRequest(env.DB, env.AUTH_SECRET, 'ip', `login:${ip}`, 60, now)) {
    return json({ error: 'Too many login attempts. Try again later.' }, 429);
  }
  const user = await env.DB.prepare('SELECT id,email,display_name,status,password_hash FROM users WHERE email=?')
    .bind(email).first();
  const valid = await verifyPassword(password, user?.password_hash || DUMMY_PASSWORD_HASH);
  if (!valid || user?.status !== 'active') return json({ error: 'Invalid email or password' }, 401);
  return issueSession(request, env, user, now);
}

async function resetPassword(request, env) {
  let input;
  try { input = await bodyJson(request); } catch { return json({ error: 'Invalid request' }, 400); }
  const email = emailAddress(input.email);
  const code = input.code;
  if (!email || typeof code !== 'string' || !/^\d{6}$/.test(code) || !validNewPassword(input.newPassword)) {
    return json({ error: 'Enter a valid code and a new password of at least 6 characters' }, 400);
  }
  const used = await consumeCode(env, email, code, 'reset_access');
  if (!used) return json({ error: 'Code expired or invalid. Request a new one.' }, 400);
  const passwordHash = await hashPassword(input.newPassword);
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare('UPDATE users SET password_hash=?,updated_at=? WHERE id=? AND status=?')
    .bind(passwordHash, now, used.user_id, 'active').run();
  return json({ ok: true });
}

export async function sessionUser(request, env) {
  const token = sessionFromRequest(request);
  if (!token) return null;
  const hash = await hmac(env.AUTH_SECRET, `session:${token}`);
  return env.DB.prepare('SELECT u.id,u.email,u.display_name,m.role FROM auth_sessions s JOIN users u ON u.id=s.user_id '
    + 'LEFT JOIN admin_members m ON m.user_id=u.id AND m.disabled_at IS NULL WHERE s.token_hash=? AND s.revoked_at IS NULL '
    + "AND s.expires_at>unixepoch() AND u.status='active'").bind(hash).first();
}

async function currentUser(request, env) {
  const user = await sessionUser(request, env);
  return user ? json({ user: { id: user.id, email: user.email, name: user.display_name, admin: Boolean(user.role) } })
    : json({ user: null }, 401);
}

async function logout(request, env) {
  const token = sessionFromRequest(request);
  if (token) {
    const hash = await hmac(env.AUTH_SECRET, `session:${token}`);
    await env.DB.prepare('UPDATE auth_sessions SET revoked_at=unixepoch() WHERE token_hash=? AND revoked_at IS NULL')
      .bind(hash).run();
  }
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(request, '', 0) });
}

export async function handleApi(request, env, connectSocket, ctx) {
  if (!env.DB || !env.AUTH_SECRET) {
    return json({ error: 'Account service is not configured' }, 503);
  }
  const url = new URL(request.url);
  if (request.method === 'POST' && request.headers.get('Origin')
      && request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid origin' }, 403);
  try {
    if (url.pathname === '/api/auth/request-code' && request.method === 'POST') {
      return await requestCode(request, env, connectSocket, ctx);
    }
    if (url.pathname === '/api/auth/verify-signup' && request.method === 'POST') {
      return await verifySignup(request, env, connectSocket, ctx);
    }
    if (url.pathname === '/api/auth/login' && request.method === 'POST') return await login(request, env);
    if (url.pathname === '/api/auth/reset-password' && request.method === 'POST') return await resetPassword(request, env);
    if (url.pathname === '/api/auth/me' && request.method === 'GET') return await currentUser(request, env);
    if (url.pathname === '/api/auth/logout' && request.method === 'POST') return await logout(request, env);
  } catch (error) {
    console.error('Account API failed', error?.name || 'Error');
    return json({ error: 'Account service is temporarily unavailable' }, 503);
  }
  return json({ error: 'Not found' }, 404);
}
