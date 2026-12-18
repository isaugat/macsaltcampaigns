# Verification email sender

The selected address is **macsaltcampaign@gmail.com**. `worker/email.mjs` sends six-digit signup verification and password-reset codes from that address using Gmail SMTP over TLS on port 465. `worker/auth.mjs` implements password login, code verification, reset, sessions, and request limits; `worker/password.mjs` stores salted, slow password hashes. `worker/index.mjs` routes API and static requests through one Worker. Without a Gmail password, the local server prints codes in the terminal instead of emailing them. No Worker is deployed yet.

Linking Gmail to Codex does not give the deployed website an SMTP password. Gmail requires a separate [Google app password](https://support.google.com/accounts/answer/185833) for SMTP, available only when 2-Step Verification is enabled and the account is eligible. The ordinary Gmail password must never be used. **A prior app password was shared in chat; the owner authorized its temporary use in the local preview. Revoke and replace it before deployment.** No copy is written to this project.

## Local account preview

Run `python3 scripts/db.py migrate`, then `node scripts/local_dev.mjs`. Open `http://127.0.0.1:8768/__local_setup` and enter the Gmail app password. The setup form holds it in memory for that server process only. It is not stored in a file or logged. Use `/signup.html` to create and verify accounts with actual emailed codes. `macsaltcampaign+admin@gmail.com` becomes a local `owner` after verification; `macsaltcampaign+user@gmail.com` remains a creator. Both aliases arrive in the same Gmail inbox. The local session key is kept in the ignored `data/dev.sqlite.secrets.json`, so logins survive a restart. The local database is ignored by Git and does not migrate to Cloudflare automatically.

## Private setup

1. Before production, in the Google Account for `macsaltcampaign@gmail.com`, revoke the previously shared app password and create a replacement named for this website. Do **not** paste the replacement into chat, source code, or documentation.
2. To check Gmail SMTP from this computer independently of the signup UI, run `python3 scripts/test_smtp.py`. It prompts for the app password without showing or saving it and sends one setup message to the same inbox. This is optional; it does not activate the site.
3. Store the replacement as the Worker secret `SMTP_APP_PASSWORD`. To send from a different Gmail account for a while, also set the secret `SMTP_SENDER` to that address, and use an app password from that account. Delete `SMTP_SENDER` to switch back. `DEPLOY.md` covers this and the other secrets.

4. Apply all migrations to the D1 database before turning on the API. The API generates codes with a secure random source, stores **only a hash** in `email_challenges`, expires them after 10 minutes, limits requests and attempts, and consumes each code once. Signup verification creates a session. Ordinary login checks the password and creates a session without sending email. A successful reset does not log the user in and invalidates old sessions. Review production limits and email deliverability before launch.

Run `node --test tests/email.test.mjs tests/auth.test.mjs tests/password.test.mjs` to check the sender and account flow without contacting Gmail. These tests use a fake SMTP server and never need a credential. A real Gmail delivery check requires an app password through the local preview or private self-test; production must use the replacement stored as a Worker secret.

Creators also get a welcome email after verifying, and emails for clip decisions (`clipDecisionEmail`, off with the "Clip status" setting) and payouts (`payoutMethodEmail`, `withdrawalEmail`, off with "Earnings and payouts"). "Processing" stays in-app only. Every email has a plain-text part and a branded HTML part (`brandedHtml`). A failed delivery is logged and never blocks the review.

Creator login uses **email and password**. Codes are sent only for signup verification and forgotten-password reset. Invoices are a later transactional-email use case; invoice generation and sending have not been built. The baseline schema still permits a `sign_in` challenge purpose from the earlier prototype, but this API does not create or accept sign-in codes.

Personal Gmail has [daily sending limits](https://support.google.com/mail/answer/22839). If OTP volume grows, use a transactional mail provider or a domain-based sending service. [Cloudflare Email Sending requires a domain onboarded to Cloudflare](https://developers.cloudflare.com/email-service/get-started/send-emails/), so it cannot directly send from an `@gmail.com` address. Gmail SMTP is a practical first step for this chosen address.
