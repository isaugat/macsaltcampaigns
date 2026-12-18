-- Mac Salt Campaign · D1/SQLite baseline schema.
-- Money is stored as integer paisa (100 paisa = NPR 1). Times are UTC Unix seconds.
-- Do not add BEGIN/COMMIT here: Cloudflare's migration runner supplies the transaction.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(email) BETWEEN 3 AND 320),
  password_hash TEXT,
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 2 AND 120),
  city TEXT,
  status TEXT NOT NULL DEFAULT 'pending_email'
    CHECK (status IN ('pending_email', 'active', 'suspended', 'closed')),
  email_verified_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  closed_at INTEGER,
  CHECK (status <> 'active' OR email_verified_at IS NOT NULL)
);

CREATE TABLE admin_members (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN ('owner', 'operations', 'reviewer', 'finance')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  invited_by_user_id TEXT REFERENCES admin_members(user_id) ON DELETE SET NULL
);

-- Only hashes of single-use email codes/links and session tokens belong in D1.
CREATE TABLE email_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL COLLATE NOCASE CHECK (length(email) BETWEEN 3 AND 320),
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'sign_in', 'reset_access')),
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (expires_at > created_at)
);
CREATE INDEX idx_email_challenges_lookup ON email_challenges(email, purpose, expires_at);
CREATE INDEX idx_email_challenges_user ON email_challenges(user_id, created_at DESC);

CREATE TABLE auth_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_seen_at INTEGER,
  CHECK (expires_at > created_at)
);
CREATE INDEX idx_auth_sessions_user ON auth_sessions(user_id, expires_at);

CREATE TABLE social_accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  platform TEXT NOT NULL CHECK (platform IN ('tiktok', 'instagram', 'youtube', 'facebook')),
  handle TEXT NOT NULL COLLATE NOCASE CHECK (length(handle) BETWEEN 1 AND 120),
  profile_url TEXT NOT NULL CHECK (profile_url LIKE 'https://%'),
  verification_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending', 'verified', 'rejected')),
  verified_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (user_id, platform, handle),
  UNIQUE (id, user_id, platform),
  CHECK (verification_status <> 'verified' OR verified_at IS NOT NULL)
);
CREATE INDEX idx_social_accounts_user ON social_accounts(user_id, verification_status);

CREATE TABLE brands (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 160),
  contact_email TEXT COLLATE NOCASE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- No form writes to this table until privacy copy, retention, and API protection are ready.
CREATE TABLE brand_inquiries (
  id TEXT PRIMARY KEY,
  brand_id TEXT REFERENCES brands(id) ON DELETE SET NULL,
  contact_name TEXT NOT NULL CHECK (length(contact_name) BETWEEN 2 AND 120),
  company_name TEXT NOT NULL CHECK (length(company_name) BETWEEN 2 AND 160),
  phone TEXT NOT NULL CHECK (length(phone) BETWEEN 7 AND 32),
  email TEXT COLLATE NOCASE,
  budget_band TEXT NOT NULL CHECK (budget_band IN ('unsure', 'under_1_lakh', '1_to_5_lakh', '5_to_10_lakh', 'over_10_lakh')),
  preferred_time TEXT NOT NULL CHECK (preferred_time IN ('morning', 'afternoon', 'late_afternoon')),
  message TEXT CHECK (message IS NULL OR length(message) <= 4000),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'qualified', 'closed')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  delete_after INTEGER NOT NULL,
  CHECK (delete_after > created_at)
);
CREATE INDEX idx_brand_inquiries_queue ON brand_inquiries(status, created_at DESC);
CREATE INDEX idx_brand_inquiries_retention ON brand_inquiries(delete_after);

CREATE TABLE campaigns (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 180),
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 3 AND 180),
  category TEXT NOT NULL CHECK (length(category) BETWEEN 2 AND 80),
  campaign_type TEXT NOT NULL CHECK (campaign_type IN ('clipping', 'ugc', 'sound')),
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'invite_only')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'paused', 'ended', 'archived')),
  brief TEXT NOT NULL DEFAULT '' CHECK (length(brief) <= 20000),
  source_assets_url TEXT CHECK (source_assets_url IS NULL OR source_assets_url LIKE 'https://%'),
  rate_paisa_per_1000 INTEGER NOT NULL CHECK (rate_paisa_per_1000 > 0),
  max_payout_paisa INTEGER NOT NULL CHECK (max_payout_paisa > 0),
  total_budget_paisa INTEGER NOT NULL CHECK (total_budget_paisa >= max_payout_paisa),
  starts_at INTEGER,
  ends_at INTEGER,
  published_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at),
  CHECK (status <> 'published' OR published_at IS NOT NULL)
);
CREATE INDEX idx_campaigns_public ON campaigns(status, visibility, ends_at);
CREATE INDEX idx_campaigns_brand ON campaigns(brand_id, created_at DESC);

-- API reads from this allowlist; internal source economics live in a separate table.
CREATE VIEW public_campaigns AS
SELECT c.id, c.brand_id, b.name AS brand_name, c.title, c.slug, c.category,
       c.campaign_type, c.brief, c.source_assets_url, c.rate_paisa_per_1000,
       c.max_payout_paisa, c.starts_at, c.ends_at, c.published_at
FROM campaigns c JOIN brands b ON b.id = c.brand_id
WHERE c.status = 'published' AND c.visibility = 'public';

CREATE TABLE campaign_platforms (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('tiktok', 'instagram', 'youtube', 'facebook')),
  PRIMARY KEY (campaign_id, platform)
);

-- Internal source economics must never be joined into a public campaign response.
CREATE TABLE campaign_sources (
  campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK (source_type IN ('direct_brand', 'content_rewards', 'clipster', 'other')),
  source_name TEXT,
  source_url TEXT CHECK (source_url IS NULL OR source_url LIKE 'https://%'),
  source_currency TEXT CHECK (source_currency IS NULL OR source_currency IN ('NPR', 'USD')),
  source_rate_minor_per_1000 INTEGER CHECK (source_rate_minor_per_1000 IS NULL OR source_rate_minor_per_1000 >= 0),
  internal_notes TEXT CHECK (internal_notes IS NULL OR length(internal_notes) <= 4000),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE campaign_cash_receipts (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE RESTRICT,
  amount_paisa_npr INTEGER NOT NULL CHECK (amount_paisa_npr > 0),
  external_reference TEXT,
  received_at INTEGER NOT NULL,
  recorded_by_admin_id TEXT NOT NULL REFERENCES admin_members(user_id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_campaign_cash_receipts_campaign ON campaign_cash_receipts(campaign_id, received_at DESC);

CREATE TABLE campaign_memberships (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'joined' CHECK (status IN ('joined', 'left', 'removed')),
  joined_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (campaign_id, user_id)
);
CREATE INDEX idx_campaign_memberships_user ON campaign_memberships(user_id, status, joined_at DESC);

CREATE TABLE clips (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  social_account_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('tiktok', 'instagram', 'youtube', 'facebook')),
  posted_url TEXT NOT NULL UNIQUE CHECK (posted_url LIKE 'https://%' AND length(posted_url) <= 2048),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'rejected', 'flagged')),
  approved_rate_paisa_per_1000 INTEGER CHECK (approved_rate_paisa_per_1000 IS NULL OR approved_rate_paisa_per_1000 > 0),
  approved_cap_paisa INTEGER CHECK (approved_cap_paisa IS NULL OR approved_cap_paisa > 0),
  submitted_at INTEGER NOT NULL DEFAULT (unixepoch()),
  reviewed_at INTEGER,
  approved_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (id, user_id),
  FOREIGN KEY (campaign_id, user_id) REFERENCES campaign_memberships(campaign_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (campaign_id, platform) REFERENCES campaign_platforms(campaign_id, platform) ON DELETE RESTRICT,
  FOREIGN KEY (social_account_id, user_id, platform) REFERENCES social_accounts(id, user_id, platform) ON DELETE RESTRICT,
  CHECK (status NOT IN ('approved', 'flagged') OR (approved_rate_paisa_per_1000 IS NOT NULL AND approved_cap_paisa IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE INDEX idx_clips_creator ON clips(user_id, submitted_at DESC);
CREATE INDEX idx_clips_review_queue ON clips(status, submitted_at);
CREATE INDEX idx_clips_campaign ON clips(campaign_id, status);

CREATE TABLE clip_reviews (
  id TEXT PRIMARY KEY,
  clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE RESTRICT,
  reviewer_admin_id TEXT NOT NULL REFERENCES admin_members(user_id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK (decision IN ('approve', 'reject', 'flag', 'unflag')),
  reason_code TEXT,
  internal_note TEXT CHECK (internal_note IS NULL OR length(internal_note) <= 4000),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (decision <> 'reject' OR reason_code IS NOT NULL)
);
CREATE INDEX idx_clip_reviews_clip ON clip_reviews(clip_id, created_at DESC);

-- Each count is an immutable observation; a correction is a new row.
CREATE TABLE view_snapshots (
  id TEXT PRIMARY KEY,
  clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE RESTRICT,
  observed_views INTEGER NOT NULL CHECK (observed_views >= 0),
  eligible_views INTEGER NOT NULL CHECK (eligible_views BETWEEN 0 AND observed_views),
  source TEXT NOT NULL CHECK (source IN ('manual', 'platform_api')),
  recorded_by_admin_id TEXT REFERENCES admin_members(user_id) ON DELETE RESTRICT,
  observed_at INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL DEFAULT (unixepoch()),
  note TEXT CHECK (note IS NULL OR length(note) <= 2000),
  UNIQUE (id, clip_id),
  CHECK (source <> 'manual' OR recorded_by_admin_id IS NOT NULL)
);
CREATE INDEX idx_view_snapshots_latest ON view_snapshots(clip_id, observed_at DESC, recorded_at DESC);

-- Destination details are application-encrypted before storage. No raw wallet IDs or bank data.
CREATE TABLE payout_destinations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  method TEXT NOT NULL CHECK (method IN ('esewa', 'khalti', 'bank')),
  masked_label TEXT NOT NULL CHECK (length(masked_label) BETWEEN 2 AND 120),
  encrypted_details BLOB NOT NULL CHECK (length(encrypted_details) > 16),
  key_version TEXT NOT NULL CHECK (length(key_version) BETWEEN 1 AND 40),
  verified_at INTEGER,
  disabled_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (id, user_id)
);
CREATE INDEX idx_payout_destinations_user ON payout_destinations(user_id, disabled_at);

CREATE TABLE withdrawal_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  destination_id TEXT NOT NULL,
  amount_paisa INTEGER NOT NULL CHECK (amount_paisa > 0),
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'processing', 'paid', 'cancelled', 'rejected', 'failed')),
  transaction_reference TEXT UNIQUE,
  requested_at INTEGER NOT NULL DEFAULT (unixepoch()),
  processed_at INTEGER,
  last_actor_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  internal_note TEXT CHECK (internal_note IS NULL OR length(internal_note) <= 4000),
  UNIQUE (id, user_id),
  FOREIGN KEY (destination_id, user_id) REFERENCES payout_destinations(id, user_id) ON DELETE RESTRICT,
  CHECK (status <> 'paid' OR (transaction_reference IS NOT NULL AND processed_at IS NOT NULL))
);
CREATE INDEX idx_withdrawals_creator ON withdrawal_requests(user_id, requested_at DESC);
CREATE INDEX idx_withdrawals_queue ON withdrawal_requests(status, requested_at);

CREATE TABLE earnings_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  clip_id TEXT,
  view_snapshot_id TEXT,
  withdrawal_id TEXT,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('earning_credit', 'earning_adjustment', 'withdrawal_hold', 'withdrawal_release')),
  amount_paisa INTEGER NOT NULL CHECK (amount_paisa <> 0),
  idempotency_key TEXT NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  note TEXT CHECK (note IS NULL OR length(note) <= 2000),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (clip_id, user_id) REFERENCES clips(id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (view_snapshot_id, clip_id) REFERENCES view_snapshots(id, clip_id) ON DELETE RESTRICT,
  FOREIGN KEY (withdrawal_id, user_id) REFERENCES withdrawal_requests(id, user_id) ON DELETE RESTRICT,
  CHECK (
    (entry_type IN ('earning_credit', 'earning_adjustment') AND clip_id IS NOT NULL AND view_snapshot_id IS NOT NULL AND withdrawal_id IS NULL)
    OR
    (entry_type IN ('withdrawal_hold', 'withdrawal_release') AND withdrawal_id IS NOT NULL AND clip_id IS NULL AND view_snapshot_id IS NULL)
  ),
  CHECK (
    (entry_type = 'earning_credit' AND amount_paisa > 0)
    OR (entry_type = 'earning_adjustment')
    OR (entry_type = 'withdrawal_hold' AND amount_paisa < 0)
    OR (entry_type = 'withdrawal_release' AND amount_paisa > 0)
  )
);
CREATE INDEX idx_earnings_ledger_user ON earnings_ledger(user_id, created_at DESC);
CREATE INDEX idx_earnings_ledger_clip ON earnings_ledger(clip_id);
CREATE INDEX idx_earnings_ledger_withdrawal ON earnings_ledger(withdrawal_id);
CREATE UNIQUE INDEX idx_one_credit_per_snapshot ON earnings_ledger(view_snapshot_id)
  WHERE entry_type = 'earning_credit';
CREATE UNIQUE INDEX idx_one_hold_per_withdrawal ON earnings_ledger(withdrawal_id) WHERE entry_type = 'withdrawal_hold';
CREATE UNIQUE INDEX idx_one_release_per_withdrawal ON earnings_ledger(withdrawal_id) WHERE entry_type = 'withdrawal_release';

CREATE VIEW creator_balances AS
SELECT u.id AS user_id, COALESCE(SUM(e.amount_paisa), 0) AS available_paisa
FROM users u LEFT JOIN earnings_ledger e ON e.user_id = u.id
GROUP BY u.id;

CREATE TABLE withdrawal_events (
  id TEXT PRIMARY KEY,
  withdrawal_id TEXT NOT NULL REFERENCES withdrawal_requests(id) ON DELETE RESTRICT,
  actor_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  from_status TEXT,
  to_status TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_withdrawal_events_request ON withdrawal_events(withdrawal_id, created_at);

CREATE TABLE admin_audit_events (
  id TEXT PRIMARY KEY,
  actor_admin_id TEXT NOT NULL REFERENCES admin_members(user_id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (length(action) BETWEEN 3 AND 100),
  entity_type TEXT NOT NULL CHECK (length(entity_type) BETWEEN 2 AND 80),
  entity_id TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_admin_audit_entity ON admin_audit_events(entity_type, entity_id, created_at DESC);

-- Finance invariants. Withdrawal holds are created automatically and atomically.
CREATE TRIGGER trg_withdrawal_destination_active
BEFORE INSERT ON withdrawal_requests
WHEN NOT EXISTS (
  SELECT 1 FROM payout_destinations
  WHERE id = NEW.destination_id AND user_id = NEW.user_id
    AND verified_at IS NOT NULL AND disabled_at IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'payout destination is not verified');
END;

CREATE TRIGGER trg_ledger_hold_available
BEFORE INSERT ON earnings_ledger
WHEN NEW.entry_type = 'withdrawal_hold'
  AND (SELECT COALESCE(SUM(amount_paisa), 0) FROM earnings_ledger WHERE user_id = NEW.user_id) < -NEW.amount_paisa
BEGIN
  SELECT RAISE(ABORT, 'insufficient available balance');
END;

CREATE TRIGGER trg_ledger_hold_matches_request
BEFORE INSERT ON earnings_ledger
WHEN NEW.entry_type = 'withdrawal_hold'
  AND NEW.amount_paisa <> -(SELECT amount_paisa FROM withdrawal_requests WHERE id = NEW.withdrawal_id)
BEGIN
  SELECT RAISE(ABORT, 'withdrawal hold does not match request');
END;

CREATE TRIGGER trg_ledger_release_matches_hold
BEFORE INSERT ON earnings_ledger
WHEN NEW.entry_type = 'withdrawal_release'
  AND (NEW.amount_paisa <> -COALESCE((
    SELECT amount_paisa FROM earnings_ledger
    WHERE withdrawal_id = NEW.withdrawal_id AND entry_type = 'withdrawal_hold'
  ), 0) OR (SELECT status FROM withdrawal_requests WHERE id = NEW.withdrawal_id)
    NOT IN ('cancelled', 'rejected', 'failed'))
BEGIN
  SELECT RAISE(ABORT, 'withdrawal release does not match hold');
END;

CREATE TRIGGER trg_ledger_earning_budget
BEFORE INSERT ON earnings_ledger
WHEN NEW.entry_type IN ('earning_credit', 'earning_adjustment')
BEGIN
  SELECT CASE WHEN (SELECT status FROM clips WHERE id = NEW.clip_id) <> 'approved'
    THEN RAISE(ABORT, 'clip is not approved') END;
  SELECT CASE WHEN (
    SELECT COALESCE(SUM(amount_paisa), 0) FROM earnings_ledger
    WHERE clip_id = NEW.clip_id AND entry_type IN ('earning_credit', 'earning_adjustment')
  ) + NEW.amount_paisa > (SELECT approved_cap_paisa FROM clips WHERE id = NEW.clip_id)
    THEN RAISE(ABORT, 'clip payout cap exceeded') END;
  SELECT CASE WHEN (
    SELECT COALESCE(SUM(e.amount_paisa), 0)
    FROM earnings_ledger e JOIN clips c ON c.id = e.clip_id
    WHERE c.campaign_id = (SELECT campaign_id FROM clips WHERE id = NEW.clip_id)
      AND e.entry_type IN ('earning_credit', 'earning_adjustment')
  ) + NEW.amount_paisa > (
    SELECT total_budget_paisa FROM campaigns
    WHERE id = (SELECT campaign_id FROM clips WHERE id = NEW.clip_id)
  ) THEN RAISE(ABORT, 'campaign budget exceeded') END;
END;

CREATE TRIGGER trg_campaign_budget_floor
BEFORE UPDATE OF total_budget_paisa ON campaigns
WHEN NEW.total_budget_paisa < (
  SELECT COALESCE(SUM(e.amount_paisa), 0)
  FROM earnings_ledger e JOIN clips c ON c.id = e.clip_id
  WHERE c.campaign_id = OLD.id AND e.entry_type IN ('earning_credit', 'earning_adjustment')
)
BEGIN SELECT RAISE(ABORT, 'budget is below credited earnings'); END;

CREATE TRIGGER trg_clip_cap_floor
BEFORE UPDATE OF approved_cap_paisa ON clips
WHEN NEW.approved_cap_paisa < (
  SELECT COALESCE(SUM(amount_paisa), 0) FROM earnings_ledger
  WHERE clip_id = OLD.id AND entry_type IN ('earning_credit', 'earning_adjustment')
)
BEGIN SELECT RAISE(ABORT, 'cap is below credited earnings'); END;

CREATE TRIGGER trg_withdrawal_reserve
AFTER INSERT ON withdrawal_requests
BEGIN
  INSERT INTO earnings_ledger (id, user_id, withdrawal_id, entry_type, amount_paisa, idempotency_key)
  VALUES ('hold:' || NEW.id, NEW.user_id, NEW.id, 'withdrawal_hold', -NEW.amount_paisa, 'withdrawal_hold:' || NEW.id);
  INSERT INTO withdrawal_events (id, withdrawal_id, actor_user_id, from_status, to_status)
  VALUES ('created:' || NEW.id, NEW.id, NEW.last_actor_user_id, NULL, NEW.status);
END;

CREATE TRIGGER trg_withdrawal_status_transition
BEFORE UPDATE OF status ON withdrawal_requests
WHEN NEW.status <> OLD.status AND NOT (
  (OLD.status = 'requested' AND NEW.status IN ('processing', 'cancelled', 'rejected'))
  OR (OLD.status = 'processing' AND NEW.status IN ('paid', 'failed'))
)
BEGIN
  SELECT RAISE(ABORT, 'invalid withdrawal status transition');
END;

CREATE TRIGGER trg_withdrawal_fixed_terms
BEFORE UPDATE OF user_id, destination_id, amount_paisa, requested_at ON withdrawal_requests
WHEN NEW.user_id <> OLD.user_id OR NEW.destination_id <> OLD.destination_id
  OR NEW.amount_paisa <> OLD.amount_paisa OR NEW.requested_at <> OLD.requested_at
BEGIN SELECT RAISE(ABORT, 'withdrawal terms are immutable'); END;

CREATE TRIGGER trg_paid_reference_immutable
BEFORE UPDATE OF transaction_reference, processed_at ON withdrawal_requests
WHEN OLD.status = 'paid' AND (
  NEW.transaction_reference IS NOT OLD.transaction_reference
  OR NEW.processed_at IS NOT OLD.processed_at
)
BEGIN SELECT RAISE(ABORT, 'paid transaction reference is immutable'); END;

CREATE TRIGGER trg_withdrawal_status_event
AFTER UPDATE OF status ON withdrawal_requests
WHEN NEW.status <> OLD.status
BEGIN
  INSERT INTO withdrawal_events (id, withdrawal_id, actor_user_id, from_status, to_status)
  VALUES (lower(hex(randomblob(16))), NEW.id, NEW.last_actor_user_id, OLD.status, NEW.status);
END;

CREATE TRIGGER trg_withdrawal_release
AFTER UPDATE OF status ON withdrawal_requests
WHEN NEW.status IN ('cancelled', 'rejected', 'failed') AND NEW.status <> OLD.status
BEGIN
  INSERT INTO earnings_ledger (id, user_id, withdrawal_id, entry_type, amount_paisa, idempotency_key)
  VALUES ('release:' || NEW.id, NEW.user_id, NEW.id, 'withdrawal_release', NEW.amount_paisa, 'withdrawal_release:' || NEW.id);
END;

CREATE TRIGGER trg_ledger_no_update BEFORE UPDATE ON earnings_ledger
BEGIN SELECT RAISE(ABORT, 'ledger entries are immutable'); END;
CREATE TRIGGER trg_ledger_no_delete BEFORE DELETE ON earnings_ledger
BEGIN SELECT RAISE(ABORT, 'ledger entries are immutable'); END;
CREATE TRIGGER trg_views_no_update BEFORE UPDATE ON view_snapshots
BEGIN SELECT RAISE(ABORT, 'view snapshots are immutable'); END;
CREATE TRIGGER trg_views_no_delete BEFORE DELETE ON view_snapshots
BEGIN SELECT RAISE(ABORT, 'view snapshots are immutable'); END;
CREATE TRIGGER trg_withdrawals_no_delete BEFORE DELETE ON withdrawal_requests
BEGIN SELECT RAISE(ABORT, 'withdrawal requests are immutable records'); END;
CREATE TRIGGER trg_admin_audit_no_update BEFORE UPDATE ON admin_audit_events
BEGIN SELECT RAISE(ABORT, 'audit events are immutable'); END;
CREATE TRIGGER trg_admin_audit_no_delete BEFORE DELETE ON admin_audit_events
BEGIN SELECT RAISE(ABORT, 'audit events are immutable'); END;
