# send-support-email

Appwrite function that emails the support inbox when a row is created in the support table. The mobile app still only writes the row (`support.service.ts`). This function does not delete or update that row. If Brevo fails, the failure is logged without the message text, the user's email, or any secret, and the row stays.

Platform and app version are not columns on the support table or on `user_profiles`. The email includes both lines. When the row or the profile has a `platform`, `appPlatform`, `appVersion`, or `app_version` value, that value is used. Otherwise the line says `not recorded`. No column was added.

## Deploy

Do this in the Appwrite Console, or with `appwrite push functions`. Do not paste secret values into the repo, chat, or the committed `.env`.

1. Create or update the function from this folder (`functions/send-support-email`).
   - Function id / name: `send-support-email`
   - Runtime: `node-22`
   - Entrypoint: `src/main.js`
   - Build command: `npm install`
   - Timeout: 15 seconds
2. Event (Settings → Events), one trigger:

   `tablesdb.*.tables.support.rows.*.create`

   The function also accepts the older prefix `databases.*.tables.support.rows.*.create` and the legacy `databases.*.collections.support.documents.*.create` shape if that is the string the console stores. If the live support table id is not `support`, change the `support` segment to that table id and set `APPWRITE_SUPPORT_COLLECTION_ID` on the function to the same id. That name already exists for the app. It is not a new secret.
3. Execute access: empty. Do not grant Any, Users, or Guests. The function runs from the event, not from the app.
4. Scopes: `rows.read`, `users.read`.
5. Variables (names only; set the values in the console):
   - `BREVO_API_KEY` — the same Brevo key the other email functions use.
   - `SUPPORT_INBOX_EMAIL` — the inbox Louis names. Until that is set, the function sends to `nevermoreapp@gmail.com`.

The sender is `louis@nevermoreapp.com`, the same sender named on the existing Brevo templates. The other email functions do not have a sender variable; they send with `BREVO_API_KEY` through a template. This function reuses `BREVO_API_KEY` and that sender. Authenticate the sender domain in Brevo before relying on delivery (same note as `send-invitation-email`).

`APPWRITE_FUNCTION_API_ENDPOINT` and `APPWRITE_FUNCTION_PROJECT_ID` are injected by Appwrite. The dynamic execution key (`x-appwrite-key`) is the credential. `APPWRITE_API_KEY` is an optional override, same as the other functions. Leave it unset unless you already use that override.

No new app build is required for mail. Installed builds already create the support row, and this event sends the email.

## What the email contains

Reason, message (truncated to 2,000 characters), the user's name and email, platform, app version, ticket id, and the row's create time in Pacific Time. Reply-to is the user's account email.

Mail is skipped (the row is kept) when the create was not from a real user, the row has no `userProfile`, the message is empty, or that profile already has 5 support rows in the last hour. The cap is counted from those rows. There is no new table.
