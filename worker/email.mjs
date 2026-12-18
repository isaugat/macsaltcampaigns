/** Gmail SMTP sender for account codes and creator updates in a Cloudflare Worker. */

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

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const wrap = value => base64(value).match(/.{1,76}/g).join('\r\n');
const header = value => /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${base64(value)}?=`;

/** One branded email in the site's pink design, as inline-styled tables that email apps keep. */
export function brandedHtml({ preheader, eyebrow, headline, intro, block = '', note = '', cta, why, hero = '#FF5C7A' }) {
  const font = "font-family:Inter,'Helvetica Neue',Arial,sans-serif";
  const button = cta ? `<tr><td style="padding:0 32px 24px"><a href="${esc(cta.url)}" style="display:inline-block;padding:14px 24px;border-radius:999px;background:#15131A;color:#FFFFFF;${font};font-size:15px;font-weight:600;text-decoration:none">${esc(cta.label)} &rarr;</a></td></tr>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(headline)}</title></head>
<body style="margin:0;padding:0;background:#F7F5F0"><div style="display:none;max-height:0;overflow:hidden">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F7F5F0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#FFFFFF;border-radius:28px">
<tr><td style="padding:24px 32px 16px;${font};font-size:20px;font-weight:800;color:#15131A">mac salt <span style="font-size:10px;letter-spacing:3px;color:#B8304F">CAMPAIGN</span></td></tr>
<tr><td style="padding:0 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${hero};border-radius:22px"><tr><td style="padding:26px 28px;${font};color:#15131A">
<div style="font-size:12px;font-weight:700;letter-spacing:2px;text-transform:uppercase">${esc(eyebrow)}</div>
<div style="margin-top:8px;font-size:36px;line-height:1;font-weight:800;letter-spacing:-1px;text-transform:uppercase">${esc(headline)}</div></td></tr></table></td></tr>
<tr><td style="padding:24px 32px 20px;${font};font-size:16px;line-height:1.6;color:#3D3A44">${esc(intro)}</td></tr>
${block ? `<tr><td style="padding:0 32px 24px">${block}</td></tr>` : ''}${button}
${note ? `<tr><td style="padding:0 32px 28px;${font};font-size:14px;line-height:1.55;color:#5C5865">${esc(note)}</td></tr>` : ''}
</table>
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px"><tr><td style="padding:18px 12px;${font};font-size:13px;line-height:1.55;color:#5C5865">${esc(why)} Questions? Reply to this email or write to <a href="mailto:macsaltcampaign@gmail.com" style="color:#B8304F">macsaltcampaign@gmail.com</a>.</td></tr></table>
</td></tr></table></body></html>`;
}

const box = (inner, style = 'background:#FBF9F6') => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="${style};border-radius:18px"><tr><td style="padding:18px 20px;font-family:Inter,Arial,sans-serif;color:#15131A">${inner}</td></tr></table>`;
const codeBox = code => box(`<div style="text-align:center;font-size:12px;font-weight:600;letter-spacing:2px;color:#B8304F">YOUR CODE</div><div style="text-align:center;margin:6px 0;font-size:44px;font-weight:800;letter-spacing:8px">${esc(code)}</div><div style="text-align:center;font-size:14px;color:#5C5865">Expires in 10 minutes &middot; works once</div>`, 'background:#FFF1F3;border:2px dashed #FFC2CC');
const factRows = rows => box(rows.map(([k, v]) => `<div style="padding:8px 0;font-size:14px"><span style="color:#5C5865">${esc(k)}</span><br><strong style="font-size:15px">${esc(v)}</strong></div>`).join(''));

const CODE_EMAILS = {
  verify_email: { eyebrow: 'Almost there', headline: 'One code and you’re in.', intro: 'Enter this code on the signup page to verify your email and open your dashboard.', note: 'Didn’t sign up? You can ignore this email. No account is created until the code is entered.', why: 'You’re getting this because someone signed up with this email.' },
  reset_access: { eyebrow: 'Forgot your password?', headline: 'Let’s get you back in.', intro: 'Enter this code on the reset page, then choose a new password of at least 15 characters.', note: 'Didn’t ask for this? Your password hasn’t changed and you can ignore this email. After a reset, every device is signed out.', why: 'You’re getting this because a password reset was requested for this email.', hero: '#FFC2CC' },
};

/** Email for a clip review decision. `site` is the site's origin, used for the dashboard link. */
export function clipDecisionEmail({ approved, name, clipTitle, campaign, feedback, site }) {
  const cta = { label: approved ? 'View my clips' : 'Revise and resubmit', url: `${site}/dashboard.html#clips` };
  const hi = name ? `Hi ${name}, ` : '';
  return approved ? {
    subject: `Your clip for ${campaign} is approved`,
    text: `${hi}your clip "${clipTitle}" for ${campaign} passed review. Its verified views now count towards your earnings.\n\nKeep the clip public. Earnings update on your dashboard as views are verified.\n\n${cta.url}\n`,
    html: brandedHtml({ preheader: 'It now counts towards your earnings.', eyebrow: 'Clip approved', headline: 'Your clip is in.', intro: `${hi}your clip passed review, and its verified views now earn at the campaign rate.`, block: factRows([['Campaign', campaign], ['Clip', clipTitle]]), cta, note: 'Keep the clip public. Earnings update on your dashboard as views are verified.', why: 'You’re getting this because you have a Mac Salt Campaign account.' }),
  } : {
    subject: `Your clip for ${campaign} wasn’t approved yet`,
    text: `${hi}your clip "${clipTitle}" for ${campaign} wasn't approved yet.\n\nFeedback from our team:\n${feedback}\n\nPost the revised clip, then submit its new link from your dashboard:\n${cta.url}\n`,
    html: brandedHtml({ preheader: 'Fix it and resubmit from your dashboard.', eyebrow: 'A quick fix needed', headline: 'Almost there.', hero: '#FFC2CC', intro: `${hi}your clip for ${campaign} wasn’t approved yet. Here’s what to change:`, block: box(`<div style="font-size:12px;font-weight:600;letter-spacing:2px;color:#B8304F">FEEDBACK FROM OUR TEAM</div><div style="margin-top:6px;font-size:15px;line-height:1.55;white-space:pre-line">${esc(feedback)}</div>`), cta, note: 'Post the revised clip, then submit its new link. Views count once it’s approved.', why: 'You’re getting this because you have a Mac Salt Campaign account.' }),
  };
}

const ACCOUNT = 'You’re getting this because you have a Mac Salt Campaign account.';
const hello = name => name ? `Hi ${name}, ` : '';
const stepList = items => box(items.map(([title, detail], i) => `<div style="padding:8px 0;font-size:15px"><strong>${i + 1}. ${esc(title)}</strong><br><span style="font-size:14px;color:#5C5865">${esc(detail)}</span></div>`).join(''));
const amountBox = (label, value) => box(`<div style="font-size:12px;font-weight:600;letter-spacing:2px;color:#15131A">${esc(label.toUpperCase())}</div><div style="margin-top:4px;font-size:40px;font-weight:800">${esc(value)}</div>`, 'background:#FFC2CC');

export function welcomeEmail({ name, site }) {
  const steps = [['Add your social profile', 'The account you’ll post from.'], ['Join a live campaign', 'Read the brief, make your clip and post it.'], ['Submit the clip link', 'Our team reviews it and adds your verified views.'], ['Withdraw from Rs 1,000', 'Paid to eSewa, Khalti or your bank, normally within 7 days.']];
  const cta = { label: 'Open my dashboard', url: `${site}/dashboard.html` };
  return {
    subject: 'Welcome to Mac Salt Campaign',
    text: `${hello(name)}your account is ready. Here's how your first payout happens:\n\n${steps.map(([t, d], i) => `${i + 1}. ${t}: ${d}`).join('\n')}\n\n${cta.url}\n`,
    html: brandedHtml({ preheader: 'Your account is ready. Here’s how to earn from your first clip.', eyebrow: 'You’re verified', headline: 'Clip it. Post it. Get paid.', intro: `${hello(name)}your account is ready. Here’s how your first payout happens:`, block: stepList(steps), cta, why: ACCOUNT }),
  };
}

/** Payout method checked by staff. `label` is the masked label, never the full details. */
export function payoutMethodEmail({ approved, name, label, site }) {
  const cta = { label: approved ? 'Withdraw earnings' : 'Add payout method', url: `${site}/dashboard.html#payouts` };
  return approved ? {
    subject: 'Your payout method is ready',
    text: `${hello(name)}our payout team checked ${label}. Withdrawals will be sent to this account.\n\n${cta.url}\n`,
    html: brandedHtml({ preheader: `${label} is verified. You can now withdraw your earnings.`, eyebrow: 'Payout details', headline: 'Ready to get paid.', hero: '#FFC2CC', intro: `${hello(name)}our payout team checked your details. Withdrawals will be sent to this account.`, block: factRows([['Payout method', label]]), cta, note: 'Change or remove payout methods any time under Payouts in your dashboard.', why: ACCOUNT }),
  } : {
    subject: 'Please add your payout method again',
    text: `${hello(name)}we couldn't confirm ${label}. Check the details and add it again.\n\n${cta.url}\n`,
    html: brandedHtml({ preheader: 'We couldn’t confirm your payout details.', eyebrow: 'Payout details', headline: 'One more look.', hero: '#FFC2CC', intro: `${hello(name)}we couldn’t confirm ${label}. Check that the name and number match your account, then add it again.`, cta, why: ACCOUNT }),
  };
}

/** Withdrawal updates: requested, paid, or stopped (rejected or failed, money back in the balance). */
export function withdrawalEmail({ status, name, amount, label, reference, note, site }) {
  const cta = { label: 'See my earnings', url: `${site}/dashboard.html#payouts` };
  if (status === 'requested') return {
    subject: `We’ve got your withdrawal request: ${amount}`,
    text: `${hello(name)}your withdrawal of ${amount} to ${label} is requested. It's normally paid within 7 days, and we'll email the reference.\n\n${cta.url}\n`,
    html: brandedHtml({ preheader: `Normally paid within 7 days to ${label}.`, eyebrow: 'Withdrawal requested', headline: 'Your money is on its way.', intro: `${hello(name)}we’ve got your request. It’s normally paid within 7 days, and we’ll email the reference.`, block: amountBox('Requested', amount) + '<div style="height:12px"></div>' + factRows([['Paid to', label]]), cta, note: 'The amount is held from your balance until it’s paid. If a payment can’t be made, it goes back to your balance.', why: ACCOUNT }),
  };
  if (status === 'paid') return {
    subject: `Paid: ${amount} sent to ${label}`,
    text: `${hello(name)}${amount} was sent to ${label}.\nReference: ${reference}\n\nKeep this email as your receipt. If it hasn't arrived within a day, reply with the reference.\n`,
    html: brandedHtml({ preheader: `Reference ${reference}. Keep this email as your receipt.`, eyebrow: 'Payment sent', headline: 'Paid. Nice work.', intro: `${hello(name)}your money has been sent. Keep this email as your receipt.`, block: amountBox('Amount sent', amount) + '<div style="height:12px"></div>' + factRows([['Paid to', label], ['Reference', reference]]), cta, note: 'If it hasn’t arrived within a day, reply with the reference above.', why: ACCOUNT }),
  };
  return {
    subject: `Your withdrawal of ${amount} wasn’t paid`,
    text: `${hello(name)}your withdrawal of ${amount} to ${label} couldn't be paid.\n\n${note}\n\nThe amount is back in your balance.\n\n${cta.url}\n`,
    html: brandedHtml({ preheader: 'The amount is back in your balance.', eyebrow: 'Withdrawal update', headline: 'Not paid this time.', hero: '#FFC2CC', intro: `${hello(name)}your withdrawal of ${amount} to ${label} couldn’t be paid. The amount is back in your balance.`, block: box(`<div style="font-size:12px;font-weight:600;letter-spacing:2px;color:#B8304F">FROM OUR PAYOUT TEAM</div><div style="margin-top:6px;font-size:15px;line-height:1.55;white-space:pre-line">${esc(note)}</div>`), cta, why: ACCOUNT }),
  };
}

// Emails never block or fail the action: a delivery error is only logged.
export const mailer = (env, connectSocket, ctx) => async (recipient, email) => {
  // sendMail is injected only by the loopback dev server and tests; Worker variables are never functions.
  const send = typeof env.sendMail === 'function' ? env.sendMail({ recipient, ...email })
    : env.SMTP_APP_PASSWORD ? sendEmail({ recipient, ...email, smtpAppPassword: env.SMTP_APP_PASSWORD, sender: env.SMTP_SENDER || undefined, connectSocket }) : null;
  if (!send) return;
  const done = Promise.resolve(send).catch(error => console.error('Email delivery failed', error?.name || 'Error'));
  if (ctx?.waitUntil) ctx.waitUntil(done); else await done;
};

/** A complete message with a plain-text part and a branded HTML part. */
export function buildMessage({ recipient, sender = VERIFICATION_SENDER, subject, text, html }) {
  if (!validAddress(recipient)) throw new Error('Invalid recipient address');
  if (!validAddress(sender)) throw new Error('Invalid sender address');
  if (typeof subject !== 'string' || !subject || /[\r\n]/.test(subject)) throw new Error('Invalid subject');
  const boundary = `msc-${crypto.randomUUID()}`;
  const part = (type, body) => [`--${boundary}`, `Content-Type: ${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', wrap(body)].join('\r\n');
  return [
    `From: Mac Salt Campaign <${sender}>`,
    `To: <${recipient}>`,
    `Subject: ${header(subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    'Auto-Submitted: auto-generated',
    '',
    part('text/plain', text),
    part('text/html', html),
    `--${boundary}--`,
  ].join('\r\n') + '\r\n';
}

export function buildVerificationMessage({ recipient, code, purpose, sender = VERIFICATION_SENDER }) {
  if (!/^\d{6}$/.test(code)) throw new Error('Verification code must be six digits');
  if (!Object.hasOwn(SUBJECTS, purpose)) throw new Error('Invalid verification purpose');
  const copy = CODE_EMAILS[purpose];
  return buildMessage({ recipient, sender, subject: SUBJECTS[purpose],
    text: `Your Mac Salt Campaign code is ${code}.\n\nIt expires in 10 minutes. If you did not request it, you can ignore this email.\n`,
    html: brandedHtml({ ...copy, preheader: `Your code expires in 10 minutes.`, block: codeBox(code) }) });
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
  return deliver(buildVerificationMessage({ recipient, code, purpose, sender }), { recipient, sender, smtpAppPassword, connectSocket });
}

/** Sends any `{ subject, text, html }` email through the same Gmail SMTP account. */
export async function sendEmail({ recipient, subject, text, html, smtpAppPassword, connectSocket, sender = VERIFICATION_SENDER }) {
  return deliver(buildMessage({ recipient, sender, subject, text, html }), { recipient, sender, smtpAppPassword, connectSocket });
}

async function deliver(message, { recipient, sender, smtpAppPassword, connectSocket }) {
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
