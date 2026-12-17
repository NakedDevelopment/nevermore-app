# weekly-offsite-backup

Scheduled Appwrite Function that writes one dated off-site copy of Nevermore tables, Auth users, and storage files. The export and the 4-week / 6-month prune rules come from `scripts/backup-appwrite.mjs`. This folder's `src/backup-appwrite.mjs` is a byte copy of that script for the function bundle. Refresh it with `npm run backup:stage-function` after editing the script. Do not edit the copy by hand.

The function reads keys only from its variables. It does not read the dynamic execution key or the committed `.env`. Appwrite calls are GET only. The off-site target is any S3-compatible endpoint (Cloudflare R2 or Backblaze B2).

Deploy, restore, and the variable names are in `docs/backup-restore-runbook.md`. This pull request does not deploy the function and does not set variable values.
