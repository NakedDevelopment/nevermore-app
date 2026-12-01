# Phase 2 — OneSignal & daily local messages

## Flow

1. User completes trial purchase on `TrialWelcome`.
2. `NotificationOptIn` shows the raven loop and explains the 40-message sequence.
3. **Turn on notifications** requests OS permission via `expo-notifications` (the 40 local messages depend on this). When `ONESIGNAL_APP_ID` is set, OneSignal init/permission runs best-effort for future remote push; failures (e.g. APNs/FCM not wired in OneSignal yet) are logged and never block local scheduling.
4. On grant, the app schedules 40 date-triggered local notifications via `expo-notifications` at **6:30 PM device-local time** (day 1 = today at 18:30 if opt-in is before 18:30, else tomorrow at 18:30).
5. Messages fire in strict order 1→40, then scheduling stops.

Louis Murray’s copy is in `src/constants/dailyPushMessages.ts` (sourced from the **Nevermore Optimization Phase 2** client deck, Nov 2026). The deck is not committed to git.

## Configuration

```bash
ONESIGNAL_APP_ID=<OneSignal app id>
```

Create one OneSignal app with both **iOS** (`com.nevermore.app`) and **Android** (`com.nevermoreapp`) platforms.

## Android small icon

Louis Murray delivered the raven silhouette on 1 Dec 2026 (white on a transparent 1080×1920 canvas). The committed file is that silhouette trimmed, centered, and rasterized to **96×96** with a 4px inset:

`app.json` still points both `onesignal-expo-plugin` `smallIcons` and `expo-notifications` `icon` at `./src/assets/notification_icon_android.png`.

Both plugins scale that source into the notification densities (24 / 36 / 48 / 72 / 96). The bitmap is white-only on transparency so Android can tint it with `#8B5CF6`.

## Raven loop video

Louis’s 6-second seamless loop is `src/assets/raven-push-loop.mp4` (1080×1920, 30 fps, H.264, no audio, 3,414,397 bytes). It was not recompressed.

`NotificationOptIn` plays it with `expo-video` as a muted, full-screen cover background (`audioMixingMode: 'mixWithOthers'`, volume 0, so it does not request audio focus or pause other music). Android and web use the player’s native gapless loop. iOS swaps to a second player already showing the first frame, because expo-video’s iOS loop seeks to zero and can flash.

If the file fails to load, the gradient background and `RavenLoopAnimation` placeholder stay in place and the buttons keep working. A 62% black scrim sits behind the copy while the video is showing so the title remains readable over the moon.

## Operations

- OneSignal (optional): device registration, external user id = Appwrite user id, tags `daily_push_active` / `daily_push_next_day`. Email is not uploaded to OneSignal from the client.
- Delivery: client-scheduled local notifications (no server cron required for Phase 2).
- On sign-out: scheduled notifications are cancelled and push state resets.