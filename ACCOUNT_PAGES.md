# Account, support, payout and team pages

These pages sit inside both workspaces and use the same API as `DASHBOARDS.md`.

| Creator | Staff | Purpose |
| --- | --- | --- |
| `#profile` | `#profile` | Name, bio and avatar colour |
| `#settings` | `#settings` | Notification choices; campaign defaults for staff |
| `#notifications` | `#notifications` | In-app notifications |
| `#support` | `#support` | Help and requests; support inbox for staff |
| `#socials` | | Public profiles to post from |
| `#payouts` | `#payouts` | Methods and withdrawals; checking and paying for staff |
| | `#creators` | Creator directory |
| | `#inquiries` | Brand call requests |
| | `#team` | Team roles |

## Roles

| Role | Can do |
| --- | --- |
| Owner | Everything, including team access |
| Operations | Campaigns, reviews, support and brand enquiries |
| Reviewer | Clip reviews and view checks |
| Finance | Payout methods and withdrawals |

The first owner is the verified account matching `OWNER_EMAIL`. Other people sign up as creators first, then an owner adds them by email.

## Payout details

Wallet and bank details are stored as plain text, by the owner's choice. Creators and lists show only the last digits. Opening the full details needs the payouts permission and is recorded in the activity log.

## Support

Staff replies are visible to the creator. Internal notes are not, and the creator API never returns them.

## Files

`site/assets/account-pages.js` and `account-pages.css` hold the pages. `site/assets/account-model.mjs` holds limits, roles, labels and validation shared with the Worker. `tests/account-model.test.mjs` and `tests/workspace.test.mjs` check them.
