# Running Vinnora

How to release, back up, restore and watch the live service. Settings are listed in `.env.example`.

## Release

Only tagged commits on `main` go live.

1. Merge the pull request. The `check` job must be green.
2. Tag it: `git tag v2027.01.15 && git push origin v2027.01.15`
3. On the server: `git fetch --tags && git checkout v2027.01.15 && npm ci && npm run build`, then restart the app. Building from an archive or in Docker, where there is no git folder, set `GIT_COMMIT` to the full commit id.
4. From your computer: `node ops/live-commit.mjs https://crm.vinnora.com`. It fails when the live server runs code that isn't on `main`, or was built with changes nobody committed.

Take a backup before a release that changes the database (new files in `drizzle/`). Going back to an older version doesn't undo those changes.

`SIGNUP_INVITE_CODES` keeps sign-up by invitation only. Without it, anyone can create a workspace.

## GitHub settings (once)

Settings → Rules → Rulesets → new branch ruleset for `main`: require a pull request, require the status check `check`, block force pushes.

## Backups

`ops/backup.sh` dumps the whole database (attachments are in it), encrypts it, reads the copy back in full, and copies it off the server. It keeps 30 daily and 12 monthly copies.

Needs on the server: `gpg`, `rclone`, and the Postgres client tools of the same version as the database, or newer.

1. Make a storage bucket in an India region with another provider or account than the server's. Turn on versioning or object lock, so someone who breaks into the server can't wipe the copies.
2. `rclone config`: add it, for example as `offsite`.
3. `openssl rand -hex 32 > /etc/vinnora/backup-passphrase && chmod 600 /etc/vinnora/backup-passphrase`
4. Keep the passphrase, `AUTH_SECRET` and `FIELD_ENCRYPTION_KEY` in a password manager, away from the server and from the backups. Without the passphrase no backup opens. Without `FIELD_ENCRYPTION_KEY` bank, ID and password fields can't be read.
5. Put the settings in `/etc/vinnora/backup.env` (mode 600): `DATABASE_URL`, `BACKUP_PASSPHRASE_FILE`, `BACKUP_REMOTE=offsite:your-bucket`. Then run it every night, and whenever you like by hand:

```
30 1 * * * root bash -c 'set -a; . /etc/vinnora/backup.env; exec /srv/vinnora/ops/backup.sh' >> /var/log/vinnora-backup.log 2>&1
```

A failed backup, or none for 26 hours, shows in Settings → Service Status and sends an alert.

### Back to any minute

The daily copy loses up to a day of work. To lose minutes instead, also archive the write-ahead log: on your own Postgres server with pgBackRest (`archive_mode=on`, `archive_command='pgbackrest --stanza=vinnora archive-push %p'`, a repository in the same bucket with `repo1-cipher-type=aes-256-cbc`), or by turning on point-in-time recovery if the database is a managed one. This part isn't set up by anything here. Test it on a spare server before relying on it.

If the provider's backups are the only ones, set `BACKUP_CHECK=off`, and check theirs yourself.

## Restore

Do this on a spare server once before going live, then every quarter. Someone who didn't write this should do it. Note the time it takes.

1. Create an empty database: `createdb vinnora_restored`
2. Fetch a copy: `rclone copy offsite:your-bucket/daily/vinnora-….dump.gpg .`
3. `RESTORE_URL=postgres://…/vinnora_restored BACKUP_PASSPHRASE_FILE=… ops/restore.sh vinnora-….dump.gpg`. It refuses a database that already has tables, and prints how many workspaces, users and records came back and the newest change.
4. Start the app against it with the **same** `AUTH_SECRET` and `FIELD_ENCRYPTION_KEY`, and no email, payment or WhatsApp keys, so nothing goes out to customers.
5. Sign in. Open an invoice, a file attached to a record, and an employee's bank details.
6. In a real loss: point `DATABASE_URL` at the restored database, add the other keys, restart. Then open Settings → Subscribers → Check with Razorpay now, to pick up payments made since the backup.

| Date | Who | Backup from | Time taken | Problems |
| --- | --- | --- | --- | --- |
| | | | | |

CI restores a small backup on every change (`ops/prove-restore.sh`) and compares every row. That tests the scripts, not your copies.

## Watching it

- **Alerts.** Set `ALERT_WEBHOOK_URL` and `ALERT_EMAIL`, then press *Send a test alert* in Settings → Service Status. The server alerts when something fails for the first time (then at most every 6 hours for the same problem), and when a check fails two minutes running: database, database updates, disk above 80%, scheduled jobs, backup, email.
- **Site down.** The server can't say that it is down. Point an outside monitor (UptimeRobot, Better Stack…) at `https://crm.vinnora.com/api/health?all=1` every minute or so, alerting when the answer isn't 200. `/api/health` without `?all=1` says only whether people can work.
- **Scheduled jobs.** The server does a round every 5 minutes by itself; there is nothing to set up. After 15 minutes without one, the check fails. An outside scheduler that calls `https://crm.vinnora.com/api/cron/marketing` with `Authorization: Bearer $CRON_SECRET` may stay: work is not done twice. On a host that stops the server when nobody visits, it is required.
- **Daily jobs.** Finance, renewals, stock, people and fleet run once a day for every workspace, on its own calendar: from 6:00, and finance, which sends payment reminders, between 8:00 and 21:00. Each run is a row in `job_runs`. One that fails is tried again after 15, 30, 60 and 120 minutes; one cut off by a restart is taken up again after 5 minutes. After five tries the *Daily jobs* check fails and sends an alert, and the job starts again the next day. Sandboxes, suspended workspaces and workspaces with an unpaid plan are left out. To see the last runs: `select * from job_runs where status <> 'done' order by day desc;`
- **In development** (`npm run dev`) nothing runs by itself; call the address above.
- **Logs.** Each failure is one line of JSON, without personal data. Keep the server's and the web server's logs for 180 days, in India (CERT-In). With journald: `MaxRetentionSec=180day` and a `SystemMaxUse` large enough for it. With logrotate: `daily`, `rotate 180`.

## Email

1. Resend: verify the domain, create an API key with sending access only. Set `RESEND_API_KEY` and `EMAIL_FROM`.
2. Resend → Webhooks → `https://crm.vinnora.com/api/m/resend`, events `email.delivered`, `email.bounced`, `email.complained`, `email.opened`. Set its secret as `RESEND_WEBHOOK_SECRET`.
3. Settings → Service Status → *Email me a test*. Send to Gmail, Outlook and Zoho addresses and look at the original message: SPF, DKIM and DMARC must say PASS. The domain's DMARC policy is `reject`, so mail that fails is thrown away, not put in spam.

An address that bounces for good, or marks our mail as spam, gets no more email. It is listed under Service Status, where it can be allowed again.

## Limits and message costs

Counted in the database for each workspace (`src/lib/ops/usage.ts`, `USAGE_LIMITS`):

| | Free and trial | Paid |
|---|---|---|
| Emails from our address, a day | 100 | 1,000 |
| Emails from our address, a month | 1,000 | 15,000 |
| Campaign emails among them, a day | 50 | 500 |
| AI readings and answers, a month | 25 | 300 |

- A campaign over the limit goes on the next day. A workspace with its own mail server (Settings → Marketing) has no email limit. Vinnora's own workspace has the paid limits.
- Email of a workspace pauses by itself when, over 7 days, 10 or more emails and over 8% bounced, or 3 or more and over 0.3% were marked as spam. This needs the Resend webhook above. The subscriber's page in Settings → Subscribers shows it, with a button to allow email again.
- Suspended and unpaid workspaces send nothing. A sandbox emails its own team only, and sends no SMS or WhatsApp.
- WhatsApp goes from each workspace's own number (the WhatsApp page of Marketing); there is no number of ours.
- Set a monthly spending limit in the AI provider's console too: these limits are per workspace, not for all together.
- Forms anyone can open (bookings, enquiries, applications, tickets, surveys, sign-up) allow so many tries per connection, address and workspace (`src/lib/ops/rate-limit.ts`).

## Sign-in

- Administrators, and everyone in Vinnora's own workspace, are asked to set up an authenticator app each time they sign in, and may skip it. Skipping is noted in the audit trail. Once it is set up, its code is always needed and they can't turn it off. Vinnora's own users reach every subscriber, so they should not skip it. Others can turn it on under Profile → Sign-in & Security.
- The release that brings this (`0027_sign_in_security.sql`) signs everyone out once.
- After 10 wrong passwords for an account (5 wrong codes, 100 tries from one address) each further try waits, from a minute up to an hour. The counts are in `sign_in_limits`. The address comes from `X-Forwarded-For`, so the proxy must set that header itself and not pass on what the visitor sent (Caddy does this by default).
- Someone who signs up must open the link in an email before they can sign in, and a new email is used only once the link sent to it is opened. **Email must work on the server (see above), or nobody new can sign in.** Until then the login page says the email could not be sent, and Service Status shows the error.
- "Forgot password?" emails a 6-digit code (10 minutes, in the same browser) and a link (one hour). Either one works, once. This needs email too.
- **Sign in with Google** is off, and its buttons are hidden, until it is set up:
  1. console.cloud.google.com → create a project → Google Auth Platform (OAuth consent screen): app name Vinnora, your support email, audience **External**, authorised domain `vinnora.com`, links to the privacy and terms pages. Scopes: `openid`, `email`, `profile` only.
  2. Clients → Create client → **Web application**. Authorised redirect URI, exactly: `https://crm.vinnora.com/api/auth/google/callback`.
  3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the server and restart it. Setting only one stops the server from starting.
  4. Audience → **Publish app**. Until then only the test users you list there can sign in.
  5. Check: the login and sign-up pages show the Google button, and Settings → Service Status says it is on.
- A Google account is connected to a user by Google's own id. People who signed in with Google before this carry on; anyone else signs in with their password once to connect it.
- Pages send security headers (`src/lib/security-headers.ts`). After going live, check crm.vinnora.com on securityheaders.com; it should say A. What pages may load (`Content-Security-Policy-Report-Only`) is only reported in the browser's console for now.
- Changing or resetting a password, changing an email and deactivating a user sign that user out everywhere else.
- Lost phone and recovery codes: another administrator resets it under Settings → Users. If the company has none, Vinnora does it under Settings → Subscribers, after checking who is asking.
- Keep two administrators in Vinnora's own workspace. If its only one is locked out, someone with the database can run:

```
delete from user_two_step where user_id = (select id from users where email = 'name@example.com');
```

- `AUTH_SECRET` and `FIELD_ENCRYPTION_KEY` also protect recovery codes and authenticator apps. Changing either locks out everyone who uses them.

## Tests

`npm test` runs on an in-memory database. To run on Postgres, as CI does, and for the browser test (after `npm run build`):

```
TEST_DATABASE_URL=postgres://postgres:…@localhost:5432/postgres npm test
TEST_DATABASE_URL=… npm run test:browser
```

They create and drop their own databases (`test_…`, `browser_test`). Never point them at a server with real data.
