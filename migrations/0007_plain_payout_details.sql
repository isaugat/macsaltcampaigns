-- Owner decision (18 December 2026): payout details are stored as plain JSON, not encrypted.
-- Staff permission checks still decide who sees the full details.
ALTER TABLE payout_destinations RENAME COLUMN encrypted_details TO details;
