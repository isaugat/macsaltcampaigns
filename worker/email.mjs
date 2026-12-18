/** Gmail SMTP sender for one-time account codes in a Cloudflare Worker. */

export const VERIFICATION_SENDER = 'macsaltcampaign@gmail.com';
const SMTP_HOST = 'smtp.gmail.com';
const SMTP_PORT = 465;
const TIMEOUT_MS = 15_000;
const encoder = new TextEncoder();

const SUBJECTS = Object.freeze({
  verify_email: 'Verify your Mac Salt Campaign email',
  reset_access: 'Reset your Mac Salt Campaign password',
});

function base64(value) {
  return btoa(String.fromCharCode(...encoder.encode(value)));
}

function validAddress(address) {
  return typeof address === 'string'
    && address.length <= 320
    && /^[^\s\x00-\x1f\x7f<>@]+@[^\s\x00-\x1f\x7f<>@]+\.[^\s\x00-\x1f\x7f<>@]+$/.test(address);
}

export function buildVerificationMessage({ recipient, code, purpose, sender = VERIFICATION_SENDER }) {
  if (!validAddress(recipient)) throw new Error('Invalid recipient address');
  if (!validAddress(sender)) throw new Error('Invalid sender address');
  if (!/^\d{6}$/.test(code)) throw new Error('Verification code must be six digits');
  if (!Object.hasOwn(SUBJECTS, purpose)) throw new Error('Invalid verification purpose');

  const body = `Your Mac Salt Campaign code is ${code}.\n\nIt expires in 10 minutes. If you did not request it, you can ignore this email.\n`;
  const encodedBody = base64(body).match(/.{1,76}/g).join('\r\n');
  return [
    `From: Mac Salt Campaign <${sender}>`,
    `To: <${recipient}>`,
    `Subject: ${SUBJECTS[purpose]}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    'Auto-Submitted: auto-generated',
    '',
    encodedBody,
  ].join('\r\n') + '\r\n';
}

function deadline(promise, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`SMTP ${label} timed out`)), TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Pass Cloudflare's `connect` from `cloudflare:sockets` as `connectSocket`.
 * `smtpAppPassword` must come from a Worker secret, never from a request or source file.
 */
// sender can be overridden per deployment (SMTP_SENDER) while the official inbox is not ready.
export async function sendVerificationEmail({ recipient, code, purpose, smtpAppPassword, connectSocket, sender = VERIFICATION_SENDER }) {
  const message = buildVerificationMessage({ recipient, code, purpose, sender });
  if (typeof smtpAppPassword !== 'string' || !smtpAppPassword.trim()) {
    throw new Error('SMTP app password is not configured');
  }
  if (typeof connectSocket !== 'function') throw new Error('SMTP socket provider is not configured');

  const socket = connectSocket({ hostname: SMTP_HOST, port: SMTP_PORT }, { secureTransport: 'on' });
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  const decoder = new TextDecoder();
  let unread = '';

  async function line() {
    while (true) {
      const end = unread.indexOf('\n');
      if (end !== -1) {
        const result = unread.slice(0, end).replace(/\r$/, '');
        unread = unread.slice(end + 1);
        return result;
      }
      const { value, done } = await deadline(reader.read(), 'response');
      if (done) throw new Error('SMTP connection closed unexpectedly');
      unread += decoder.decode(value, { stream: true });
      if (unread.length > 64_000) throw new Error('SMTP response is too large');
    }
  }

  async function reply(expected, step) {
    let response;
    do {
      response = await line();
      if (!/^\d{3}[ -]/.test(response)) throw new Error(`Invalid SMTP response during ${step}`);
    } while (response[3] === '-');
    const code = Number(response.slice(0, 3));
    if (code !== expected) throw new Error(`SMTP ${step} failed (${code})`);
  }

  async function command(value, expected, step) {
    await deadline(writer.write(encoder.encode(value + '\r\n')), step);
    await reply(expected, step);
  }

  try {
    await reply(220, 'greeting');
    await command('EHLO macsaltcampaign.local', 250, 'greeting');
    const password = smtpAppPassword.replace(/\s/g, '');
    await command(`AUTH PLAIN ${base64(`\0${sender}\0${password}`)}`, 235, 'authentication');
    await command(`MAIL FROM:<${sender}>`, 250, 'sender');
    await command(`RCPT TO:<${recipient}>`, 250, 'recipient');
    await command('DATA', 354, 'message start');
    await deadline(writer.write(encoder.encode(message + '.\r\n')), 'message body');
    await reply(250, 'message delivery');
    await command('QUIT', 221, 'quit');
  } finally {
    reader.releaseLock();
    writer.releaseLock();
    socket.close();
  }
}
