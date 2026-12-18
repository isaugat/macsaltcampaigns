-- Live creator/admin workspaces: profiles, support, notifications, team access and review feedback.
ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '' CHECK (length(bio) <= 500);
ALTER TABLE users ADD COLUMN specialty TEXT NOT NULL DEFAULT '' CHECK (length(specialty) <= 100);
ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT 'rose' CHECK (avatar IN ('rose', 'peach', 'lilac', 'ink'));
ALTER TABLE users ADD COLUMN notification_prefs TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(notification_prefs));

-- Members are disabled, not deleted: reviews, counts and audit rows keep pointing at them.
ALTER TABLE admin_members ADD COLUMN title TEXT NOT NULL DEFAULT 'Mac Salt team' CHECK (length(title) BETWEEN 2 AND 100);
ALTER TABLE admin_members ADD COLUMN disabled_at INTEGER;

ALTER TABLE campaigns ADD COLUMN cover TEXT NOT NULL DEFAULT 'energy' CHECK (cover IN ('energy', 'podcast', 'music'));
ALTER TABLE clips ADD COLUMN title TEXT NOT NULL DEFAULT '' CHECK (length(title) <= 180);
-- Shown to the creator. clip_reviews.internal_note and withdrawal_requests.internal_note never are.
ALTER TABLE clip_reviews ADD COLUMN creator_feedback TEXT CHECK (creator_feedback IS NULL OR length(creator_feedback) <= 2000);
ALTER TABLE withdrawal_requests ADD COLUMN creator_note TEXT CHECK (creator_note IS NULL OR length(creator_note) <= 2000);

CREATE TABLE workspace_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  default_interval_hours INTEGER NOT NULL DEFAULT 6 CHECK (default_interval_hours BETWEEN 1 AND 168)
);
INSERT INTO workspace_settings(id) VALUES (1);

CREATE TABLE support_tickets (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  subject TEXT NOT NULL CHECK (length(subject) BETWEEN 5 AND 160),
  category TEXT NOT NULL CHECK (category IN ('account', 'campaign', 'earnings', 'payout', 'other')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'waiting_creator', 'resolved')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_support_tickets_user ON support_tickets(user_id, updated_at DESC);
CREATE INDEX idx_support_tickets_queue ON support_tickets(status, updated_at DESC);

CREATE TABLE support_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  -- 'internal' rows are staff notes and must never reach a creator response.
  kind TEXT NOT NULL CHECK (kind IN ('creator', 'admin', 'internal')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 2 AND 4000),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_support_messages_ticket ON support_messages(ticket_id, created_at);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace TEXT NOT NULL CHECK (workspace IN ('creator', 'admin')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 200),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 500),
  target TEXT NOT NULL CHECK (length(target) BETWEEN 2 AND 40),
  ticket_id TEXT REFERENCES support_tickets(id) ON DELETE CASCADE,
  read_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_notifications_user ON notifications(user_id, workspace, created_at DESC);

-- Two reviewers cannot both decide the same submission; the second write fails.
CREATE TRIGGER trg_clip_status_transition
BEFORE UPDATE OF status ON clips
WHEN NOT (
  (OLD.status = 'submitted' AND NEW.status IN ('approved', 'rejected'))
  OR (OLD.status = 'rejected' AND NEW.status = 'submitted')
  OR (OLD.status = 'approved' AND NEW.status = 'flagged')
  OR (OLD.status = 'flagged' AND NEW.status IN ('approved', 'rejected'))
)
BEGIN SELECT RAISE(ABORT, 'invalid clip status transition'); END;
