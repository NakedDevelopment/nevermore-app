# invitation-access

Appwrite Function, source only. Do not deploy it from CI. Jason deploys it before the client that calls it, and before `user_profiles` / `invitations` permissions are tightened.

The function uses Appwrite's dynamic execution key so the mobile app and the admin app can stop reading or updating other users' rows.

Actions:

- `lookupInvitation` — invitation by token. Response includes `invitationToken`, `status`, and `expiresAt` when that attribute is present. It does not include email, inviter id, or invitee id.
- `acceptInvitation` — authenticated caller, verified with a short-lived JWT (`account.createJWT()`). Updates the row to accepted and adds `read("user:<invitee>")` to the row permissions without removing existing permissions.
- `inviterCanShare` — authenticated caller. Reads the inviter profile with the server key. A missing profile or a failed read does not allow sharing.
- `coachEmailEligible` — guest check used by admin password recovery. Looks up the Auth user by email, then that user's `user_profiles` row by `auth_id`. Eligible only when `type` is `coach`. `user_profiles` has no email attribute, so this does not query one. The response is only `{ eligible }`.

## Deployment

1. In the Appwrite Console, create a function from this folder (`functions/invitation-access`), runtime Node.js 18+ or 20+, entrypoint `src/main.js`.
2. Set execute permission to Any. Lookup and the admin recovery check run before the caller has a session. Accept and the share check still require a valid JWT inside the function.
3. The scopes are already in `appwrite.config.json`: `rows.read`, `rows.write`, and `users.read`. On Appwrite Cloud the dynamic key in `x-appwrite-key` is what the outbound call uses, and those scopes are its permissions.
4. No custom variables are required. Optional overrides are listed below. The client and admin fall back to the function `$id` `invitation-access`, so they do not need a new env value.

## Optional environment variables

- `APPWRITE_API_KEY` — optional override. When unset, the function uses `x-appwrite-key`.
- `APPWRITE_DATABASE_ID` — optional. When unset, the function uses the database id already fallback'd in `scripts/migrate-shared-subscription-schema.mjs`.
- `APPWRITE_INVITATIONS_COLLECTION_ID` — optional, defaults to `invitations`.
- `APPWRITE_USER_PROFILES_COLLECTION_ID` — optional, defaults to `user_profiles`.

`APPWRITE_FUNCTION_API_ENDPOINT` and `APPWRITE_FUNCTION_PROJECT_ID` are injected by Appwrite. Do not hardcode them.
