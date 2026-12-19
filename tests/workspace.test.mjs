import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../worker/api.mjs';
import { cleanup } from '../worker/workspace.mjs';
import { localD1 } from '../scripts/local_d1.mjs';

const ORIGIN = 'https://macsalt.example';
const root = new URL('../', import.meta.url);
const now = () => Math.floor(Date.now() / 1000);

async function setup() {
  const raw = new DatabaseSync(':memory:');
  for (const name of readdirSync(new URL('migrations/', root)).filter(n => n.endsWith('.sql')).sort()) raw.exec(readFileSync(new URL('migrations/' + name, root), 'utf8'));
  const codes = {}, mails = [];
  const env = { DB: localD1(raw), AUTH_SECRET: 'x'.repeat(40), OWNER_EMAIL: 'owner@example.com',
    sendCode: ({ recipient, code }) => { codes[recipient] = code; }, sendMail: mail => { mails.push(mail); } };
  const call = (path, body, cookie, origin = ORIGIN) => handleApi(new Request(ORIGIN + path, body === undefined ? { headers: cookie ? { Cookie: cookie } : {} }
    : { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) }), env);
  const person = async (email, name) => {
    await call('/api/auth/request-code', { intent: 'signup', email, name, password: 'a long enough passphrase' });
    const response = await call('/api/auth/verify-signup', { email, code: codes[email] });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('Set-Cookie').split(';')[0];
    const as = workspace => async (action, input = {}) => {
      const reply = await call(`/api/workspace/${workspace}`, action ? { action, ...input } : undefined, cookie);
      return { status: reply.status, ...await reply.json() };
    };
    return { email, creator: as('creator'), admin: as('admin'), cookie };
  };
  return { raw, env, call, person, mails };
}
const ok = reply => { assert.equal(reply.status, 200, reply.error); return reply; };
const campaign = (extra = {}) => ({ title: 'Summer launch', brand: 'Peak', category: 'Beverage', brief: 'Secretless brief', rules: 'Vertical video', type: 'clipping', status: 'published',
  platforms: ['tiktok', 'youtube'], rate: 15000, cap: 2500000, budget: 5000000, interval: 6, startsAt: now() - 100, endsAt: now() + 86400, assets: '', art: 'energy', ...extra });
const tiktok = n => `https://www.tiktok.com/@riya/video/${n}`;

async function launched() {
  const app = await setup();
  const owner = await app.person('owner@example.com', 'Owner'), riya = await app.person('riya@example.com', 'Riya');
  const campaignId = ok(await owner.admin('campaign.save', campaign())).state.campaigns[0].id;
  ok(await riya.creator('campaign.join', { id: campaignId }));
  const accountId = ok(await riya.creator('social.add', { platform: 'tiktok', url: 'https://www.tiktok.com/@Riya?x=1' })).state.socialProfiles[0].id;
  const submit = n => riya.creator('clip.submit', { campaignId, accountId, title: `Clip ${n}`, url: tiktok(n) });
  const pending = ok(await riya.creator()).state.socialProfiles[0];
  assert.match(pending.code, /^SALT-[A-Z2-9]{6}$/);
  assert.equal((await submit(0)).status, 400, 'a profile must be verified before clips');
  assert.equal(ok(await owner.admin()).state.creators.find(c => c.socials.length).socials[0].code, pending.code, 'staff see the code to look for');
  ok(await owner.admin('social.review', { id: accountId, approve: true }));
  const approved = async n => {
    const id = ok(await submit(n)).state.clips.at(-1).id;
    ok(await owner.admin('clip.review', { id, decision: 'approved', note: 'staff-only-note' }));
    return id;
  };
  const check = (id, views, extra = {}) => owner.admin('clip.check', { id, observed: views, eligible: views, at: now(), note: 'staff-only-note', ...extra });
  return { ...app, owner, riya, campaignId, accountId, submit, approved, check };
}

test('campaign to paid withdrawal, with money held and released correctly', async () => {
  const app = await launched(), { owner, riya, approved, check, raw } = app;
  const id = await approved(1);
  assert.equal(ok(await check(id, 10000)).result.credit, 150000);
  assert.equal(ok(await check(id, 10000)).result.credit, 0);
  assert.equal(ok(await check(id, 1e6)).result.credit, 2350000, 'limited by the clip cap');
  assert.equal(ok(await riya.creator()).state.balance, 2500000);

  ok(await riya.creator('payout.add', { method: 'esewa', name: 'Riya S', number: '+977 9812345678' }));
  const method = ok(await owner.admin()).state.payoutMethods[0];
  assert.equal(method.label, 'eSewa ••5678');
  assert.equal((await riya.creator('withdrawal.request', { amount: 100000, methodId: method.id })).status, 409, 'unverified method');
  assert.deepEqual(JSON.parse(raw.prepare('SELECT details FROM payout_destinations').get().details), { name: 'Riya S', number: '9812345678' });
  assert.ok(!JSON.stringify(ok(await riya.creator()).state).includes('9812345678'), 'creators get only the masked label');
  assert.deepEqual(ok(await owner.admin('payout.reveal', { id: method.id })).result.details, { name: 'Riya S', number: '9812345678' });
  ok(await owner.admin('payout.review', { id: method.id, approve: true }));
  assert.match(app.mails.at(-1).subject, /payout method is ready/);
  assert.ok(!app.mails.at(-1).html.includes('9812345678'), 'emails show only the masked label');

  const request = amount => riya.creator('withdrawal.request', { amount, methodId: method.id });
  assert.equal((await request(99999)).status, 400, 'below minimum');
  assert.equal((await request(2500001)).status, 409, 'above balance');
  let state = ok(await request(1000000)).state;
  assert.equal(state.balance, 1500000);
  const first = state.withdrawals[0].id;
  assert.equal((await owner.admin('withdrawal.update', { id: first, status: 'paid', reference: 'TX-1' })).status, 409, 'must be processing first');
  ok(await owner.admin('withdrawal.update', { id: first, status: 'processing' }));
  assert.equal((await riya.creator('withdrawal.cancel', { id: first })).status, 400);
  assert.equal((await riya.creator('payout.remove', { id: method.id })).status, 400);
  ok(await owner.admin('withdrawal.update', { id: first, status: 'paid', reference: 'TX-1' }));
  assert.match(app.mails.at(-1).subject, /^Paid: Rs 10,000 sent to eSewa ••5678$/);
  assert.match(app.mails.at(-1).text, /Reference: TX-1/);
  assert.equal((await owner.admin('withdrawal.update', { id: first, status: 'paid', reference: 'TX-2' })).status, 409);

  ok(await request(500000));
  const second = ok(await riya.creator()).state.withdrawals.find(w => w.status === 'requested').id;
  state = ok(await owner.admin('withdrawal.update', { id: second, status: 'rejected', note: 'Name mismatch' })).state;
  state = ok(await riya.creator()).state;
  assert.equal(state.balance, 1500000);
  assert.equal(state.withdrawals.find(w => w.id === second).note, 'Name mismatch');
});

test('corrections, shared budgets and simultaneous checks never overpay', async () => {
  const { owner, approved, check, campaignId, riya } = await launched();
  const id = await approved(1);
  ok(await check(id, 100000));
  assert.equal((await check(id, 10000, { note: '' })).status, 400, 'a correction needs a reason');
  assert.equal(ok(await check(id, 10000, { note: 'Typed an extra zero' })).result.credit, -1350000);
  assert.equal(ok(await riya.creator()).state.balance, 150000);
  const both = await Promise.all([check(id, 20000), check(id, 20000)]);
  assert.ok(both.some(r => r.status === 200));
  assert.equal(ok(await riya.creator()).state.balance, 300000);
  assert.equal((await check(id, 5, { observed: 4 })).status, 400);
  assert.equal((await check(id, 30000, { at: now() + 3600 })).status, 400);
  const existing = ok(await owner.admin()).state.campaigns[0];
  assert.equal((await owner.admin('campaign.save', { ...existing, assets: '', id: campaignId, cap: 100, budget: 200000 })).status, 409, 'budget below credited earnings');
  ok(await owner.admin('campaign.save', { ...existing, assets: '', id: campaignId, cap: 400000, budget: 400000 }));
  assert.equal(ok(await check(await approved(2), 1e6)).result.credit, 100000, 'only the remaining budget');
});

test('creator responses never contain staff data or another creator’s data', async () => {
  const { call, person, owner, riya, approved, check, submit } = await launched();
  await check(await approved(1), 12345, { observed: 98765 });
  ok(await submit(2));
  const ticket = ok(await riya.creator('ticket.create', { category: 'other', subject: 'Private question', body: 'Something only Riya asked.' })).result.id;
  ok(await owner.admin('ticket.reply', { id: ticket, body: 'staff-only-note', internal: true }));
  const reply = ok(await owner.admin('ticket.reply', { id: ticket, body: 'Happy to help.' }));
  assert.equal(reply.state.supportTickets[0].internalNotes.length, 1);
  const own = ok(await riya.creator()).state;
  assert.equal(own.supportTickets[0].messages.length, 2);
  assert.equal(own.supportTickets[0].status, 'waiting_creator');
  assert.doesNotMatch(JSON.stringify(own), /staff-only-note|98765|"observed"|"interval"|"budget"|internalNotes/);
  const asha = await person('asha@example.com', 'Asha');
  const other = ok(await asha.creator()).state;
  assert.deepEqual([other.clips, other.snapshots, other.supportTickets, other.socialProfiles], [[], [], [], []]);
  assert.equal((await asha.creator('ticket.reply', { id: ticket, body: 'Let me in' })).status, 400);
  assert.equal((await asha.creator('clip.submit', { campaignId: own.campaigns[0].id, accountId: own.socialProfiles[0].id, title: 'Stolen', url: tiktok(9) })).status, 400);
  assert.equal((await asha.creator('social.add', { platform: 'tiktok', url: 'https://tiktok.com/@riya' })).status, 400, 'verified elsewhere');
  assert.equal((await asha.admin()).status, 403);
  assert.equal((await asha.admin('campaign.save', campaign())).status, 403);
  assert.equal((await call('/api/workspace/creator')).status, 401);
  assert.equal((await call('/api/workspace/admin', { action: 'settings.save', interval: 3 }, owner.cookie, 'https://evil.example')).status, 403);
  const open = await (await call('/api/campaigns')).json();
  assert.deepEqual(Object.keys(open.campaigns[0]).sort(), ['art', 'brand', 'cap', 'category', 'platforms', 'rate', 'title', 'type']);
});

test('team roles limit both data and actions', async () => {
  const { person, owner, riya, submit } = await launched();
  ok(await submit(1));
  const rita = await person('rita@example.com', 'Rita');
  assert.equal((await owner.admin('team.save', { email: 'nobody@example.com', role: 'reviewer' })).status, 400);
  ok(await owner.admin('team.save', { email: 'rita@example.com', role: 'reviewer' }));
  const { state } = ok(await rita.admin());
  assert.equal(state.creators.find(c => c.name === 'Riya').email, null);
  assert.deepEqual([state.withdrawals, state.supportTickets, state.inquiries, state.team], [[], [], [], []]);
  for (const action of ['campaign.save', 'payout.reveal', 'withdrawal.update', 'team.save', 'inquiry.update', 'ticket.reply', 'settings.save']) assert.equal((await rita.admin(action)).status, 403, action);
  ok(await rita.admin('clip.review', { id: state.clips[0].id, decision: 'rejected', note: 'Add subtitles' }));
  assert.equal((await owner.admin('clip.review', { id: state.clips[0].id, decision: 'approved' })).status, 409);
  assert.equal(ok(await riya.creator()).state.clips[0].reason, 'Add subtitles');
  assert.equal((await owner.admin('team.save', { email: 'owner@example.com', role: 'none' })).status, 400);
  ok(await owner.admin('team.save', { email: 'rita@example.com', role: 'none' }));
  assert.equal((await rita.admin()).status, 403);
});

test('clip links: one submission per video, right platform, right account', async () => {
  const { riya, submit, campaignId, accountId, owner, mails } = await launched();
  const clip = ok(await submit(1)).state.clips[0];
  assert.equal((await riya.creator('clip.submit', { campaignId, accountId, title: 'Again', url: 'https://m.tiktok.com/@RIYA/video/1?utm=1' })).status, 409);
  assert.equal((await riya.creator('clip.submit', { campaignId, accountId, title: 'Not mine', url: 'https://www.tiktok.com/@someone/video/5' })).status, 400);
  ok(await owner.admin('clip.review', { id: clip.id, decision: 'rejected', note: 'Wrong caption' }));
  assert.equal(ok(await riya.creator('clip.submit', { id: clip.id, accountId, title: 'Fixed', url: tiktok(7) })).state.clips[0].status, 'submitted');
  const sent = mails.at(-1);
  assert.equal(sent.recipient, 'riya@example.com');
  assert.match(sent.subject, /wasn’t approved/);
  assert.match(sent.html, /Wrong caption/);
  ok(await owner.admin('clip.review', { id: clip.id, decision: 'approved' }));
  assert.match(mails.at(-1).subject, /is approved/);
  ok(await riya.creator('preferences.save', { clips: false }));
  const before = mails.length;
  ok(await owner.admin('clip.review', { id: ok(await submit(8)).state.clips.at(-1).id, decision: 'rejected', note: 'Too short' }));
  assert.equal(mails.length, before, 'the Clip status preference turns the email off');
  assert.equal((await riya.creator('social.remove', { id: accountId })).status, 400);
});

test('brand enquiries reach the inbox, are limited, and expire', async () => {
  const { call, raw, env, person } = await setup();
  const owner = await person('owner@example.com', 'Owner');
  const enquiry = { name: 'Asha', company: 'Peak', phone: '+977 9800000000', email: '', budget: 'unsure', time: 'morning', message: 'Hello' };
  assert.equal((await call('/api/inquiries', { ...enquiry, phone: 'call me' })).status, 400);
  for (let n = 0; n < 5; n++) assert.equal((await call('/api/inquiries', enquiry)).status, 201);
  assert.equal((await call('/api/inquiries', enquiry)).status, 429);
  const { state } = ok(await owner.admin());
  assert.equal(state.inquiries.length, 5);
  assert.equal(state.notifications.filter(n => n.target === 'inquiries').length, 5);
  assert.equal(ok(await owner.admin('inquiry.update', { id: state.inquiries[0].id, status: 'contacted' })).state.inquiries.filter(i => i.status === 'contacted').length, 1);
  raw.exec('UPDATE brand_inquiries SET created_at=1,delete_after=2');
  await cleanup(env);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM brand_inquiries').get().n, 0);
});

test('logo and theme page campaigns keep their type', async () => {
  const { owner, call } = await setup().then(async app => ({ ...app, owner: await app.person('owner@example.com', 'Owner') }));
  for (const type of ['logo', 'theme_page']) ok(await owner.admin('campaign.save', campaign({ title: `A ${type} brief`, type })));
  assert.deepEqual(ok(await owner.admin()).state.campaigns.map(c => c.type).sort(), ['logo', 'theme_page']);
  assert.deepEqual((await (await call('/api/campaigns')).json()).campaigns.map(c => c.type).sort(), ['logo', 'theme_page']);
  assert.equal((await owner.admin('campaign.save', campaign({ type: 'other' }))).status, 400);
});

test('a declined profile gets a new code and can be checked again', async () => {
  const app = await setup();
  const owner = await app.person('owner@example.com', 'Owner'), riya = await app.person('riya@example.com', 'Riya');
  const first = ok(await riya.creator('social.add', { platform: 'instagram', url: 'https://www.instagram.com/riya.clips' })).state.socialProfiles[0];
  assert.equal((await riya.admin('social.review', { id: first.id, approve: true })).status, 403, 'creators cannot verify themselves');
  ok(await owner.admin('social.review', { id: first.id, approve: false }));
  assert.equal(ok(await riya.creator()).state.socialProfiles[0].status, 'rejected');
  const again = ok(await riya.creator('social.recheck', { id: first.id })).state.socialProfiles[0];
  assert.equal(again.status, 'pending');
  assert.notEqual(again.code, first.code);
  assert.equal((await owner.admin('social.review', { id: first.id, approve: true })).status, 200);
  assert.equal((await owner.admin('social.review', { id: first.id, approve: true })).status, 400, 'already checked');
});
