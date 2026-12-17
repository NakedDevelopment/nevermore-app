/**
 * QA accounts use the @example.com domain. Real users cannot receive mail there.
 * The tag is a constant. It does not include the address or any other personal data.
 */
export function isExampleComAccount(email: string | null | undefined): boolean {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  const at = trimmed.indexOf('@');
  if (at <= 0 || at !== trimmed.lastIndexOf('@')) return false;
  const domain = trimmed.slice(at + 1);
  if (!domain || /\s/.test(domain)) return false;
  return domain.toLowerCase() === 'example.com';
}

export function internalTesterTag(
  email: string | null | undefined
): { internal_tester: '1' } | null {
  if (!isExampleComAccount(email)) return null;
  return { internal_tester: '1' };
}
