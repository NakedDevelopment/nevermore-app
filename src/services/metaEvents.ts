/** Standard Meta App Event names. Native constants match these strings. */
export const META_STANDARD_EVENTS = {
  activatedApp: 'fb_mobile_activate_app',
  completedRegistration: 'fb_mobile_complete_registration',
  startTrial: 'StartTrial',
  subscribe: 'Subscribe',
} as const;

export type MetaPurchaseEventName =
  | typeof META_STANDARD_EVENTS.startTrial
  | typeof META_STANDARD_EVENTS.subscribe;

export function isMetaConfigured(
  appId: string | null | undefined,
  clientToken: string | null | undefined
): boolean {
  return Boolean(appId?.trim() && clientToken?.trim());
}

/** RevenueCat periodType TRIAL maps to StartTrial. Every other successful purchase is Subscribe. */
export function metaPurchaseEventName(periodType: string | null | undefined): MetaPurchaseEventName {
  return periodType === 'TRIAL' ? META_STANDARD_EVENTS.startTrial : META_STANDARD_EVENTS.subscribe;
}
