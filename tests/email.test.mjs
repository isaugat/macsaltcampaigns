import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMessage, buildVerificationMessage, clipDecisionEmail, sendVerificationEmail, VERIFICATION_SENDER } from '../worker/email.mjs';

function smtpServer({ failAt } = {}) {
  const seen = [];
  let controller;
  let closed = false;
  const socket = {
    readable: new ReadableStream({ start(value) { controller = value; controller.enqueue(new TextEncoder().encode('220 ready\r\n')); } }),
    writable: new WritableStream({
      write(bytes) {
        const value = new TextDecoder().decode(bytes);
        seen.push(value);
        const send = (reply) => controller.enqueue(new TextEncoder().encode(reply));
        if (value.startsWith('EHLO ')) send('250-localhost\r\n250 AUTH PLAIN\r\n');
        else if (value.startsWith('AUTH PLAIN ')) send(failAt === 'auth' ? '535 denied\r\n' : '235 accepted\r\n');
        else if (value.startsWith('MAIL FROM:')) send('250 ok\r\n');
        else if (value.startsWith('RCPT TO:')) send('250 ok\r\n');
        else if (value === 'DATA\r\n') send('354 go\r\n');
        else if (value.endsWith('\r\n.\r\n')) send('250 queued\r\n');
        else if (value === 'QUIT\r\n') send('221 bye\r\n');
        else throw new Error(`Unexpected SMTP command: ${value.slice(0, 20)}`);
      },
    }),
    close() { closed = true; },
  };
  return { socket, seen, get closed() { return closed; } };
}

test('sends a verification email over TLS using the chosen sender', async () => {
  const server = smtpServer();
  const connectSocket = (address, options) => {
    assert.deepEqual(address, { hostname: 'smtp.gmail.com', port: 465 });
    assert.deepEqual(options, { secureTransport: 'on' });
    return server.socket;
  };
  await sendVerificationEmail({
    recipient: 'creator@example.com', code: '012345', purpose: 'verify_email',
    smtpAppPassword: 'abcd efgh ijkl mnop', connectSocket,
  });
  assert.equal(VERIFICATION_SENDER, 'macsaltcampaign@gmail.com');
  assert.equal(server.closed, true);
  assert.match(server.seen[1], /^AUTH PLAIN /);
  const auth = atob(server.seen[1].slice('AUTH PLAIN '.length).trim());
  assert.equal(auth, '\0macsaltcampaign@gmail.com\0abcdefghijklmnop');
  assert.match(server.seen[5], /Subject: Verify your Mac Salt Campaign email/);
  assert.match(server.seen[5], /To: <creator@example.com>/);
  assert.ok(!server.seen[5].includes('012345'));
  const parts = server.seen[5].split(/\r\n--msc-[^\r\n]+/).slice(1, 3).map(p => p.trim().split('\r\n\r\n'));
  assert.deepEqual(parts.map(([h]) => /text\/(plain|html)/.exec(h)[1]), ['plain', 'html']);
  for (const [, body] of parts) assert.match(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString(), /012345/);
});

test('a deployment can send from another Gmail account', async () => {
  const server = smtpServer();
  await sendVerificationEmail({
    recipient: 'creator@example.com', code: '012345', purpose: 'reset_access',
    smtpAppPassword: 'abcdefghijklmnop', connectSocket: () => server.socket, sender: 'other@example.com',
  });
  assert.equal(atob(server.seen[1].slice('AUTH PLAIN '.length).trim()), '\0other@example.com\0abcdefghijklmnop');
  assert.equal(server.seen[2], 'MAIL FROM:<other@example.com>\r\n');
  assert.match(server.seen[5], /From: Mac Salt Campaign <other@example.com>/);
});

test('clip emails escape staff text and encode the subject', () => {
  const { subject, html, text } = clipDecisionEmail({ approved: false, name: 'Riya', clipTitle: 'Clip', campaign: 'Café <b>', feedback: '<script>x</script>', site: 'https://example.com' });
  assert.ok(!html.includes('<script>x') && html.includes('&#60;script&#62;'));
  assert.match(text, /https:\/\/example.com\/dashboard.html#clips/);
  const message = buildMessage({ recipient: 'a@example.com', subject, text, html });
  assert.match(message, /^Subject: =\?UTF-8\?B\?/m);
  assert.throws(() => buildMessage({ recipient: 'a@example.com', subject: 'x\r\nBcc: b@example.com', text, html }), /Invalid subject/);
});

test('rejects unsafe addresses and invalid codes before connecting', async () => {
  assert.throws(() => buildVerificationMessage({
    recipient: 'user@example.com\r\nBcc: bad@example.com', code: '123456', purpose: 'verify_email',
  }), /Invalid recipient/);
  assert.throws(() => buildVerificationMessage({
    recipient: 'user@example.com', code: '12345', purpose: 'verify_email',
  }), /six digits/);
});

test('closes the connection and reports SMTP rejection without exposing secrets', async () => {
  const server = smtpServer({ failAt: 'auth' });
  await assert.rejects(
    sendVerificationEmail({ recipient: 'creator@example.com', code: '123456', purpose: 'reset_access',
      smtpAppPassword: 'private-password', connectSocket: () => server.socket }),
    (error) => error.message === 'SMTP authentication failed (535)',
  );
  assert.equal(server.closed, true);
});
