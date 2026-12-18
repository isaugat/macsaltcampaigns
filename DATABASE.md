# Database and operating rules

`migrations/0001_initial.sql` is the baseline schema for SQLite and Cloudflare D1. The local database is `data/dev.sqlite` (ignored by Git). The local server and both workspaces read and write it.

## Local commands

```sh
python3 scripts/db.py migrate       # create/update data/dev.sqlite
python3 scripts/db.py status        # show applied and pending migrations
python3 scripts/db.py check         # integrity and foreign-key checks
python3 scripts/verify_db.py        # representative workflow/invariant tests
```

New schema changes go in a numbered SQL file under `migrations/`. Never edit a migration already applied to a shared or remote database. The local command checks file hashes and stops if one changed. It writes its own `local_schema_migrations` table; Cloudflare's migration tool has separate tracking. No D1 database exists yet; `DEPLOY.md` has the steps.

## Model

| Area | Tables | Notes |
| --- | --- | --- |
| Identity | `users`, `email_challenges`, `auth_sessions`, `auth_rate_limits`, `admin_members`, `social_accounts` | Salted password hashes for login; email codes for signup/reset. Store hashes of challenge/session tokens, never raw tokens. Admin roles are separate from creator identity. |
| Campaigns | `brands`, `campaigns`, `campaign_platforms`, `campaign_sources`, `campaign_cash_receipts`, `campaign_memberships` | `campaign_sources` and cash receipts are internal. `public_campaigns` exposes an explicit public field list. |
| Clips | `clips`, `clip_reviews`, `view_snapshots` | Creators submit posted HTTPS links; staff review them and enter view snapshots manually. Each snapshot is immutable. |
| Money | `payout_destinations`, `earnings_ledger`, `withdrawal_requests`, `withdrawal_events` | Amounts are integer **paisa**; 100 paisa = NPR 1. `creator_balances` sums the ledger. Payouts are sent externally by staff, then recorded here. |
| Operations | `brand_inquiries`, `admin_audit_events`, `workspace_settings` | Enquiries carry a deletion date, 12 months after they arrive. Audit events are append-only. |
| Support | `support_tickets`, `support_messages`, `notifications` | Messages of kind `internal` are for staff only. |

All timestamps are UTC Unix seconds. IDs are application-generated opaque text (UUID/ULID is suitable). The API must enable foreign keys for local SQLite connections; D1 enables them by default. No videos are stored: `source_assets_url` and `posted_url` point to external assets/posts. Add R2 only if a real upload requirement emerges.

## Creator and staff workflow

1. A creator chooses a password at signup. Store a unique salted PBKDF2-HMAC-SHA256 hash (600,000 iterations, run as six chained calls of 100,000 because of a Cloudflare limit) in a `users` row with `pending_email`; never store or log plaintext. Send a single-use code through Gmail SMTP. On successful verification, set `email_verified_at` and `status='active'`. Creators then log in with email and password, without an OTP. If they forget the password, send a separate reset code; a valid code authorizes a new password and revokes every existing session. Store only hashes of codes and session tokens. `auth_rate_limits` bounds requests per email and IP. Migration `0003_passwordless_accounts.sql` removed a previous unused password field; `0004_password_accounts.sql` restores the field for the owner's corrected requirements. Keep both migrations in order.
2. A creator adds a social account, joins a campaign, and submits a unique posted link. The database checks that the account belongs to the creator and matches a platform allowed by the campaign. The API must still validate the actual host and post format; the SQL HTTPS check alone does not establish ownership or a safe destination.
3. An authorized reviewer appends a `clip_reviews` decision and updates `clips.status` in the same transaction. For approval, set the locked payout rate, cap, and approval time. The API must enforce who may review and should log the action in `admin_audit_events`.
4. Staff append `view_snapshots` after checking the public post. `observed_views` is the raw count; `eligible_views` is the count approved for payment. Corrections are new snapshots. Only an approved clip can receive earnings. One `earning_credit` is allowed per snapshot. The API calculates **new eligible views since the last credited snapshot**, applies the clip's locked rate and cap, and inserts a credit with a stable idempotency key. Human corrections use `earning_adjustment` and a reason. The schema enforces clip caps and campaign budgets, but the API must enforce the formula, staff authorization, and a review trail.
5. The creator saves a payout destination only through an API that encrypts details before the `payout_destinations` insert. The database stores a masked label, ciphertext, and key version. Staff verify the destination before withdrawal. Inserting a request atomically creates a negative `withdrawal_hold` ledger entry; insufficient available balance rejects the request. Staff move it to `processing`, send payment manually, and mark it `paid` with a unique external transaction reference and processing time. A cancellation, rejection, or failure releases the hold automatically. Paid requests keep the hold because that money has left the platform. `withdrawal_events` records state changes.

## Manual check scheduling

Migration `0005_manual_view_schedule.sql` adds campaign content requirements and `view_check_interval_hours` (default 6, integer 1–168). The operations-only `manual_view_check_queue` view includes approved clips in currently active published campaigns and derives `next_check_at` from the latest observation time, or approval time before the first check, plus the interval. Staff perform the check; no automatic platform collection runs. Pause/end the campaign to suspend the queue. The API must authorize staff access to this view; it includes creator IDs and post URLs and is not a public endpoint. The public campaign view exposes the interval and content requirements but excludes internal economics and staff queue fields.

## Financial and access rules

- Ledger entries, view snapshots, and audit events cannot be edited or deleted. Fix mistakes with new entries. Duplicate earning credits for a snapshot and duplicate withdrawal holds/releases are blocked.
- Clip earnings cannot exceed the locked clip cap or campaign budget. A cap or budget cannot be lowered beneath already credited earnings.
- Withdrawal amount, creator, destination, request time, and a paid transaction reference cannot be changed after creation/payment.
- `creator_balances.available_paisa` is the spendable sum of all credits, adjustments, holds, and releases. It is **not** a separate mutable balance column. A negative correction can produce a negative balance; the next withdrawal cannot proceed until the balance is positive enough.
- The public API should read `public_campaigns` and use explicit allowlisted fields for every response. It must never expose `campaign_sources`, payout ciphertext, admin notes, or other creators' records. SQL constraints do not replace authentication and route-level authorization.
- `campaign_cash_receipts` records money received but does not automatically block earnings against unfunded campaigns. Before publishing, operations must decide and implement a funding policy. Set a campaign budget only after checking its funding/source agreement.
- `brand_inquiries` is filled by the form on the brands page. Expired rows, login codes and sessions are removed daily by the Worker schedule, and each time the local server starts.

## Remaining product decisions

The minimum brand budget and platform fee are not set; the site says they are agreed with the brand. The minimum withdrawal (Rs 1,000) and payment time (7 days) are in `site/assets/account-model.mjs`. Wallet and bank payouts are sent by staff and recorded here.
