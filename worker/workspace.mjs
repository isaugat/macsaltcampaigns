// Role-checked workspace API. Every response is built from an explicit field list:
// observed counts, check intervals, budgets and staff notes exist only in adminState().
import { InputError, cleanText, creditFor, nowSeconds, validateCampaign, validatePost } from '../site/assets/dashboard-model.mjs';
import { INQUIRY_STATUSES, MIN_WITHDRAWAL_PAISA, ROLE_DETAILS, permissionsFor, rolesFor, validateInquiry, validatePayoutMethod,
  validateProfile, validateSocialProfile, validateTicket } from '../site/assets/account-model.mjs';
import { allowRequest, bodyJson, json, sessionUser } from './auth.mjs';
import { clipDecisionEmail, mailer, payoutMethodEmail, withdrawalEmail } from './email.mjs';

const MAX_BODY_BYTES = 100_000;
const DAY = 86400;
const PREFERENCES = ['campaigns', 'clips', 'earnings', 'support'];
const newId = () => crypto.randomUUID();
// Letters and digits that are hard to mix up when typed into a bio.
const bioCode = () => 'SALT-' + Array.from(crypto.getRandomValues(new Uint8Array(6)), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
const list = value => value ? value.split(',') : [];
const rupees = paisa => `Rs ${(paisa / 100).toLocaleString('en-US')}`;

// Database rules are the final guard; translate the ones a person can run into.
const DB_ERRORS = [
  [/clips\.posted_url/, 'This clip link has already been submitted.'],
  [/invalid clip status/, 'This clip has already been reviewed. Refresh to see the latest status.'],
  [/earnings_ledger\.idempotency_key|payout cap exceeded|campaign budget exceeded/, 'Another view check was saved at the same time. Refresh and try again.'],
  [/insufficient available balance/, 'Your available balance is lower than this amount.'],
  [/destination is not verified/, 'This payout method has not been verified yet.'],
  [/invalid withdrawal status|reference is immutable/, 'This withdrawal was already updated. Refresh to see the latest status.'],
  [/withdrawal_requests\.transaction_reference/, 'That transaction reference is already recorded on another payout.'],
  [/budget is below/, 'Budget cannot be lower than earnings already credited.'],
  [/social_accounts\./, 'This social profile is already added.'],
];

function store(env) {
  const q = (sql, ...values) => env.DB.prepare(sql).bind(...values);
  return {
    q,
    one: (sql, ...values) => q(sql, ...values).first(),
    rows: async (sql, ...values) => (await q(sql, ...values).all()).results,
    batch: statements => env.DB.batch(statements.filter(Boolean)),
  };
}
const notifyCreator = (db, userId, preference, title, body, target, ticketId = null) => db.q(
  'INSERT INTO notifications(id,user_id,workspace,title,body,target,ticket_id) '
  + "SELECT ?,id,'creator',?,?,?,? FROM users WHERE id=? AND COALESCE(json_extract(notification_prefs,'$.'||?),1)=1",
  newId(), title, body.slice(0, 500), target, ticketId, userId, preference);
const notifyStaff = (db, permission, preference, title, body, target, ticketId = null) => db.q(
  'INSERT INTO notifications(id,user_id,workspace,title,body,target,ticket_id) '
  + "SELECT lower(hex(randomblob(16))),u.id,'admin',?,?,?,? FROM admin_members m JOIN users u ON u.id=m.user_id "
  + "WHERE m.disabled_at IS NULL AND m.role IN (SELECT value FROM json_each(?)) AND COALESCE(json_extract(u.notification_prefs,'$.'||?),1)=1",
  title, body.slice(0, 500), target, ticketId, JSON.stringify(rolesFor(permission)), preference);
const audit = (db, user, action, type, entityId, text) => db.q(
  'INSERT INTO admin_audit_events(id,actor_admin_id,action,entity_type,entity_id,details_json) VALUES (?,?,?,?,?,?)',
  newId(), user.id, action, type, entityId, JSON.stringify({ text }));

// ---------- Reads. shortcut: the whole workspace loads in one response, paginate past a few thousand clips.

const SNAPSHOTS = 'SELECT s.id,s.clip_id AS clipId,s.observed_views AS observed,s.eligible_views AS eligible,s.observed_at AS at,s.note,'
  + 'COALESCE(e.credit,0) AS credit FROM view_snapshots s JOIN clips c ON c.id=s.clip_id LEFT JOIN '
  + '(SELECT view_snapshot_id,SUM(amount_paisa) AS credit FROM earnings_ledger WHERE view_snapshot_id IS NOT NULL GROUP BY view_snapshot_id) e '
  + 'ON e.view_snapshot_id=s.id';
const SNAPSHOT_ORDER = ' ORDER BY s.observed_at,s.recorded_at,s.rowid';
const CAMPAIGN_FIELDS = 'c.id,b.name AS brand,c.title,c.category,c.kind AS type,c.status,c.brief,c.content_requirements AS rules,'
  + "c.source_assets_url AS assets,c.rate_paisa_per_1000 AS rate,c.max_payout_paisa AS cap,c.starts_at AS startsAt,c.ends_at AS endsAt,c.cover AS art,"
  + '(SELECT group_concat(platform) FROM campaign_platforms p WHERE p.campaign_id=c.id) AS platforms';
const CLIP_FIELDS = 'c.id,c.campaign_id AS campaignId,c.title,c.platform,c.posted_url AS url,c.status,c.submitted_at AS submittedAt,'
  + 'c.approved_at AS approvedAt,c.approved_rate_paisa_per_1000 AS rate,c.approved_cap_paisa AS cap,c.social_account_id AS accountId,'
  + "CASE WHEN c.status='rejected' THEN (SELECT creator_feedback FROM clip_reviews r WHERE r.clip_id=c.id ORDER BY r.created_at DESC,r.rowid DESC LIMIT 1) END AS reason";
const splitPlatforms = campaigns => campaigns.map(c => ({ ...c, platforms: list(c.platforms) }));

async function loadTickets(db, where, values, admin) {
  const [tickets, messages] = await Promise.all([
    db.rows(`SELECT t.id,t.number,t.user_id AS creatorId,t.subject,t.category,t.status,t.created_at AS createdAt,t.updated_at AS updatedAt FROM support_tickets t ${where} ORDER BY t.updated_at DESC`, ...values),
    db.rows(`SELECT m.ticket_id AS ticketId,m.id,m.kind,m.body,m.created_at AS at FROM support_messages m JOIN support_tickets t ON t.id=m.ticket_id ${where} ${where ? 'AND' : 'WHERE'} (m.kind<>'internal' OR ?) ORDER BY m.created_at,m.rowid`, ...values, admin ? 1 : 0),
  ]);
  return tickets.map(({ number, ...ticket }) => {
    const own = messages.filter(m => m.ticketId === ticket.id).map(({ ticketId, ...m }) => m);
    return { ...ticket, reference: `MS-${number}`, messages: own.filter(m => m.kind !== 'internal').map(({ kind, ...m }) => ({ ...m, role: kind })),
      ...(admin ? { internalNotes: own.filter(m => m.kind === 'internal') } : {}) };
  });
}
async function accountState(db, user, workspace) {
  const [row, notifications] = await Promise.all([
    db.one('SELECT display_name AS name,bio,avatar,city,specialty,notification_prefs AS prefs FROM users WHERE id=?', user.id),
    db.rows('SELECT id,title,body,target,ticket_id AS ticketId,created_at AS at,read_at IS NOT NULL AS read FROM notifications WHERE user_id=? AND workspace=? ORDER BY created_at DESC,rowid DESC LIMIT 100', user.id, workspace),
  ]);
  const { prefs, ...profile } = row;
  const saved = JSON.parse(prefs);
  return { user: { id: user.id, email: user.email, isAdmin: Boolean(user.role) }, profile: { ...profile, id: user.id },
    preferences: Object.fromEntries(PREFERENCES.map(key => [key, saved[key] !== false])),
    notifications: notifications.map(n => ({ ...n, read: Boolean(n.read) })) };
}

async function creatorState(db, user) {
  const now = nowSeconds();
  const [account, campaigns, memberships, clips, snapshots, socialProfiles, balance, payoutMethods, withdrawals, supportTickets] = await Promise.all([
    accountState(db, user, 'creator'),
    db.rows(`SELECT ${CAMPAIGN_FIELDS} FROM campaigns c JOIN brands b ON b.id=c.brand_id WHERE (c.status='published' AND c.visibility='public' AND c.starts_at<=? AND c.ends_at>?) `
      + 'OR c.id IN (SELECT campaign_id FROM campaign_memberships WHERE user_id=?) ORDER BY c.published_at DESC', now, now, user.id),
    db.rows("SELECT campaign_id AS id FROM campaign_memberships WHERE user_id=? AND status='joined'", user.id),
    db.rows(`SELECT ${CLIP_FIELDS} FROM clips c WHERE c.user_id=? ORDER BY c.submitted_at,c.rowid`, user.id),
    db.rows(`${SNAPSHOTS} WHERE c.user_id=?${SNAPSHOT_ORDER}`, user.id),
    db.rows("SELECT id,platform,handle AS label,profile_url AS url,verification_status='verified' AS verified,verification_status AS status,verification_code AS code FROM social_accounts WHERE user_id=? ORDER BY created_at,rowid", user.id),
    db.one('SELECT available_paisa AS available FROM creator_balances WHERE user_id=?', user.id),
    db.rows('SELECT id,method,masked_label AS label,verified_at IS NOT NULL AS verified FROM payout_destinations WHERE user_id=? AND disabled_at IS NULL ORDER BY created_at,rowid', user.id),
    db.rows('SELECT w.id,w.amount_paisa AS amount,w.status,w.transaction_reference AS reference,w.requested_at AS requestedAt,w.processed_at AS processedAt,w.creator_note AS note,d.masked_label AS label '
      + 'FROM withdrawal_requests w JOIN payout_destinations d ON d.id=w.destination_id WHERE w.user_id=? ORDER BY w.requested_at DESC,w.rowid DESC', user.id),
    loadTickets(db, 'WHERE t.user_id=?', [user.id], false),
  ]);
  return { ...account, campaigns: splitPlatforms(campaigns), memberships: memberships.map(m => m.id), clips,
    snapshots: snapshots.map(({ observed, note, ...s }) => s), socialProfiles, balance: balance.available, payoutMethods, withdrawals, supportTickets };
}

async function adminState(db, user) {
  const can = permissionsFor(user.role);
  const when = (allowed, load) => allowed ? load() : [];
  const contact = can.support || can.payouts;
  const [account, member, settings, campaigns, creators, socials, clips, snapshots, activity, supportTickets, withdrawals, payoutMethods, inquiries, team] = await Promise.all([
    accountState(db, user, 'admin'),
    db.one('SELECT title FROM admin_members WHERE user_id=?', user.id),
    db.one('SELECT default_interval_hours AS defaultInterval FROM workspace_settings WHERE id=1'),
    db.rows(`SELECT ${CAMPAIGN_FIELDS},c.total_budget_paisa AS budget,c.view_check_interval_hours AS interval FROM campaigns c JOIN brands b ON b.id=c.brand_id ORDER BY c.created_at DESC,c.rowid DESC`),
    db.rows("SELECT u.id,u.display_name AS name,u.email,u.city,u.specialty,u.bio,u.avatar,u.created_at AS joinedAt,(SELECT group_concat(campaign_id) FROM campaign_memberships m WHERE m.user_id=u.id AND m.status='joined') AS memberships "
      + "FROM users u WHERE u.status='active' AND (u.id NOT IN (SELECT user_id FROM admin_members) OR u.id IN (SELECT user_id FROM campaign_memberships)) ORDER BY u.created_at DESC"),
    db.rows("SELECT id,user_id AS creatorId,platform,handle AS label,profile_url AS url,verification_status='verified' AS verified,verification_status AS status,verification_code AS code FROM social_accounts ORDER BY created_at,rowid"),
    db.rows(`SELECT ${CLIP_FIELDS},c.user_id AS creatorId,(SELECT internal_note FROM clip_reviews r WHERE r.clip_id=c.id ORDER BY r.created_at DESC,r.rowid DESC LIMIT 1) AS reviewNote FROM clips c ORDER BY c.submitted_at,c.rowid`),
    db.rows(SNAPSHOTS + SNAPSHOT_ORDER),
    db.rows("SELECT a.id,json_extract(a.details_json,'$.text') AS text,a.created_at AS at,u.display_name AS actor FROM admin_audit_events a JOIN users u ON u.id=a.actor_admin_id ORDER BY a.created_at DESC,a.rowid DESC LIMIT 200"),
    when(can.support, () => loadTickets(db, '', [], true)),
    when(can.payouts, () => db.rows('SELECT w.id,w.user_id AS creatorId,w.destination_id AS methodId,w.amount_paisa AS amount,w.status,w.transaction_reference AS reference,w.requested_at AS requestedAt,w.processed_at AS processedAt,w.creator_note AS note,d.masked_label AS label '
      + 'FROM withdrawal_requests w JOIN payout_destinations d ON d.id=w.destination_id ORDER BY w.requested_at DESC,w.rowid DESC')),
    when(can.payouts, () => db.rows('SELECT id,user_id AS creatorId,method,masked_label AS label,created_at AS at FROM payout_destinations WHERE verified_at IS NULL AND disabled_at IS NULL ORDER BY created_at,rowid')),
    when(can.inquiries, () => db.rows('SELECT id,contact_name AS name,company_name AS company,phone,email,budget_band AS budget,preferred_time AS time,message,status,created_at AS at FROM brand_inquiries WHERE delete_after>? ORDER BY created_at DESC,rowid DESC', nowSeconds())),
    when(can.team, () => db.rows('SELECT m.user_id AS id,u.display_name AS name,u.email,u.avatar,m.role,m.title FROM admin_members m JOIN users u ON u.id=m.user_id WHERE m.disabled_at IS NULL ORDER BY m.created_at')),
  ]);
  return { ...account, profile: { ...account.profile, title: member.title, role: user.role }, can, workspaceSettings: settings, campaigns: splitPlatforms(campaigns),
    creators: creators.map(({ email, ...c }) => ({ ...c, email: contact ? email : null, memberships: list(c.memberships), socials: socials.filter(s => s.creatorId === c.id) })),
    clips, snapshots, activity, supportTickets, withdrawals, payoutMethods, inquiries, team };
}

// ---------- Writes shared by both workspaces

async function ownTicket(db, user, admin, ticketId) {
  const ticket = await db.one('SELECT id,user_id,subject,status FROM support_tickets WHERE id=?', String(ticketId));
  if (!ticket || (!admin && ticket.user_id !== user.id)) throw new InputError('Support request not found.');
  return ticket;
}
const shared = admin => ({
  async 'profile.save'({ db, user, input }) {
    const p = validateProfile(input, admin);
    await db.batch([
      admin ? db.q('UPDATE users SET display_name=?,bio=?,avatar=?,updated_at=unixepoch() WHERE id=?', p.name, p.bio, p.avatar, user.id)
        : db.q('UPDATE users SET display_name=?,bio=?,avatar=?,city=?,specialty=?,updated_at=unixepoch() WHERE id=?', p.name, p.bio, p.avatar, p.city, p.specialty, user.id),
      admin && db.q('UPDATE admin_members SET title=? WHERE user_id=?', p.title, user.id),
    ]);
  },
  async 'preferences.save'({ db, user, input }) {
    const saved = JSON.parse((await db.one('SELECT notification_prefs AS prefs FROM users WHERE id=?', user.id)).prefs);
    for (const key of PREFERENCES) if (typeof input[key] === 'boolean') saved[key] = input[key];
    await db.q('UPDATE users SET notification_prefs=? WHERE id=?', JSON.stringify(saved), user.id).run();
  },
  async 'notifications.read'({ db, user, input }) {
    await db.q('UPDATE notifications SET read_at=unixepoch() WHERE user_id=? AND workspace=? AND read_at IS NULL AND (? IS NULL OR id=?)',
      user.id, admin ? 'admin' : 'creator', input.id ?? null, input.id ?? null).run();
  },
  async 'ticket.reply'({ db, user, input }) {
    const ticket = await ownTicket(db, user, admin, input.id);
    const internal = admin && input.internal === true;
    const body = cleanText(input.body, 2, 4000, internal ? 'Internal note' : 'Reply');
    if (!internal && ticket.status === 'resolved') throw new InputError('Reopen this request before sending a reply.');
    await db.batch([
      db.q('INSERT INTO support_messages(id,ticket_id,author_user_id,kind,body) VALUES (?,?,?,?,?)', newId(), ticket.id, user.id, internal ? 'internal' : admin ? 'admin' : 'creator', body),
      !internal && db.q('UPDATE support_tickets SET status=?,updated_at=unixepoch() WHERE id=?', admin ? 'waiting_creator' : 'open', ticket.id),
      !internal && (admin ? notifyCreator(db, ticket.user_id, 'support', 'A reply to your support request', ticket.subject, 'support', ticket.id)
        : notifyStaff(db, 'support', 'support', 'A creator replied', ticket.subject, 'support', ticket.id)),
    ]);
  },
  async 'ticket.status'({ db, user, input }) {
    const ticket = await ownTicket(db, user, admin, input.id);
    if (!['open', 'resolved'].includes(input.status)) throw new InputError('Choose a valid support status.');
    await db.q('UPDATE support_tickets SET status=?,updated_at=unixepoch() WHERE id=?', input.status, ticket.id).run();
  },
});

// ---------- Creator writes: every statement is scoped to user.id

const creatorActions = {
  ...shared(false),
  async 'social.add'({ db, user, input }) {
    const { url, label } = validateSocialProfile(input.platform, input.url);
    if (await db.one("SELECT 1 AS taken FROM social_accounts WHERE profile_url=? AND user_id<>? AND verification_status='verified'", url, user.id)) throw new InputError('This profile is already verified by another creator. Contact support if it is yours.');
    if ((await db.one('SELECT COUNT(*) AS n FROM social_accounts WHERE user_id=?', user.id)).n >= 20) throw new InputError('Remove a profile before adding another.');
    await db.batch([
      db.q('INSERT INTO social_accounts(id,user_id,platform,handle,profile_url,verification_code) VALUES (?,?,?,?,?,?)', newId(), user.id, input.platform, label, url, bioCode()),
      notifyStaff(db, 'review', 'clips', 'A social profile needs checking', label, 'reviews'),
    ]);
  },
  async 'social.recheck'({ db, user, input }) {
    // A declined profile gets a fresh code and goes back in the queue.
    const row = await db.one("UPDATE social_accounts SET verification_status='pending',verification_code=?,updated_at=unixepoch() WHERE id=? AND user_id=? AND verification_status='rejected' RETURNING handle", bioCode(), String(input.id), user.id);
    if (!row) throw new InputError('This profile is not waiting for a new check.');
    await notifyStaff(db, 'review', 'clips', 'A social profile needs checking', row.handle, 'reviews').run();
  },
  async 'social.remove'({ db, user, input }) {
    const removed = await db.one('DELETE FROM social_accounts WHERE id=? AND user_id=? AND id NOT IN (SELECT social_account_id FROM clips) RETURNING id', String(input.id), user.id);
    if (!removed) throw new InputError('This profile has submitted clips, so it stays on your account.');
  },
  async 'campaign.join'({ db, user, input }) {
    const now = nowSeconds();
    const joined = await db.one("INSERT INTO campaign_memberships(campaign_id,user_id) SELECT id,? FROM campaigns WHERE id=? AND status='published' AND visibility='public' AND starts_at<=? AND ends_at>? "
      + "ON CONFLICT(campaign_id,user_id) DO UPDATE SET status='joined',updated_at=unixepoch() WHERE status<>'removed' RETURNING campaign_id", user.id, String(input.id), now, now);
    if (!joined) throw new InputError('This campaign is not open to join.');
  },
  async 'clip.submit'({ db, user, input }) {
    const now = nowSeconds();
    const title = cleanText(input.title, 3, 180, 'Title');
    const revision = input.id ? await db.one("SELECT id,campaign_id FROM clips WHERE id=? AND user_id=? AND status='rejected'", String(input.id), user.id) : null;
    if (input.id && !revision) throw new InputError('Only a clip needing changes can be resubmitted.');
    const account = await db.one('SELECT id,platform,handle,verification_status AS status FROM social_accounts WHERE id=? AND user_id=?', String(input.accountId), user.id);
    if (!account) throw new InputError('Choose the social account you posted from.');
    if (account.status !== 'verified') throw new InputError(`Verify ${account.handle} first: add your code to its bio under Social accounts.`);
    const campaign = await db.one("SELECT c.id FROM campaigns c JOIN campaign_memberships m ON m.campaign_id=c.id AND m.user_id=? AND m.status='joined' "
      + "JOIN campaign_platforms p ON p.campaign_id=c.id AND p.platform=? WHERE c.id=? AND c.status='published' AND c.starts_at<=? AND c.ends_at>?",
    user.id, account.platform, revision?.campaign_id ?? String(input.campaignId), now, now);
    if (!campaign) throw new InputError('Join a live campaign that accepts this platform before submitting.');
    const url = validatePost(String(input.url || '').trim(), account.platform);
    if (account.platform === 'tiktok' && new URL(url).pathname.split('/')[1] !== account.handle.toLowerCase()) throw new InputError(`This clip was not posted from ${account.handle}.`);
    await db.batch([
      revision ? db.q("UPDATE clips SET title=?,social_account_id=?,platform=?,posted_url=?,status='submitted',submitted_at=?,updated_at=? WHERE id=?", title, account.id, account.platform, url, now, now, revision.id)
        : db.q('INSERT INTO clips(id,campaign_id,user_id,social_account_id,platform,posted_url,title) VALUES (?,?,?,?,?,?,?)', newId(), campaign.id, user.id, account.id, account.platform, url, title),
      notifyStaff(db, 'review', 'clips', 'A clip is ready for review', title, 'reviews'),
    ]);
  },
  async 'ticket.create'({ db, user, input }) {
    const ticket = validateTicket(input), id = newId();
    await db.batch([
      db.q('INSERT INTO support_tickets(id,number,user_id,subject,category) SELECT ?,COALESCE(MAX(number),1000)+1,?,?,? FROM support_tickets', id, user.id, ticket.subject, ticket.category),
      db.q("INSERT INTO support_messages(id,ticket_id,author_user_id,kind,body) VALUES (?,?,?,'creator',?)", newId(), id, user.id, ticket.body),
      notifyStaff(db, 'support', 'support', 'New creator support request', ticket.subject, 'support', id),
    ]);
    return { id };
  },
  async 'payout.add'({ db, user, input }) {
    const { method, label, details } = validatePayoutMethod(input), id = newId();
    if ((await db.one('SELECT COUNT(*) AS n FROM payout_destinations WHERE user_id=? AND disabled_at IS NULL', user.id)).n >= 5) throw new InputError('Remove a payout method before adding another.');
    await db.batch([
      db.q("INSERT INTO payout_destinations(id,user_id,method,masked_label,details,key_version) VALUES (?,?,?,?,?,'plain')", id, user.id, method, label, JSON.stringify(details)),
      notifyStaff(db, 'payouts', 'earnings', 'A payout method needs checking', label, 'payouts'),
    ]);
  },
  async 'payout.remove'({ db, user, input }) {
    const removed = await db.one("UPDATE payout_destinations SET disabled_at=unixepoch() WHERE id=? AND user_id=? AND disabled_at IS NULL AND id NOT IN (SELECT destination_id FROM withdrawal_requests WHERE status IN ('requested','processing')) RETURNING id", String(input.id), user.id);
    if (!removed) throw new InputError('This payout method has a withdrawal in progress.');
  },
  async 'withdrawal.request'({ db, user, input, mail, site }) {
    const amount = input.amount;
    if (!Number.isSafeInteger(amount) || amount < MIN_WITHDRAWAL_PAISA) throw new InputError(`The minimum withdrawal is ${rupees(MIN_WITHDRAWAL_PAISA)}.`);
    const method = await db.one("SELECT p.id,p.masked_label AS label,u.email,u.display_name AS name,COALESCE(json_extract(u.notification_prefs,'$.earnings'),1) AS wants FROM payout_destinations p JOIN users u ON u.id=p.user_id WHERE p.id=? AND p.user_id=?", String(input.methodId), user.id);
    if (!method) throw new InputError('Choose a verified payout method.');
    await db.batch([
      db.q('INSERT INTO withdrawal_requests(id,user_id,destination_id,amount_paisa,last_actor_user_id) VALUES (?,?,?,?,?)', newId(), user.id, method.id, amount, user.id),
      notifyStaff(db, 'payouts', 'earnings', 'New withdrawal request', rupees(amount), 'payouts'),
    ]);
    if (method.wants) await mail(method.email, withdrawalEmail({ status: 'requested', name: method.name, amount: rupees(amount), label: method.label, site }));
  },
  async 'withdrawal.cancel'({ db, user, input }) {
    const cancelled = await db.one("UPDATE withdrawal_requests SET status='cancelled',last_actor_user_id=? WHERE id=? AND user_id=? AND status='requested' RETURNING id", user.id, String(input.id), user.id);
    if (!cancelled) throw new InputError('This withdrawal can no longer be cancelled.');
  },
};

// ---------- Admin writes: [required permission, handler]. null = any team member.

const WITHDRAWAL_STEPS = { processing: 'is being processed', paid: 'has been paid', rejected: 'was declined', failed: 'could not be completed' };
const adminActions = {
  ...Object.fromEntries(Object.entries(shared(true)).map(([name, run]) => [name, [name.startsWith('ticket.') ? 'support' : null, run]])),
  'campaign.save': ['campaigns', async ({ db, user, input }) => {
    const c = validateCampaign(input), now = nowSeconds();
    const existing = input.id ? await db.one('SELECT id,status,published_at FROM campaigns WHERE id=?', String(input.id)) : null;
    if (input.id && !existing) throw new InputError('Campaign not found.');
    const platforms = JSON.stringify(c.platforms);
    if (existing && await db.one('SELECT 1 AS used FROM clips WHERE campaign_id=? AND platform NOT IN (SELECT value FROM json_each(?)) LIMIT 1', existing.id, platforms)) throw new InputError('Keep platforms that already have submitted clips.');
    const brand = await db.one('SELECT id FROM brands WHERE name=? COLLATE NOCASE', c.brand);
    const id = existing?.id ?? newId(), brandId = brand?.id ?? newId();
    const publishedAt = existing?.published_at ?? (c.status === 'published' ? now : null);
    // campaign_type only knows the first three types; kind holds the real one (migration 0008).
    const legacyType = ['ugc', 'sound'].includes(c.type) ? c.type : 'clipping';
    const values = [brandId, c.title, c.category, legacyType, c.status, c.brief, c.rules, c.assets, c.rate, c.cap, c.budget, c.interval, c.startsAt, c.endsAt, c.art, publishedAt, c.type];
    const slug = `${c.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 80)}-${id.slice(0, 8)}`;
    await db.batch([
      !brand && db.q('INSERT INTO brands(id,name) VALUES (?,?)', brandId, c.brand),
      existing ? db.q('UPDATE campaigns SET brand_id=?,title=?,category=?,campaign_type=?,status=?,brief=?,content_requirements=?,source_assets_url=?,rate_paisa_per_1000=?,max_payout_paisa=?,total_budget_paisa=?,view_check_interval_hours=?,starts_at=?,ends_at=?,cover=?,published_at=?,kind=?,updated_at=unixepoch() WHERE id=?', ...values, id)
        : db.q('INSERT INTO campaigns(brand_id,title,category,campaign_type,status,brief,content_requirements,source_assets_url,rate_paisa_per_1000,max_payout_paisa,total_budget_paisa,view_check_interval_hours,starts_at,ends_at,cover,published_at,kind,id,slug) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', ...values, id, slug),
      db.q('INSERT OR IGNORE INTO campaign_platforms(campaign_id,platform) SELECT ?,value FROM json_each(?)', id, platforms),
      db.q('DELETE FROM campaign_platforms WHERE campaign_id=? AND platform NOT IN (SELECT value FROM json_each(?))', id, platforms),
      audit(db, user, existing ? 'campaign.update' : 'campaign.create', 'campaign', id, `${existing ? 'Updated' : 'Created'} campaign: ${c.title} · ${c.status}`),
      c.status === 'published' && !existing?.published_at && c.startsAt <= now && c.endsAt > now && db.q(
        "INSERT INTO notifications(id,user_id,workspace,title,body,target) SELECT lower(hex(randomblob(16))),id,'creator','A new campaign is live',?,'campaigns' FROM users "
        + "WHERE status='active' AND id NOT IN (SELECT user_id FROM admin_members) AND COALESCE(json_extract(notification_prefs,'$.campaigns'),1)=1", c.title),
    ]);
  }],
  'clip.review': ['review', async ({ db, user, input, mail, site }) => {
    const clip = await db.one("SELECT c.id,c.user_id,c.title,c.social_account_id,k.rate_paisa_per_1000 AS rate,k.max_payout_paisa AS cap,k.title AS campaign,u.email,u.display_name AS name,COALESCE(json_extract(u.notification_prefs,'$.clips'),1) AS wants FROM clips c JOIN campaigns k ON k.id=c.campaign_id JOIN users u ON u.id=c.user_id WHERE c.id=?", String(input.id));
    if (!clip) throw new InputError('Clip not found.');
    if (clip.user_id === user.id) throw new InputError('Another team member must review your own clip.');
    if (!['approved', 'rejected'].includes(input.decision)) throw new InputError('Choose a review decision.');
    const approve = input.decision === 'approved', now = nowSeconds();
    const note = cleanText(input.note, approve ? 0 : 3, 2000, approve ? 'Note' : 'A reason for the creator');
    await db.batch([
      approve ? db.q("UPDATE clips SET status='approved',approved_rate_paisa_per_1000=?,approved_cap_paisa=?,approved_at=?,reviewed_at=?,updated_at=? WHERE id=?", clip.rate, clip.cap, now, now, now, clip.id)
        : db.q("UPDATE clips SET status='rejected',reviewed_at=?,updated_at=? WHERE id=?", now, now, clip.id),
      db.q('INSERT INTO clip_reviews(id,clip_id,reviewer_admin_id,decision,reason_code,internal_note,creator_feedback) VALUES (?,?,?,?,?,?,?)', newId(), clip.id, user.id, approve ? 'approve' : 'reject', approve ? null : 'changes_requested', approve ? note || null : null, approve ? null : note),
      audit(db, user, 'clip.review', 'clip', clip.id, `${approve ? 'Approved' : 'Requested changes for'}: ${clip.title}`),
      notifyCreator(db, clip.user_id, 'clips', approve ? 'Your clip was approved' : 'Your clip needs changes', clip.title, 'clips'),
    ]);
    // The creator's "Clip status" preference covers both the in-app notice and this email.
    if (clip.wants) await mail(clip.email, clipDecisionEmail({ approved: approve, name: clip.name, clipTitle: clip.title, campaign: clip.campaign, feedback: note, site }));
  }],
  'social.review': ['review', async ({ db, user, input }) => {
    const row = await db.one("SELECT id,user_id,handle,profile_url FROM social_accounts WHERE id=? AND verification_status='pending'", String(input.id));
    if (!row) throw new InputError('This profile was already checked.');
    if (row.user_id === user.id) throw new InputError('Another team member must check your own profile.');
    const approve = input.approve === true;
    if (approve && await db.one("SELECT 1 AS taken FROM social_accounts WHERE profile_url=? AND id<>? AND verification_status='verified'", row.profile_url, row.id)) throw new InputError('Another creator already verified this profile.');
    await db.batch([
      db.q(`UPDATE social_accounts SET verification_status=?,verified_at=${approve ? 'unixepoch()' : 'NULL'},updated_at=unixepoch() WHERE id=?`, approve ? 'verified' : 'rejected', row.id),
      audit(db, user, 'social.review', 'social_account', row.id, `${approve ? 'Verified' : 'Declined'} social profile: ${row.handle}`),
      notifyCreator(db, row.user_id, 'clips', approve ? 'Your social profile is verified' : 'We couldn’t find your code', approve ? `${row.handle} is ready for clips.` : `Add the code to the bio of ${row.handle}, then ask for a new check.`, 'socials'),
    ]);
  }],
  'clip.check': ['review', async ({ db, user, input }) => {
    const clip = await db.one('SELECT c.id,c.user_id,c.title,c.status,c.approved_at,c.approved_rate_paisa_per_1000 AS rate,c.approved_cap_paisa AS cap,k.id AS campaign_id,k.total_budget_paisa AS budget FROM clips c JOIN campaigns k ON k.id=c.campaign_id WHERE c.id=?', String(input.id));
    if (clip?.status !== 'approved') throw new InputError('Approve the clip before recording views.');
    if (clip.user_id === user.id) throw new InputError('Another team member must check your own clip.');
    const [previous, totals] = await Promise.all([
      db.one('SELECT id,eligible_views AS eligible,observed_at AS at FROM view_snapshots WHERE clip_id=? ORDER BY observed_at DESC,recorded_at DESC,rowid DESC LIMIT 1', clip.id),
      db.one('SELECT COALESCE(SUM(e.amount_paisa),0) AS spend,COALESCE(SUM(CASE WHEN e.clip_id=? THEN e.amount_paisa END),0) AS earned FROM earnings_ledger e JOIN clips c ON c.id=e.clip_id WHERE c.campaign_id=?', clip.id, clip.campaign_id),
    ]);
    const { at, observed, eligible } = input;
    if (!Number.isSafeInteger(at) || at > nowSeconds() + 60 || at < (previous?.at ?? clip.approved_at)) throw new InputError('Check time must follow the last check and cannot be in the future.');
    const { credit, correction } = creditFor({ observed, eligible, previous: previous?.eligible ?? 0, rate: clip.rate, cap: clip.cap, budget: clip.budget, ...totals });
    const note = cleanText(input.note, correction ? 3 : 0, 2000, correction ? 'A reason for lowering the count' : 'Note');
    const snapshotId = newId();
    await db.batch([
      db.q("INSERT INTO view_snapshots(id,clip_id,observed_views,eligible_views,source,recorded_by_admin_id,observed_at,note) VALUES (?,?,?,?,'manual',?,?,?)", snapshotId, clip.id, observed, eligible, user.id, at, note || null),
      // Keyed on the previous check: two staff saving from the same starting count cannot both credit it.
      credit !== 0 && db.q('INSERT INTO earnings_ledger(id,user_id,clip_id,view_snapshot_id,entry_type,amount_paisa,idempotency_key,note) VALUES (?,?,?,?,?,?,?,?)',
        newId(), clip.user_id, clip.id, snapshotId, credit > 0 ? 'earning_credit' : 'earning_adjustment', credit, `credit:${clip.id}:${previous?.id ?? 'first'}`, note || null),
      audit(db, user, 'clip.check', 'clip', clip.id, `${correction ? 'Corrected' : 'Recorded'} ${eligible.toLocaleString('en-US')} eligible views for ${clip.title} (${rupees(credit)})`),
      notifyCreator(db, clip.user_id, 'earnings', 'Your clip performance was updated', clip.title, 'clips'),
    ]);
    return { credit };
  }],
  'payout.reveal': ['payouts', async ({ db, user, input }) => {
    const row = await db.one('SELECT id,user_id,method,masked_label,details FROM payout_destinations WHERE id=?', String(input.id));
    if (!row) throw new InputError('Payout method not found.');
    const details = JSON.parse(row.details);
    await audit(db, user, 'payout.reveal', 'payout_destination', row.id, `Viewed payment details: ${row.masked_label}`).run();
    return { method: row.method, details };
  }],
  'payout.review': ['payouts', async ({ db, user, input, mail, site }) => {
    const row = await db.one("SELECT p.id,p.user_id,p.masked_label,u.email,u.display_name AS name,COALESCE(json_extract(u.notification_prefs,'$.earnings'),1) AS wants FROM payout_destinations p JOIN users u ON u.id=p.user_id WHERE p.id=? AND p.verified_at IS NULL AND p.disabled_at IS NULL", String(input.id));
    if (!row) throw new InputError('This payout method was already checked.');
    if (row.user_id === user.id) throw new InputError('Another team member must check your own payout method.');
    const approve = input.approve === true;
    await db.batch([
      db.q(`UPDATE payout_destinations SET ${approve ? 'verified_at' : 'disabled_at'}=unixepoch() WHERE id=?`, row.id),
      audit(db, user, 'payout.review', 'payout_destination', row.id, `${approve ? 'Verified' : 'Declined'} payout method: ${row.masked_label}`),
      notifyCreator(db, row.user_id, 'earnings', approve ? 'Your payout method is ready' : 'Please add your payout method again', approve ? row.masked_label : `${row.masked_label} could not be confirmed. Check the details and add it again.`, 'payouts'),
    ]);
    if (row.wants) await mail(row.email, payoutMethodEmail({ approved: approve, name: row.name, label: row.masked_label, site }));
  }],
  'withdrawal.update': ['payouts', async ({ db, user, input, mail, site }) => {
    const row = await db.one("SELECT w.id,w.user_id,w.amount_paisa,p.masked_label AS label,u.email,u.display_name AS name,COALESCE(json_extract(u.notification_prefs,'$.earnings'),1) AS wants FROM withdrawal_requests w JOIN payout_destinations p ON p.id=w.destination_id JOIN users u ON u.id=w.user_id WHERE w.id=?", String(input.id));
    if (!row || !Object.hasOwn(WITHDRAWAL_STEPS, input.status)) throw new InputError('Choose a valid withdrawal and status.');
    if (row.user_id === user.id) throw new InputError('Another team member must handle your own withdrawal.');
    const paid = input.status === 'paid', stopped = ['rejected', 'failed'].includes(input.status);
    const reference = paid ? cleanText(input.reference, 3, 120, 'Transaction reference') : null;
    const note = stopped ? cleanText(input.note, 3, 2000, 'A reason for the creator') : null;
    const text = `${rupees(row.amount_paisa)} ${WITHDRAWAL_STEPS[input.status]}`;
    await db.batch([
      db.q('UPDATE withdrawal_requests SET status=?,transaction_reference=?,processed_at=?,creator_note=?,last_actor_user_id=? WHERE id=?', input.status, reference, paid || stopped ? nowSeconds() : null, note, user.id, row.id),
      audit(db, user, 'withdrawal.update', 'withdrawal', row.id, `Withdrawal: ${text}`),
      notifyCreator(db, row.user_id, 'earnings', `Your withdrawal ${WITHDRAWAL_STEPS[input.status]}`, stopped ? `${note} The amount is back in your balance.` : text, 'payouts'),
    ]);
    // "Processing" stays an in-app notice; the creator gets email for paid or stopped.
    if (row.wants && (paid || stopped)) await mail(row.email, withdrawalEmail({ status: input.status, name: row.name, amount: rupees(row.amount_paisa), label: row.label, reference, note, site }));
  }],
  'inquiry.update': ['inquiries', async ({ db, user, input }) => {
    if (!Object.hasOwn(INQUIRY_STATUSES, input.status)) throw new InputError('Choose a valid status.');
    const row = await db.one('UPDATE brand_inquiries SET status=? WHERE id=? RETURNING company_name', input.status, String(input.id));
    if (!row) throw new InputError('Enquiry not found.');
    await audit(db, user, 'inquiry.update', 'brand_inquiry', String(input.id), `Brand enquiry marked ${INQUIRY_STATUSES[input.status].toLowerCase()}`).run();
  }],
  'settings.save': ['campaigns', async ({ db, user, input }) => {
    if (!Number.isInteger(input.interval) || input.interval < 1 || input.interval > 168) throw new InputError('Choose a valid hour interval.');
    await db.batch([
      db.q('UPDATE workspace_settings SET default_interval_hours=? WHERE id=1', input.interval),
      audit(db, user, 'settings.save', 'workspace', 'settings', `Default view check interval set to ${input.interval}h`),
    ]);
  }],
  // role 'none' removes access. Owners cannot change their own role, so one owner always remains.
  'team.save': ['team', async ({ db, user, input }) => {
    const role = input.role;
    if (role !== 'none' && !Object.hasOwn(ROLE_DETAILS, role)) throw new InputError('Choose a valid role.');
    const person = await db.one("SELECT id,display_name AS name FROM users WHERE email=? AND status='active'", cleanText(input.email, 3, 320, 'Email'));
    if (!person) throw new InputError('Ask them to sign up and verify their email first, then add them here.');
    if (person.id === user.id) throw new InputError('Another owner must change your role.');
    await db.batch([
      role === 'none' ? db.q('UPDATE admin_members SET disabled_at=unixepoch() WHERE user_id=?', person.id)
        : db.q("INSERT INTO admin_members(user_id,role,invited_by_user_id,title) VALUES (?,?,?,'Salt Clips team') ON CONFLICT(user_id) DO UPDATE SET role=excluded.role,disabled_at=NULL", person.id, role, user.id),
      audit(db, user, 'team.save', 'admin_member', person.id, role === 'none' ? `Removed team access for ${person.name}` : `${person.name} is now ${ROLE_DETAILS[role].title}`),
    ]);
  }],
};

// ---------- Routes

async function saveInquiry(request, env, db) {
  const input = validateInquiry(await bodyJson(request, MAX_BODY_BYTES));
  const now = nowSeconds();
  if (!await allowRequest(env.DB, env.AUTH_SECRET, 'ip', `inquiry:${request.headers.get('CF-Connecting-IP') || 'local'}`, 5, now)) return json({ error: 'Too many requests. Try again later.' }, 429);
  await db.batch([
    db.q('INSERT INTO brand_inquiries(id,contact_name,company_name,phone,email,budget_band,preferred_time,message,delete_after) VALUES (?,?,?,?,?,?,?,?,?)',
      newId(), input.name, input.company, input.phone, input.email, input.budget, input.time, input.message, now + 365 * DAY),
    notifyStaff(db, 'inquiries', 'campaigns', 'New brand enquiry', input.company, 'inquiries'),
  ]);
  return json({ ok: true }, 201);
}
async function publicCampaigns(db) {
  const now = nowSeconds();
  return json({ campaigns: splitPlatforms(await db.rows('SELECT p.title,p.brand_name AS brand,p.category,c.kind AS type,p.rate_paisa_per_1000 AS rate,p.max_payout_paisa AS cap,c.cover AS art,'
    + '(SELECT group_concat(platform) FROM campaign_platforms x WHERE x.campaign_id=p.id) AS platforms FROM public_campaigns p JOIN campaigns c ON c.id=p.id '
    + 'WHERE p.starts_at<=? AND p.ends_at>? ORDER BY p.published_at DESC LIMIT 6', now, now)) });
}
async function workspace(request, env, db, admin, mail) {
  const user = await sessionUser(request, env);
  if (!user) return json({ error: 'Log in to continue.' }, 401);
  if (admin && !user.role) return json({ error: 'This account does not have team access.' }, 403);
  let result;
  if (request.method === 'POST') {
    const input = await bodyJson(request, MAX_BODY_BYTES);
    const actions = admin ? adminActions : creatorActions;
    if (!Object.hasOwn(actions, input.action)) return json({ error: 'Unknown action' }, 400);
    const [permission, run] = admin ? actions[input.action] : [null, actions[input.action]];
    if (permission && !permissionsFor(user.role)[permission]) return json({ error: 'Your role does not allow this.' }, 403);
    if (!admin && input.action !== 'notifications.read' && !await allowRequest(env.DB, env.AUTH_SECRET, 'email', `write:${user.id}`, 100, nowSeconds())) return json({ error: 'Too many changes. Try again later.' }, 429);
    result = await run({ db, env, user, input, mail, site: new URL(request.url).origin });
  }
  return json({ result, state: await (admin ? adminState : creatorState)(db, user) });
}

export async function handleWorkspace(request, env, connectSocket, ctx) {
  const { pathname } = new URL(request.url), db = store(env), { method } = request;
  try {
    if (pathname === '/api/campaigns' && method === 'GET') return await publicCampaigns(db);
    if (pathname === '/api/inquiries' && method === 'POST') return await saveInquiry(request, env, db);
    const match = /^\/api\/workspace\/(creator|admin)$/.exec(pathname);
    if (match && ['GET', 'POST'].includes(method)) return await workspace(request, env, db, match[1] === 'admin', mailer(env, connectSocket, ctx));
    return json({ error: 'Not found' }, 404);
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, 400);
    const known = DB_ERRORS.find(([pattern]) => pattern.test(error?.message || ''));
    if (known) return json({ error: known[1] }, 409);
    console.error('Workspace API failed', error?.name || 'Error', error?.message || '');
    return json({ error: 'Something went wrong. Please try again.' }, 503);
  }
}

export async function cleanup(env) {
  const db = store(env), now = nowSeconds();
  await db.batch([
    db.q('DELETE FROM brand_inquiries WHERE delete_after<=?', now),
    db.q('DELETE FROM auth_rate_limits WHERE window_start<?', now - DAY),
    db.q('DELETE FROM email_challenges WHERE expires_at<?', now - DAY),
    db.q('DELETE FROM auth_sessions WHERE expires_at<?', now),
  ]);
}
