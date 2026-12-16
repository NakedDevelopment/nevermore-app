# Appwrite backup and restore runbook

Facts below were read on **15 December 2026**. This runbook does not confirm what the Appwrite console shows today. Backup policies live in the console, not in Git. A person with console access still has to report the plan name, whether a database backup policy exists, and the date of the last successful backup.

The export script is read-only. It does not create the Appwrite Daily policy, does not take a manual console backup, and does not restore anything. Those are human steps. Paying for a plan change is a purchase for Jason, not something a bot does.

## What is backed up

Two copies, kept separately:

1. **Appwrite built-in database backup**, if the plan includes it. Appwrite's backup docs say Cloud backups are encrypted, stored remotely, and hot (no downtime). A restore creates a **new** database. It does not overwrite the old one. On Pro, the included policy is Daily and kept 7 days. The pricing page (read 15 December 2026) also lists Daily backups with 7 days retention on Start. The database backups doc says backups are for Pro and Enterprise. Those two pages disagree. See Costs. Nobody can settle that from this repo.
2. **This export** (`scripts/backup-appwrite.mjs`). A weekly JSON copy of every table in `APPWRITE_DATABASE_ID` (every row, paginated), plus the Auth user list. Storage files are included only when the run passes `--with-files`. The copy sits on the local disk of the machine that runs the script.

Function source under `functions/` is already in Git. This export does not try to copy it.

## What is not backed up

- **Auth passwords and hashes.** The user file stores `id`, `email`, `name`, and `createdAt` only.
- **Storage bucket files**, including the 40-day audio, unless the run passes `--with-files`. Appwrite's database-backup docs describe databases. They do not say bucket files are inside a database backup. Treat bucket files as not covered.
- **Function variables and API keys.** Names are already in `appwrite.config.json` under each function's `variables`. Values exist only in the Appwrite console. This script never reads or writes them.
- **Appwrite's own platform disaster-recovery copies.** Appwrite's security docs describe those as Appwrite's copies for platform failure (some databases point-in-time for 7 days, others every 4 hours kept 7 days). They are not a control the customer uses to undo a bad change.

Keep the original 40-day audio files with Louis or in Drive as well. A lost bucket file is recoverable only from a copy we hold. `--with-files` is that copy when someone runs it. The Drive or Louis copy is a separate human choice. No price for Drive is stated here.

## Where each copy lives

| Copy | Where | Who can read it |
| --- | --- | --- |
| Appwrite Daily / manual database backup | Inside the Appwrite Cloud project. The 15 October 2024 backups post (updated 22 May 2026) says backups are stored in a separate region from the primary database and names Frankfurt. The app endpoint host in the team's notes is `nyc.cloud.appwrite.io` (New York). | Someone who can open the Nevermore project in the Appwrite console. |
| Weekly JSON export | Local folder on the machine that runs the script. Default `./backups/` from the repo root. Override with `--out` or `APPWRITE_BACKUP_DIR`. The folder is gitignored. Do not commit it. | Whoever can log in to that machine. The backup API key cannot restore; it can only list and download. |
| Function code | This Git repo. | People with repo access. |
| Function variable values | Appwrite console only. | Console access. Not in Git. |

Do not put the JSON export in an Appwrite bucket. That would bill Appwrite storage and would not be "a place we control" outside Appwrite.

## How long copies are kept

- **Appwrite built-in, Pro (and Start, if the pricing page is the one that applies):** Daily, **7 days**. The price page lists no extra fee for those backups. Enterprise is custom (more policies, longer retention).
- **This export, after `--prune`:** keep the newest copy in each of the **4** newest ISO weeks present in the folder, and the newest copy in each of the **6** newest calendar months present. A copy that is the newest in its week or the newest in its month stays. Extra copies in the same week, and weeks or months beyond those slots, are deleted. With a steady weekly run that is about four recent weeklies plus the older monthly keepers (a copy can count as both the week and the month).
- Prune deletes only direct child folders whose names look like `backup-YYYYMMDDTHHMMSSZ` and whose `manifest.json` has `"format": "nevermore-appwrite-backup"`. Other files and folders in the target directory are left alone. It never deletes outside that directory.

Take an extra **manual** Appwrite database backup in the console immediately before any schema or data change. The docs list manual backup as Databases → the database → Backups → Manual Backup. No separate price is listed.

## Who can restore

- **Built-in database restore:** a person with Appwrite console access on this organization (Jason, or whoever owns the org). Bots do not restore and do not contact Appwrite.
- **This script:** nobody restores with it. The key it uses is read-only. It has no write path. Importing JSON into a database is a separate human action, into a **new** database, and is not implemented here.
- **Plan changes and any new paid storage:** Jason decides. Bots do not buy them.

## API key

Set these in the shell or in a file **outside** the repo. Do not commit them. Do not print the key. The script reads the names below and exits with those names if any value is missing. It does not load the committed `.env`.

- `APPWRITE_ENDPOINT` — API root including `/v1`, same shape as `env.example` (`https://cloud.appwrite.io/v1`). Use the host the project already uses.
- `APPWRITE_PROJECT_ID` — project id. The committed value is already in `appwrite.config.json`.
- `APPWRITE_DATABASE_ID` — database to export. For a drill, point this at the **new** database, not live, only in that shell.
- `APPWRITE_BACKUP_API_KEY` — dedicated key, not a user password.

Read-only scopes to grant that key:

- `tables.read` — list tables
- `rows.read` — list rows
- `users.read` — list Auth users

Only if the run uses `--with-files`:

- `buckets.read`
- `files.read`

Do not grant `rows.write`, `tables.write`, `users.write`, or `files.write`. The HTTP helper throws if a call is not GET, including when a body is present, and it does that before `fetch`.

Optional, only for the row-count drill when a table id is not the literal name `user_profiles`, `invitations`, or `support`:

- `APPWRITE_USER_PROFILES_COLLECTION_ID`
- `APPWRITE_INVITATIONS_COLLECTION_ID`
- `APPWRITE_SUPPORT_COLLECTION_ID`

Compare matches a manifest table on id or name first, then on those variables if they are set. They are not required for the export.

## Run the export

From the repo root, with the four variables exported in the shell:

```bash
node scripts/backup-appwrite.mjs --out ./backups
```

Same command through npm:

```bash
npm run backup:appwrite -- --out ./backups
```

Download bucket files as well (larger; local disk only):

```bash
node scripts/backup-appwrite.mjs --out ./backups --with-files
```

Each run creates `backups/backup-YYYYMMDDTHHMMSSZ/` containing:

- `manifest.json` — row count per table, Auth user count, whether storage was included, host, project id, database id. No API key.
- `tables/<tableId>.json` — every row returned for that table.
- `auth-users.json` — id, email, name, createdAt.
- `storage/<bucketId>/<fileId>` — only with `--with-files`.

Check the files against the manifest with no network:

```bash
node scripts/backup-appwrite.mjs verify-manifest --manifest ./backups/backup-YYYYMMDDTHHMMSSZ/manifest.json
```

Prune that folder in place:

```bash
node scripts/backup-appwrite.mjs prune --out ./backups
```

Or prune at the end of an export:

```bash
node scripts/backup-appwrite.mjs --out ./backups --prune
```

The script talks to Appwrite with GET list calls only. It pages with `limit` and `cursorAfter` (100 rows per page on a normal run) until every row is written.

## Weekly schedule (human, not CI)

Do not add a GitHub Action for this. The key would have to live in GitHub secrets, and the copy would not land on a disk this team controls unless the workflow uploaded it somewhere new.

On a team machine, a weekly cron is enough. Put the four variables in a file outside the repo, mode `600`, then:

```cron
0 2 * * 0 . /root/nevermore-backup.env && cd /path/to/nevermore-app && node scripts/backup-appwrite.mjs --prune --out ./backups
```

`nevermore-backup.env` should export the four names and nothing else. It must not be committed.

On Replit, a person creates a weekly scheduled run of that same command, with the four names set in Replit's environment or secrets, not in Git. That scheduled run is also a human setup. It is not in this repo.

## Restore

Restore always goes into a **new** database. Never restore over the live database. Never drop, rename, or retype live tables as part of a restore.

### A. Restore an Appwrite built-in backup

1. Sign in to the Appwrite console as someone who can manage this project.
2. Open the Nevermore database → Backups.
3. Pick the backup to restore (the Daily copy, or the manual backup taken before the change).
4. Restore. Enter a **new** database name. You may enter a new database id. Leave the live database id as it is.
5. Wait until the new database finishes and its tables are listed. Write down the start time and the finish time. That duration is the restore time for the drill.
6. Do not point the shipped app at the new id yet. Compare first (below).

### B. How data gets back to the live app

Installed builds carry `APPWRITE_DATABASE_ID` from the build environment. Two ways to put restored data in front of users:

1. **Copy rows back into the live database (recommended).** The live database id stays the one already in shipped builds, so existing installs keep working and no store release is required. Copy table by table into the live database after a fresh manual backup of whatever is still there. Do this as an additive write a human runs in the console or with a reviewed one-off. Do not drop the live tables. Where a row id already exists, decide per row whether the restored row replaces it; do that on a new database rehearsal first.
2. **Switch the app to the restored database id.** Set `APPWRITE_DATABASE_ID` to the new id and ship a **new app build**. Installs that have not updated keep using the old database. Use this when the live database is not safe to write to. It is a release, so Jason has to want that release.

Use option 1 unless the live database itself is unusable. Option 2 needs a new build, so it is the slower way to get users onto restored data.

The JSON export is the off-Appwrite copy. This script will not POST it back. A human can use it to see row counts and, if Appwrite's own backup is missing, to recreate rows in a **new** database by hand or with a reviewed importer later. That importer is not part of this ticket.

## Restore drill (plan only — do not run it from CI or from a bot)

Do this once before the next schema change, then quarterly. The steps below are the plan. Running them needs console access and a real key, which this change does not have.

1. Run the export the same day: `node scripts/backup-appwrite.mjs --out ./backups`.
2. In the console, restore one Appwrite database backup into a **new** database (section A). Record the wall-clock time from step 5.
3. In a shell, set `APPWRITE_DATABASE_ID` to that **new** database id. Do not edit the committed `.env`. Keep `APPWRITE_BACKUP_API_KEY` as the read-only key.
4. Compare `user_profiles`, `invitations`, and `support` to the manifest:

```bash
node scripts/backup-appwrite.mjs compare --manifest ./backups/backup-YYYYMMDDTHHMMSSZ/manifest.json
```

The command GETs each table with `limit` 1 and reads Appwrite's `total`. It prints `expected`, `actual`, `match`, and `elapsedMs`. Exit code 2 means a count did not match. It does not write to Appwrite.

5. Write down the three match lines, `elapsedMs`, and the restore wall-clock time from the console.
6. Leave the new database in place until a human decides. Do not delete it with this script. This script cannot delete a database.

Before the network compare, the local check is:

```bash
node scripts/backup-appwrite.mjs verify-manifest --manifest ./backups/backup-YYYYMMDDTHHMMSSZ/manifest.json
```

That only counts JSON rows on disk against the manifest. It does not prove the console restore.

## Costs

Read **15 December 2026** from Appwrite's pricing page (`https://appwrite.io/pricing`), the database backups docs (`https://appwrite.io/docs/products/databases/backups`), the security backups docs (`https://appwrite.io/docs/advanced/security/backups`), and the 15 October 2024 backups post (updated 22 May 2026). The PostgreSQL backups page is a different product. Nevermore uses TablesDB. Those PostgreSQL numbers are not used here.

| Item | Number |
| --- | --- |
| Free | $0. No database backups. |
| Start | From $10 per month. Pricing page: Daily backups, 7 days. Backups doc: not included (Pro and Enterprise only). Unresolved until someone looks at the console or asks Appwrite. |
| Pro | From $25 per month. Daily backups, kept 7 days. Included in the plan. No separate backup fee is listed. |
| Enterprise | Custom price. Custom backup policies (more than one, and retention that is not fixed at 7 days). |
| Storage above the plan | $2.8 per 100GB. Start includes 40GB. Pro includes 150GB. |
| This weekly export | $0 of Appwrite spend. It uses the local disk of the machine that already runs it (a team machine or the Replit shell). No new bucket, no new paid dependency, no plan upgrade required to run the script. |

If the project is on Free and someone wants Appwrite's own Daily backups, that is a plan purchase for Jason: Start from $10 per month if the console actually enables backups there, otherwise Pro from $25 per month. This ticket does not make that purchase.

Storing the weekly copies **in Appwrite** would add storage at $2.8 per 100GB once the plan's included gigabytes are used up. Do not do that. Local disk avoids that charge.

A longer Appwrite retention than 7 days, or more than one built-in policy, is Enterprise and custom priced. That is also a purchase for Jason.

## What this script will not change

The live database is not dropped, renamed, or rewritten. The script's HTTP helper allows GET only. A restore, when a human does it later, goes into a new database and never over the live one.
