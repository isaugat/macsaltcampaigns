# Putting the beta online

Nothing is deployed yet. These steps create Cloudflare resources in the owner's account, so run them only when the owner has approved the launch.

## Before you start

- A Cloudflare account on the **Workers Paid** plan. Password hashing needs more CPU time than the free plan allows. The plan starts at $5 a month; extra usage, a domain and email can cost more.
- The app password once shared in chat is revoked, and a new one is ready. See `EMAIL.md`.
- The terms and privacy notice in `site/info.html` have been reviewed, and their "Beta draft" line updated.
- Permission to show the eSewa and Khalti marks has been checked. See `ASSETS.md`.

## First deployment

Run each command from this folder.

```sh
npx wrangler login
npx wrangler d1 create mac-salt-campaign
```

Copy the printed `database_id` into `wrangler.jsonc`. Then create the tables and store the three secrets. Wrangler asks for each value, so none of them ends up in a file.

```sh
npx wrangler d1 migrations apply mac-salt-campaign --remote
npx wrangler secret put SMTP_APP_PASSWORD
npx wrangler secret put AUTH_SECRET
npx wrangler secret put PAYOUT_KEY
npx wrangler deploy
```

| Secret | Value |
| --- | --- |
| `SMTP_APP_PASSWORD` | The new Gmail app password |
| `AUTH_SECRET` | Output of `openssl rand -hex 48` |
| `PAYOUT_KEY` | Output of `openssl rand -base64 32` |
| `SMTP_SENDER` | Optional. A Gmail address to send codes from instead of `macsaltcampaign@gmail.com`. The app password must belong to this account. |

Keep a copy of `PAYOUT_KEY` in a password manager. If it is lost, saved wallet and bank details cannot be read and creators must add them again.

## Straight after deploying

1. Sign up at `/signup.html` as `macsaltcampaign+admin@gmail.com`. The first verified account with the `OWNER_EMAIL` address in `wrangler.jsonc` becomes the owner.
2. Check that the code arrives. This is the first real test of Gmail delivery from Cloudflare.
3. Run one small campaign from brief to payout with a second account.
4. Add the team under **Team & access**. They must sign up first.

## Later changes

```sh
npx wrangler d1 migrations apply mac-salt-campaign --remote
npx wrangler deploy
```

Export the database before a migration with `npx wrangler d1 export mac-salt-campaign --remote --output backup.sql`. The file holds personal data: keep it out of this folder and delete it when you no longer need it.
