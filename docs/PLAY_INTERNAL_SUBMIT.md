# Play internal draft uploads

This is the runbook for sending an Android production build to Google Play's **internal** testing track as a **draft**. Production, closed, and open tracks stay manual. Nothing in `eas.json` sets `track` to `production`. Promoting a draft to production needs a store-submit word from Jason, John, Nat, or Mia.

Facts below were read on **16 December 2026** from Expo's submit, app-version, and workflow docs, and from `eas.json` / `app.json` on master `ee7914e`. After a person has finished the service account, the key in EAS, and the version seeds, the Deploy bot may run the internal-track draft upload. A production-track release stays a person's call.

## What the repo does

`eas.json`:

- `cli.appVersionSource` is `remote`. EAS stores `android.versionCode` and `ios.buildNumber` and ignores the copies in `app.json` on a build.
- `build.production.autoIncrement` is `true`. The next production build uses the remote number plus one.
- `build.production.android.buildType` is `app-bundle`. That is the Play profile. `production-apk` extends `production` and sets `android.buildType` to `apk` for QA and BrowserStack test builds only. It does not override `autoIncrement` or the remote version source, and it has no submit profile. Play uploads use `production`.
- `submit.production.android` is `{ "track": "internal", "releaseStatus": "draft" }`. It does not set `serviceAccountKeyPath`. Expo uses the Google service account key assigned to `com.nevermoreapp` in EAS credentials. A path in the profile would override that key and fail when the file is missing.
- `play-service-account.json` stays in `.gitignore`. Do not commit the JSON key, and do not paste it into chat, email, docs, or a pull request.

`app.json` version fields are unchanged on purpose:

| Field | Value left in `app.json` | What a production build uses |
| --- | --- | --- |
| `expo.version` | `1.0.4` | This user-facing version. Remote version source does not manage it. |
| `expo.android.versionCode` | `25` | Ignored. EAS remote `versionCode` is the source of truth. |
| `expo.ios.buildNumber` | `127` | Ignored. EAS remote `buildNumber` is the source of truth. |

`cli.appVersionSource` is one switch for both platforms. iOS moves to remote with Android. The one-time seed below continues iOS from **127**, so the next iOS production build is **128**.

## One-time version seed (person)

Do this once, before the first production build that uses `appVersionSource: "remote"`. EAS CLI `build:version:set` (CLI reference, 16 December 2026) is interactive. It takes `-p` and `-e` only. The number you type is the **last code already used**, not the next one. `autoIncrement` adds one on the following production build.

Android. Last code used is **28** (local AAB 26, launch 27, APK 28). Next production build is **29**.

```bash
eas build:version:set -p android -e production
```

When asked what version to set or initialize, enter `28`.

iOS. Last build number used is **127**. Next production build is **128**.

```bash
eas build:version:set -p ios -e production
```

When asked what version to set or initialize, enter `127`.

If the CLI asks whether to set the app version source to remote, say yes. `eas.json` already says `remote`.

Skip this seed and the first remote Android build starts from `app.json` `versionCode` 25 and ships as 26, which Play has already used.

## Upload commands (person)

Either command uploads to the Play **internal** track as a **draft**, using the submit profile `production` and the key stored in EAS for `com.nevermoreapp`. Run the version seed first.

EAS cloud build, then submit. This spends one EAS build credit (`--auto-submit` uses the submit profile with the same name as the build profile):

```bash
eas build -p android --profile production --auto-submit --non-interactive
```

Local `.aab` already built (no new cloud build):

```bash
eas submit -p android --profile production --path <local .aab> --non-interactive
```

Replace `<local .aab>` with the path to that file. Do not pass a service-account JSON path.

After a run, report the EAS submission id and the `versionCode` to the PM. In Play Console, confirm the new code is on Internal testing as a draft (or internal) release, and that production, closed, and open tracks are unchanged. If Play returns a permission or API error, send the exact error text to the PM and stop. Do not retry in a loop.

## Optional workflow (hand run only)

`.eas/workflows/submit-android.yml` builds with profile `production` and submits that build with the same profile. It has no git push, pull request, or schedule trigger. Each run spends a build credit. Start it by hand:

```bash
eas workflow:run .eas/workflows/submit-android.yml
```

## Service account (person, one call with Louis)

The key never goes in Git. Keep the JSON off email and chat. Delete the local copy after it is in EAS.

1. Google Cloud: create a project or reuse one the client owns (Louis's, or Lou Knows LLC's).
2. IAM: create a service account and download its JSON key.
3. Enable the Google Play Android Developer API on that project.
4. Play Console (Louis, as owner) → Users and permissions: invite the service account email for Nevermore. Grant View app information, Edit and delete draft apps, Release apps to testing tracks, and Manage testing tracks and edit tester lists. Leave Release to production unticked so this key cannot ship to production. Expo's guide lists that production box as required. If an internal upload fails without it, tick it and still do not submit to the production track.
5. Expo dashboard: nevermoreapp / nevermore-app → Credentials → Android → `com.nevermoreapp` → Google service account key for Expo Submit. Upload the JSON, then delete the local file.
6. Optional: the same Google Cloud project can host the Firebase project for FCM (T27).

`EXPO_TOKEN` is not added here. This repo has no GitHub Actions workflow. The hand-run EAS workflow uses the Expo account that starts it.
