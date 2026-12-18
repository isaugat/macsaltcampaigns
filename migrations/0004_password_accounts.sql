-- Password login; email codes are only for signup verification and password reset.
ALTER TABLE users ADD COLUMN password_hash TEXT
  CHECK (password_hash IS NULL OR length(password_hash) BETWEEN 70 AND 200);

CREATE TRIGGER trg_active_user_password_insert
BEFORE INSERT ON users
WHEN NEW.status = 'active' AND NEW.password_hash IS NULL
BEGIN SELECT RAISE(ABORT, 'active user requires password hash'); END;

CREATE TRIGGER trg_active_user_password_update
BEFORE UPDATE OF status, password_hash ON users
WHEN NEW.status = 'active' AND NEW.password_hash IS NULL
BEGIN SELECT RAISE(ABORT, 'active user requires password hash'); END;

-- A password reset cannot leave old browser sessions valid.
CREATE TRIGGER trg_password_change_revoke_sessions
AFTER UPDATE OF password_hash ON users
WHEN OLD.password_hash IS NOT NEW.password_hash
BEGIN
  UPDATE auth_sessions SET revoked_at = unixepoch()
  WHERE user_id = NEW.id AND revoked_at IS NULL;
END;
