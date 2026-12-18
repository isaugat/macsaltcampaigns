# Mac Salt Campaign

Beta of a creator clipping platform for Nepal. Staff publish brand campaigns, creators submit links to clips they have posted, staff review the clips and enter verified views, and creators withdraw their earnings in rupees.

Live at **https://macsalt.printwithaura.com** (one Cloudflare Worker with D1). It also runs fully on a local computer. See [`DEPLOY.md`](./DEPLOY.md).

## Run it locally

You need Node 22.13+ and Python 3. There is nothing to install or build.

```sh
python3 scripts/db.py migrate
node scripts/local_dev.mjs
```

Open `http://127.0.0.1:8768/`. Sign up as `macsaltcampaign+admin@gmail.com` first: that account becomes the owner. Use any other address for a creator. Until Gmail is set up, the six-digit email codes are printed in the terminal. To send real emails, see [`EMAIL.md`](./EMAIL.md).

Local data is in `data/dev.sqlite`, and its keys are in `data/dev.sqlite.secrets.json`. Git ignores both. Keep them together: payout details cannot be read without their key. To try things on a separate database:

```sh
python3 scripts/db.py --db data/test.sqlite migrate
MAC_SALT_LOCAL_DB=data/test.sqlite MAC_SALT_LOCAL_PORT=8769 node scripts/local_dev.mjs
```

## Pages

| Page | Purpose |
| --- | --- |
| `/index.html` | Creator landing page. Shows live campaigns, or labelled samples when none are live |
| `/brands.html` | Brand landing page and call request form |
| `/signup.html` | Signup, login and password reset |
| `/dashboard.html` | Creator workspace |
| `/admin.html` | Staff workspace |
| `/info.html` | Contact, terms and privacy (beta draft) |

[`DASHBOARDS.md`](./DASHBOARDS.md) covers campaigns, clips, views and payouts. [`ACCOUNT_PAGES.md`](./ACCOUNT_PAGES.md) covers profiles, support, enquiries and team access. [`DATABASE.md`](./DATABASE.md) covers the data model.

## Decisions

- **Name:** Mac Salt Campaign. **Design:** the pink version of the root HTML reference, not the colourful "Bright" one. Ink `#15131A`, Pink Salt `#FF5C7A`, Rock Rose `#B8304F`, Blush `#FFC2CC`, Salt `#F7F5F0`. Bricolage Grotesque for headings, Inter for text. The layout takes cues from inmark.ai: large uppercase headings, a floating menu, a ribbon and rounded colour panels.
- **Money:** creators are paid in NPR. Dollar deals with brands are handled outside the app.
- **Withdrawals:** Rs 1,000 minimum, normally paid within 7 days. Staff send the money themselves and record the reference.
- **Brand enquiries:** saved for the team and deleted after 12 months.
- **Views:** staff check and enter them. Nothing is collected automatically.
- **Hosting:** one Cloudflare Worker with D1. Workers Paid starts at $5 a month, which is not a cap on the bill.

## Check it

```sh
node --test tests/*.test.mjs
python3 scripts/verify_db.py
python3 scripts/db.py check
```

## Not in the beta

- Automatic view counts, proof of social account ownership beyond the staff check, and automatic payouts.
- Most email alerts. Signup and reset codes, welcome, clip approved or rejected, payout method checked, and withdrawal requested, paid or not paid are emailed as branded HTML with a plain-text copy; everything else appears in the app. The other designs are in the Claude Design canvas "Mac Salt Campaign email screens".
- Changing a password or email while logged in (use "Forgot password?"), closing an account from the app, and suspending a creator.
- Minimum brand budget and platform fee. The site says these are agreed with the brand first.
- Invoices.
