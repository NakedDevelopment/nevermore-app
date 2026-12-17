/**
 * Firebase Test Lab (and Play pre-launch, which uses Test Lab) sets the
 * Android system setting `firebase.test.lab` to the string "true".
 * Anything else, including a missing setting, is a normal device.
 */
export type TestLabRead =
  | { ready: false }
  | { ready: true; value: string | null };

export function parseTestLabSettingRead(raw: unknown): TestLabRead {
  if (typeof raw !== 'string') return { ready: false };
  if (raw === 'unavailable') return { ready: false };
  return { ready: true, value: raw === '' ? null : raw };
}

export function isFirebaseTestLabSetting(value: string | null | undefined): boolean {
  return value === 'true';
}

export function shouldSkipOneSignalForTestLab(read: TestLabRead): boolean {
  return read.ready && isFirebaseTestLabSetting(read.value);
}
