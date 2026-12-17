# Appwrite backup and restore runbook

Facts below were read on **15 December 2026** (Appwrite plan and database backups) and **16 December 2026** (off-site prices recorded for this ticket). This runbook does not confirm what the Appwrite console shows today. Backup policies live in the console, not in Git. A person with console access still has to report the plan name, whether a database backup policy exists, and the date of the last successful backup.

The export code is read-only against Appwrite. It does not create the Daily policy, does not take a manual console backup, and does not restore anything. Those are human steps. Paying for a plan or for off-site storage is a purchase for Jason, not something a bot does.

## The three copies

1. **Appwrite built-in Daily backup** of the Nevermore database (`APPWRITE_DATABASE_ID`). A person turns this on in the console after the organization is on Pro. Appwrite's backup docs say Cloud backups are encrypted, stored remotely, and hot (no downtime). A restore creates a **new** database. It does not overwrite the old one. On Pro, the included policy is Daily and kept 7 days. The pricing page (read 15 December 2026) also lists Daily backups with 7 days retention on Start. The database backups doc says backups are for Pro and Enterprise. Those two pages disagree. Louis is choosing Pro, so this runbook follows Pro. Who can read it: someone who can open the Nevermore project in the Appwrite console.
2. **Manual Appwrite backup** immediately before any schema or data change. Same console, same database, Backups → Manual Backup. Who can read it: the same console access. Record the backup id on the ticket that changes the database.
3. **Weekly off-site copy.** The Appwrite Function `weekly-offsite-backup` runs on schedule `0 2 * * 0` (Sunday 02:00 UTC) with nobody at the keyboard. It exports every table (every row, paginated), Auth users, and every storage file, writes one manifest, and uploads one folder `backup-YYYYMMDDTHHMMSSZ` to an S3-compatible bucket the team pays for (Cloudflare R2 or Backblaze B2). This is the copy that lives outside Appwrite. Who can read it: the person who holds the off-site bucket key. Until Jason names someone else, that person is Jason.

Function source under `functions/` is already in Git. The weekly copy does not try to copy it.

The shell command `scripts/backup-appwrite.mjs` is still the read-only export the function calls. A person can run it to `verify-manifest` or `compare` row counts. That shell run is not copy 3 and it is not the weekly schedule. Its output folder is whatever path is passed with `--out` (default `./backups/`, gitignored). Do not commit that folder.

## What is NOT covered

- **Function variable values and API keys.** Names are in `appwrite.config.json` under `weekly-offsite-backup`. Values exist only in the Appwrite console. They are not in Git, logs, or this runbook.
- **Auth password hashes.** The user file stores `id`, `email`, `name`, `createdAt`, `labels`, and `status` only. Users must reset their password after an Auth restore. That is the accepted trade-off.
- **OneSignal, RevenueCat, and Meta data.** Those live with those vendors. This copy does not include them.
- **Appwrite's own platform disaster-recovery copies.** Appwrite's security docs describe those as Appwrite's copies for platform failure. They are not a control the customer uses to undo a bad change.
- **A same-size replacement of a storage file.** The weekly run downloads a file again when the file id is new or `sizeOriginal` changed. An unchanged id and size is copied inside the off-site bucket so the dated folder is still complete. Set `BACKUP_FULL_FILE_DOWNLOAD` to `1` when a person needs every byte downloaded again.
- **Loading the JSON back into Appwrite.** The importer is a later ticket. This repo does not POST the export back.

Appwrite's database-backup docs describe databases. They do not say bucket files are inside a Daily backup. Copy 3 is the copy that includes storage files. The original audio should still be kept with Louis as well.

## Where each copy lives

| Copy | Where | Who can read it |
| --- | --- | --- |
| Appwrite Daily database backup | Inside the Appwrite Cloud project. The 15 October 2024 backups post (updated 22 May 2026) says backups are stored in a separate region from the primary database and names Frankfurt. The app endpoint host in the team's notes is `nyc.cloud.appwrite.io` (New York). | Someone who can open the Nevermore project in the Appwrite console. |
| Manual database backup | Same console, taken the day of a schema or data change. | Same console access. |
| Weekly off-site copy | One folder `backup-YYYYMMDDTHHMMSSZ` in the S3-compatible bucket from the function variables. Optional `BACKUP_TARGET_PREFIX` sits in front of that folder. | The person with the off-site key (Jason, until he names someone else). The Appwrite backup key cannot write there. |
| Function code | This Git repo. | People with repo access. |
| Function variable values | Appwrite console only. | Console access. Not in Git. |

Do not put the weekly copy in an Appwrite bucket. That would bill Appwrite storage and would not be outside Appwrite.

## How long copies are kept

- **Appwrite built-in, Pro:** Daily, **7 days**. The price page lists no extra fee for those backups. Enterprise is custom.
- **Manual backups:** kept until a person deletes them in the console. Take one before every schema or data change.
- **Weekly off-site copy, after each successful run:** the newest copy in each of the **4** newest ISO weeks and the newest copy in each of the **6** newest calendar months. A copy that is the newest in its week or the newest in its month stays. The rules are `selectCopiesToKeep` in `scripts/backup-appwrite.mjs`. With a steady weekly run that is about four recent weeklies plus the older monthly keepers (a copy can count as both).
- Prune deletes objects only inside folders whose names are `backup-YYYYMMDDTHHMMSSZ` and whose `manifest.json` has `"format": "nevermore-appwrite-backup"` and `"status": "complete"` (a copy from before status existed counts as complete). A folder with `"status": "partial"`, a missing manifest, or a different format is left alone. Prune also keeps the newest complete snapshot even when it is the only one. Other keys in the bucket, including a prefix that is not a `backup-*` folder, are left alone. The function never deletes outside that set.

## Who can restore

- **Built-in database restore:** a person with Appwrite console access on this organization. Bots do not restore and do not contact Appwrite.
- **Off-site files and JSON:** a person with the off-site key. The Appwrite key on the function is read-only, so the function cannot write a restore.
- **Plan changes and the off-site bill:** Jason decides. Bots do not buy them.

## Variable names

Set the values in the function's variables in the Appwrite console. Do not commit them. Do not print them. Do not put them in the committed `.env`. The function exits with the missing names when a value is empty.

Appwrite, read-only key:

- `APPWRITE_ENDPOINT` — API root including `/v1`, same shape as `env.example` (`https://cloud.appwrite.io/v1`). Use the host the project already uses.
- `APPWRITE_PROJECT_ID` — project id. The committed value is already in `appwrite.config.json`.
- `APPWRITE_DATABASE_ID` — database to export. For a drill compare, a person points a shell at the **new** database id. Do not change the function variable to the drill database.
- `APPWRITE_BACKUP_API_KEY` — dedicated key, not a user password, and not the function's dynamic execution key. The code sends this variable only.
- `APPWRITE_STORAGE_BUCKET_ID` — the audio bucket. The run fails if that bucket is not in the export. The export still lists every bucket.

Read-only scopes for that key, and the same scopes on the function so the dynamic key cannot write either:

- `tables.read`
- `rows.read`
- `users.read`
- `buckets.read`
- `files.read`

Do not grant `rows.write`, `tables.write`, `users.write`, `files.write`, or any other write scope.

Off-site target (S3-compatible, R2 or B2):

- `BACKUP_TARGET_ENDPOINT` — `https://<accountid>.r2.cloudflarestorage.com` or `https://s3.<region>.backblazeb2.com`. `https` only. No path, query, or key in the URL.
- `BACKUP_TARGET_REGION` — `auto` for R2, or the region in the B2 endpoint (the provider shows it).
- `BACKUP_TARGET_BUCKET` — the one backup bucket.
- `BACKUP_TARGET_ACCESS_KEY_ID` — key id that can put, list, get, and delete objects only in that bucket (and prefix, if set). List and get let the next run skip files already uploaded. Delete is only for old `backup-*` folders and for table JSON from a run that did not finish.
- `BACKUP_TARGET_SECRET_ACCESS_KEY` — the matching secret.
- `BACKUP_FUNCTION_TIMEOUT_SECONDS` — the same whole number as the function timeout. The config ships `900`. If the console rejects 900, set both to the highest value it allows (at least 120, at most 3600).
- `BACKUP_TARGET_PREFIX` — folder in front of each copy, such as `nevermore`. The runbook's examples use that prefix.
- `BACKUP_TARGET_FORCE_PATH_STYLE` — set to `1` for both R2 and B2. `0` uses virtual-hosted URLs.
- `BACKUP_FULL_FILE_DOWNLOAD` — `0` copies unchanged files inside the bucket. `1` downloads every file from Appwrite again.

Optional only for a shell `compare`, when a table id is not the literal name `user_profiles`, `invitations`, or `support`:

- `APPWRITE_USER_PROFILES_COLLECTION_ID`
- `APPWRITE_INVITATIONS_COLLECTION_ID`
- `APPWRITE_SUPPORT_COLLECTION_ID`

They are not function variables. They are not required for the weekly run.

## What one weekly folder contains

`backup-YYYYMMDDTHHMMSSZ/` (under the prefix, when set):

- `manifest.json` — `"status": "complete"` or `"status": "partial"`, per-table row counts, Auth user count, file count, `totalBytes` (table JSON + `auth-users.json` + `schema.json` + storage file bytes), host, project id, database id, and a `schema` pointer. No API key. `passwordsIncluded` is false. Only `"complete"` is a restore source.
- `schema.json` — table names plus column (attribute) and index definitions from `tables.read`, so a later importer can rebuild them.
- `tables/<tableId>.json` — every row for that table. These files are written only when the snapshot is complete.
- `auth-users.json` — id, email, name, createdAt, labels, status. No password and no hash. Written only when the snapshot is complete.
- `storage/<bucketId>/<fileId>` — file bytes kept under the file id. Files already uploaded stay in the folder if the run stops early.

`totalBytes` is the size to multiply for the off-site bill. It does not include `manifest.json` itself.

## Run the job by hand

A person with console access opens Functions → `weekly-offsite-backup` → Execute. Leave the body empty. Do not paste keys into the body.

A successful execution log is one line: `copy=backup-... tables=... rows=... authUsers=... storageFiles=... totalBytes=... reusedFiles=... downloadedFiles=... pruned=...`.

A failed execution is a failed run in that function's logs. The log line is the reason, with key values replaced by `[redacted]`. The run also stops itself when it is within 60 seconds of `BACKUP_FUNCTION_TIMEOUT_SECONDS`, and that reason is the failure. Fix the timeout (or set `BACKUP_FULL_FILE_DOWNLOAD` only when a full download is required) before the next Sunday. Do not treat a platform kill with no reason as success.

A large audio bucket can take longer than one 900 second run (the function stops itself 60 seconds before that). Files already uploaded stay in that `backup-*` folder. The next Execute continues the same folder and skips those files. Table rows, Auth users, and `schema.json` are uploaded only when the snapshot can be marked complete. Repeat Execute until the newest folder's `manifest.json` has `"status": "complete"`. A `"partial"` folder is not a restore source and is not pruned. Confirm one complete copy by opening that manifest and checking `"status": "complete"`, then checking `storage.fileCount` against the bucket.

To seed the files once from a machine that already has the read-only Appwrite variables, run `npm run backup:appwrite -- --with-files`. That writes one complete folder on that machine, including `schema.json`. It does not upload to the off-site bucket. `npm run backup:stage-function` only copies the export script into the function folder. It does not export data.

The shell script remains for an offline check and for the drill compare:

```bash
node scripts/backup-appwrite.mjs verify-manifest --manifest <manifest.json>
node scripts/backup-appwrite.mjs compare --manifest <manifest.json>
```

`compare` GETs each drill table with `limit` 1 and reads Appwrite's `total`. It does not write to Appwrite.

## Deploy the function (person)

This change does not deploy. A bot does not create keys, set variable values, or execute the function.

1. Use a checkout that contains this function and `appwrite.config.json`.
2. If `scripts/backup-appwrite.mjs` was edited after the last stage, run `npm run backup:stage-function` and keep the byte copy at `functions/weekly-offsite-backup/src/backup-appwrite.mjs` in Git. Tests fail when the copy differs.
3. In the Appwrite console, or with `appwrite push functions` for this function only, create `weekly-offsite-backup` from `functions/weekly-offsite-backup`:
   - Runtime `node-22`
   - Entrypoint `src/main.js`
   - Build command `npm install`
   - Schedule `0 2 * * 0` (Sunday 02:00 UTC)
   - Timeout `900` seconds, or the highest the console allows if it rejects 900
   - Logging on
   - Execute access empty, so the app cannot call it. The schedule still runs. If the console Execute button is denied, add only the person who will run it by hand, not Any and not guests.
   - Scopes: the five read scopes above. No write scope.
4. Create the Appwrite key with only those five scopes. Put it in `APPWRITE_BACKUP_API_KEY`.
5. Jason chooses the provider, creates the bucket, creates a key that can put, list, get, and delete only there, and pays for it. A person then sets the `BACKUP_TARGET_*` variables and `BACKUP_FUNCTION_TIMEOUT_SECONDS` to match the timeout.
6. Do not run the function against the live project until those variables are set. The first execution is a person pressing Execute, then checking that the execution succeeded and that the dated folder is in the bucket.

## Failure check (person)

On the first business day of each month, Jason checks the newest folder whose manifest status is complete, by its completion date. That date should be under 8 days old. He writes it in the log below. He can replace his name here if he hands the check to someone else.

| Date checked | Newest folder | Under 8 days | Checker |
| --- | --- | --- | --- |
| (none yet) | (first successful run has not been recorded) | | |

## Restore

Restore of a database always goes into a **new** database first. Never drop, rename, retype, or overwrite live tables as part of a restore. Never point this function at a write key.

### A. Database from an Appwrite backup

1. Sign in to the Appwrite console as someone who can manage this project.
2. Take a fresh manual backup of the **live** database the same day. Write down its id. Do this before any copy-back.
3. Open the Nevermore database → Backups.
4. Pick the Daily copy, or the manual backup taken before the change.
5. Restore. Enter a **new** database name. You may enter a new database id. Leave the live database id as it is.
6. Wait until the new database finishes and its tables are listed. Write down the start time and the finish time.
7. Compare `user_profiles`, `invitations`, and `support` to the same-day export manifest with `compare`, with `APPWRITE_DATABASE_ID` set in that shell to the **new** id. Do not edit the committed `.env`.
8. Copy rows back into the **live** database id only after that compare. Installed builds already use the live id, so no new app build is required for this path.

Copy-back is a person, table by table, after the manual backup in step 2. Insert ids that exist only in the new database. Leave ids that exist only in the live database. Do not delete live rows.

When an id exists in both, do not overwrite it until the choice for that table is written down. Rehearse the choice on the new database first.

- **user_profiles:** a conflict can be 40-day progress. Default is to keep the live row. Update a live row only after a person writes the id and the choice.
- **invitations:** insert missing ids only. Do not update a live invitation row.
- **support:** insert missing ids only. Do not update a live support row.
- **categories, content, welcome_quotes, settings:** insert missing ids only. A conflict needs Jason's written choice before any update.
- **Any other table:** insert missing ids only. Record the conflict list under that table's name and get a written choice before any update.

### B. Database from the off-site copy

Use this when Appwrite's own backup is missing.

1. Download the dated folder from the off-site bucket.
2. Create a **new** database. Do not import into the live database id.
3. Import the JSON with a reviewed importer. **That importer is a later ticket. It is not in this repo.** Until it exists, a person does not load this JSON with an unreviewed script.
4. After a reviewed import into the new database, compare counts, then use the same copy-back rules as section A. Take a fresh manual backup of live first.

### C. Storage

Re-upload files into the bucket under their **original file ids** (`storage/<bucketId>/<fileId>` in the dated folder). Content rows that store those ids then still resolve. The read-only backup key cannot do this upload. A person does it in the console, or with a later reviewed script, into the real bucket only after a scratch check (see the drill). A drill uses a scratch bucket, not the live audio bucket.

### D. Auth

Recreate users with the same ids and emails. Hashes are not in the export. Each user must reset their password. Do not invent a password and do not write a hash. Creating the Auth users is a console action or a later reviewed script. This function has no user-write path.

### E. Point the app at a restored database id

`APPWRITE_DATABASE_ID` is in the build environment. Switching the shipped app to the new database id needs a **new app build**. Installs that have not updated keep using the old database. That is a release decision for Jason. Use section A unless the live database itself is not safe to write to.

## Restore drill (plan only — a person runs it, a bot does not)

Do this once within 2 weeks of the Daily policy being on, then quarterly. This change has not run the drill. The date and the restore time below stay blank until a person writes them.

1. Restore the latest Daily backup into a **new** database (section A). Record the wall-clock time.
2. The same day, use the off-site manifest (or a shell export) and `compare` for `user_profiles`, `invitations`, and `support`. All three must match.
3. From the off-site folder, restore **3** files into a **scratch** bucket and check their sizes against the manifest.
4. Write the restore time and the date in the log below.
5. Leave the drill database and the scratch bucket for a person to delete later. The drill deletes nothing.

| Drill date | Restore time | Counts matched | 3 file sizes checked | Notes |
| --- | --- | --- | --- | --- |
| (not run) | | | | |

Before the network compare, a person can run `verify-manifest` on a downloaded `manifest.json`. That checks the folder against itself. It does not prove the console restore.

## Costs

Pro's **$25 per month** is Louis's Appwrite subscription. It is not part of the off-site cost.

The off-site location is **not chosen yet**, and the database and bucket sizes are not in this repo, so this runbook does not state a dollar total. After the first successful manifest, a person fills the blank below:

`monthly = (totalBytes / 1024 / 1024 / 1024) × copies kept × price per GB-month`

Copies kept are the folders prune left (at most 4 weekly + 6 monthly, so at most 10).

Prices recorded **16 December 2026** for Jason to choose from. A person re-checks the price page on the day they buy.

| Provider | Published price | Page |
| --- | --- | --- |
| Cloudflare R2 Standard | $0.0185 per GB-month for new subscriptions from 1 January 2027. Existing subscriptions keep $0.015 until 15 March 2027. Infrequent Access $0.01 per GB-month. No egress fee. | https://developers.cloudflare.com/r2/pricing/ |
| Backblaze B2 | Starts at $6.95 per TB-month. Free egress up to 3× storage. | https://www.backblaze.com/cloud-storage/pricing |

| Item | Number |
| --- | --- |
| First manifest `totalBytes` | (not run yet) |
| Chosen provider | (not chosen) |
| Monthly off-site cost | (fill in from the formula after the first manifest) |

Appwrite plan figures, read **15 December 2026** from `https://appwrite.io/pricing`, `https://appwrite.io/docs/products/databases/backups`, and `https://appwrite.io/docs/advanced/security/backups`:

| Item | Number |
| --- | --- |
| Free | $0. No database backups. |
| Start | From $10 per month. Pricing page: Daily backups, 7 days. Backups doc: not included (Pro and Enterprise only). |
| Pro | From $25 per month. Daily backups, kept 7 days. Included in the plan. |
| Enterprise | Custom price. Custom backup policies. |
| Storage above the plan | $2.8 per 100GB. Pro includes 150GB. |

Do not store the weekly copies in Appwrite. That storage price is not the off-site bill.

## What this change will not do to the live database

Nothing in the live database is dropped, renamed, retyped, or overwritten. The export's HTTP helper allows GET only. A restore, when a person does it later, goes into a new database first and follows the copy-back rules above.
