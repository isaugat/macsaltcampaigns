/** Local Mac Salt preview: one loopback server, SQLite, the real signup UI, and Gmail SMTP. */
import http from 'node:http';
import tls from 'node:tls';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable, Writable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.mjs';
import { cleanup } from '../worker/workspace.mjs';
import { localD1 } from './local_d1.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const siteRoot = join(root, 'site');
const dbPath = process.env.MAC_SALT_LOCAL_DB || join(root, 'data', 'dev.sqlite');
const secretsPath = `${dbPath}.secrets.json`;
const host = '127.0.0.1';
const port = Number(process.env.MAC_SALT_LOCAL_PORT || 8768);
const ownerEmail = 'macsaltcampaign+admin@gmail.com';
const setupToken = randomBytes(24).toString('hex');
let smtpAppPassword = null;

if (!existsSync(dbPath)) {
  throw new Error('Local database missing. Run: python3 scripts/db.py migrate');
}
const DB = localD1(new DatabaseSync(dbPath));
// Local-only keys, kept beside the ignored database so sessions survive a restart.
if (!existsSync(secretsPath)) {
  writeFileSync(secretsPath, JSON.stringify({ AUTH_SECRET: randomBytes(48).toString('hex') }), { mode: 0o600 });
}
const secrets = JSON.parse(readFileSync(secretsPath, 'utf8'));
// Without Gmail set up, this loopback-only server prints codes in its terminal. The Worker has no such path.
const printCode = ({ recipient, code }) => console.log(`\nEmail code for ${recipient}: ${code}\n`);
await cleanup({ DB });

function connectSocket(address, options) {
  if (address.hostname !== 'smtp.gmail.com' || address.port !== 465 || options.secureTransport !== 'on') {
    throw new Error('Local preview only allows Gmail SMTP over TLS');
  }
  const socket = tls.connect({ host: address.hostname, port: address.port,
    servername: address.hostname, rejectUnauthorized: true });
  return { readable: Readable.toWeb(socket), writable: Writable.toWeb(socket), close: () => socket.destroy() };
}

async function readBody(request, limit = 100_000) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw new Error('Request body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function setupHtml(message = '') {
  const escaped = message.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mac Salt local email setup</title><style>body{font:16px/1.5 system-ui;background:#f7f5f0;color:#15131a;margin:0;padding:30px}main{max-width:520px;margin:7vh auto;background:white;border:1px solid #e6e1d8;border-radius:20px;padding:32px}h1{margin:0 0 12px}label{display:grid;gap:8px;margin:24px 0}input{font:inherit;padding:12px;border:1px solid #aaa;border-radius:9px;width:100%;box-sizing:border-box}button{background:#ff5c7a;border:0;border-radius:9px;padding:13px 20px;font:700 16px system-ui;cursor:pointer}p.note{background:#fff0f2;padding:12px;border-radius:9px}</style><main><h1>Local email setup</h1><p>Enter the Google app password for macsaltcampaign@gmail.com. It stays in this preview process's memory and is cleared when the server stops.</p>${escaped ? `<p class="note" role="status">${escaped}</p>` : ''}<form method="post" action="/__local_setup"><input type="hidden" name="token" value="${setupToken}"><label>Google app password<input name="appPassword" type="password" autocomplete="off" required minlength="16" maxlength="32"></label><button type="submit">Enable local email</button></form><p>After setup, use the normal <a href="/signup.html">signup screen</a> for both accounts.</p></main></html>`;
}

async function sendResponse(response, nodeResponse) {
  const headers = Object.fromEntries(response.headers);
  nodeResponse.writeHead(response.status, headers);
  nodeResponse.end(Buffer.from(await response.arrayBuffer()));
}

async function handle(request, response) {
  const origin = `http://${host}:${port}`;
  const url = new URL(request.url, origin);
  if (url.pathname === '/__local_setup' && request.method === 'GET') {
    return sendResponse(new Response(setupHtml(smtpAppPassword ? 'Email is enabled for this local preview.' : ''), {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer' },
    }), response);
  }
  if (url.pathname === '/__local_setup' && request.method === 'POST') {
    const form = new URLSearchParams((await readBody(request, 1024)).toString());
    const appPassword = (form.get('appPassword') || '').replace(/\s/g, '');
    if (form.get('token') !== setupToken || !/^[A-Za-z0-9]{16}$/.test(appPassword)) {
      return sendResponse(new Response(setupHtml('Check the app password and try again.'), {
        status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      }), response);
    }
    smtpAppPassword = appPassword;
    return sendResponse(new Response(null, { status: 303, headers: { Location: '/signup.html', 'Cache-Control': 'no-store' } }), response);
  }
  if (url.pathname.startsWith('/api/')) {
    const body = ['POST', 'PUT', 'PATCH'].includes(request.method) ? await readBody(request) : undefined;
    const webRequest = new Request(url, { method: request.method,
      headers: request.headers, ...(body ? { body } : {}) });
    const env = { DB, ...secrets, OWNER_EMAIL: ownerEmail, ...(smtpAppPassword ? { SMTP_APP_PASSWORD: smtpAppPassword } : { sendCode: printCode, sendMail: ({ recipient, subject }) => console.log(`Email for ${recipient}: ${subject}`) }) };
    const result = await handleApi(webRequest, env, connectSocket);
    return sendResponse(result, response);
  }
  if (!['GET', 'HEAD'].includes(request.method)) {
    return sendResponse(new Response('Method not allowed', { status: 405 }), response);
  }
  const pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const file = resolve(siteRoot, '.' + pathname);
  if (!file.startsWith(siteRoot + sep)) return sendResponse(new Response('Not found', { status: 404 }), response);
  let bytes;
  try { bytes = await readFile(file); } catch { return sendResponse(new Response('Not found', { status: 404 }), response); }
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2' };
  const type = types[extname(file)] || 'application/octet-stream';
  return sendResponse(new Response(request.method === 'HEAD' ? null : bytes, {
    headers: { 'Content-Type': type, 'Cache-Control': 'no-store' },
  }), response);
}

http.createServer((request, response) => {
  handle(request, response).catch((error) => {
    console.error('Local preview request failed:', error?.name || 'Error');
    if (!response.headersSent) response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Local preview error');
  });
}).listen(port, host, () => {
  console.log(`Mac Salt Campaign: http://${host}:${port}/`);
  console.log(`Sign up as ${ownerEmail} first: that account becomes the owner.`);
  console.log('Email codes are printed here until Gmail is set up.');
  console.log(`Optional local email setup: http://${host}:${port}/__local_setup`);
  console.log('The SMTP app password is never written to disk or printed.');
});
