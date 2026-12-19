# Agent handoff: Salt Clips

Read `README.md` first. The original design source is the large HTML file in the repository root. It contains two visual versions; **pink is the approved version**. Keep the exact product name **Salt Clips** unless the owner changes it.

## Current implementation

- Dependency-free static pages in `site/`, styled by `site.css` and, for the workspaces, `dashboard.css` and `account-pages.css`.
- `site/assets/site.js` runs the public pages, login and brand form. `dashboard.js` and `account-pages.js` run both workspaces against the live API.
- `dashboard-model.mjs` and `account-model.mjs` hold rules shared by the browser and the Worker. Change limits and roles there.
- One Worker: `worker/index.mjs` → `api.mjs` → `auth.mjs` (accounts) and `workspace.mjs` (everything else). `email.mjs` sends codes through Gmail; `password.mjs` hashes passwords.
- `scripts/local_dev.mjs` serves the same API on `127.0.0.1:8768` with `data/dev.sqlite` through `local_d1.mjs`.
- Deployed with `wrangler.jsonc` to https://macsalt.printwithaura.com (custom domain) and https://mac-salt-campaign.aura3dtech.workers.dev. Every page sends noindex (`site/_headers` and a robots meta tag) until the owner launches publicly; remove both then. `DEPLOY.md` has the steps.

## Owner decisions

- Renamed from Mac Salt Campaign to Salt Clips on 19 December 2026. The Gmail inbox (macsaltcampaign@gmail.com), Instagram handle, Worker and D1 names, cookie and env var names keep the old spelling on purpose.
- A creator's social profile is verified only when staff find its `SALT-` code in the profile bio (migration 0009). Clips can be submitted only from verified profiles.
- Campaign types: Clipping, Original UGC, Sound, Logo and Theme page. The type is stored in `campaigns.kind` (migration 0008); `campaign_type` is legacy.

- Creators log in with a password. Email codes are only for signup and password reset.
- Staff review clips, enter views and send payouts by hand.
- Creators are paid in NPR: Rs 1,000 minimum, normally within 7 days. Dollar brand deals stay outside the app.
- Brand enquiries are kept for 12 months.
- The owner approved the launch on 18 December 2026. Deploy changes only when asked.
- The Gmail app password shared in chat was approved for local use only. Revoke and replace it before production.
- Low cost, near the Workers Paid $5 base. Do not claim a hard $5 total.

## Rules for continuation

- Preserve the pink design tokens and logo. Do not switch to the colorful Bright version.
- Keep sample campaigns and figures on the public pages labeled as samples. The landing page replaces sample campaigns when a real one is live.
- Creator screens must use neutral performance language. Manual tracking, staff operations, check intervals/due times, raw observed counts and internal snapshot notes belong only in admin screens. Do not claim automatic or real-time tracking. Creator-facing history shows eligible views, earnings and last-updated timestamps; rejection feedback stays visible.
- Password login is implemented in the Worker with salted PBKDF2 hashes; never log or store plaintext passwords. Bank and wallet details are stored unencrypted by owner decision (migration 0007); still return them only to the payout role and never log them. Any new personal data needs matching privacy copy in `site/info.html`.
- Prefer one Worker for static assets plus API routes. D1 is the likely relational store; R2 Standard only if actual file storage is later approved; creator videos are posted externally and submitted by link. Recheck current Cloudflare documentation and costs before adding bindings or deploying.
- Keep dependencies small. The existing static pages require none.
- Do not edit an applied migration; add a numbered SQL file. `0003` dropped the earlier password field and `0004` restores it for the corrected requirement. Run `python3 scripts/db.py migrate`, `python3 scripts/db.py check`, `python3 scripts/verify_db.py`, and `node --test tests/*.test.mjs`. Keep money in integer paisa and timestamps as UTC Unix seconds.
- Before editing, inspect the current files and any new user answers. After editing, use the local server and check desktop and phone layouts, links and affected interactions.

## Practical next step

The owner tries the beta locally and reviews `site/info.html`. Then follow `DEPLOY.md` with their approval. README lists what the beta leaves out.
