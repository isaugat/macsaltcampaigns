-- Bounded request counters for email-code abuse control. Delete expired windows periodically.
CREATE TABLE auth_rate_limits (
  scope TEXT NOT NULL CHECK (scope IN ('email', 'ip')),
  subject_hash TEXT NOT NULL CHECK (length(subject_hash) = 64),
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1 CHECK (request_count BETWEEN 1 AND 100),
  PRIMARY KEY (scope, subject_hash, window_start)
);
CREATE INDEX idx_auth_rate_limits_expiry ON auth_rate_limits(window_start);
