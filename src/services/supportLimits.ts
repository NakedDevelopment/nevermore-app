/** Help and Support message cap. The screen enforces it; the function truncates. */
export const SUPPORT_MESSAGE_MAX_CHARACTERS = 2000;

export function supportMessageWithinCap(message: string): boolean {
  return message.trim().length <= SUPPORT_MESSAGE_MAX_CHARACTERS;
}
