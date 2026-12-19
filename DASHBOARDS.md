# Creator and staff workspaces

Both workspaces use the live API in `worker/workspace.mjs`. Accounts, roles and data come from the database.

## The flow

1. Staff create a campaign with a brief, platforms, dates, rate, clip maximum, budget and view check interval.
2. A creator adds a social profile and gets a `SALT-` code to put in its bio. Staff open the profile, find the code and verify it (Review & view checks › Profiles to verify). Clips can only be submitted from verified profiles. A declined profile can ask for a new check, which gives a new code.
3. The creator joins the campaign, posts a clip and submits its link. Staff approve it or ask for changes with a reason. Approval locks the rate and clip maximum.
4. Staff open the post and enter the full cumulative count. The creator is credited for new eligible views, within the clip maximum and campaign budget.
5. The creator adds a payout method, staff verify it, and the creator requests a withdrawal of Rs 1,000 or more. The amount is held at once.
6. Staff start processing it, send the money from their own account, then record the reference. Declining or failing returns the money.

## API

| Route | Use |
| --- | --- |
| `GET /api/workspace/creator`, `/admin` | Everything that workspace needs, limited to the user and role |
| `POST` to the same routes | `{ "action": "...", ... }`; returns `{ result, state }` |
| `GET /api/campaigns` | Public details of live campaigns |
| `POST /api/inquiries` | Brand call request, 5 an hour per address |
| `/api/auth/*` | Signup, login, reset and session, in `worker/auth.mjs` |

Writes from another site are refused. Staff actions check the role on the server, and important ones go in the activity log. The browser hides what a role cannot use, but the server makes the decision.

## Rules to keep

- Creator screens use neutral language. Manual tracking, check intervals, due times, observed counts and internal notes are for staff only, and the creator API never returns them. Reasons for rejection stay visible.
- Never claim real-time or automatic tracking.
- Intervals are 1 to 168 hours, default 6. The next check is due that long after the last one. Paused, ended, archived and future campaigns have no checks due.
- View checks are never edited. To correct a count, save a lower one with a note; the earnings are adjusted down.
- Staff cannot review their own clips or handle their own payouts.
- One video can be submitted once. Links are reduced to one standard form first, so variants of the same link count as the same clip.

## Files

- `site/dashboard.html`, `site/admin.html`: page shells. `data-needs="<permission>"` hides a menu item from roles without it.
- `site/assets/dashboard.js`, `dashboard.css`: campaigns, clips, reviews, earnings and activity.
- `site/assets/dashboard-model.mjs`: link checks, schedule and credit maths, shared by the browser and the Worker.
- `tests/workspace.test.mjs`: the full flow, privacy, roles and limits.
