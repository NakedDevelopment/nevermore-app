// Admin access is granted only from the redeem-access-code function's
// read-only "check" action. That function verifies a server HMAC the client
// cannot forge. A redemption row the user created themselves never carries
// a valid signature, so it must not be treated as a grant here — even if
// the payload looks like a real row.

export interface ServerConfirmedGrant {
  codeId: string;
  code: string;
  userId: string;
  redeemedAt: string;
  accessExpiresAt?: string;
  status: 'active';
}

export interface AccessCheckExecution {
  responseBody?: string;
  responseStatusCode?: number;
}

export interface ServerAccessCheckDeps {
  functionId: string | undefined | null;
  createJWT: () => Promise<{ jwt: string }>;
  createExecution: (args: { functionId: string; body: string; async: boolean }) => Promise<AccessCheckExecution>;
}

export function activeGrantFromServerCheck(body: unknown, nowMs: number = Date.now()): ServerConfirmedGrant | null {
  if (!body || typeof body !== 'object') {
    return null;
  }
  const record = body as Record<string, unknown>;
  // Require the flag the function sets only after HMAC verification.
  // A raw access_code_redemptions document (forged or not) does not have it.
  if (record.serverConfirmed !== true || record.success !== true || record.active !== true) {
    return null;
  }
  if (record.status !== 'active') {
    return null;
  }
  if (typeof record.userId !== 'string' || record.userId.length === 0) {
    return null;
  }
  if (typeof record.codeId !== 'string' || record.codeId.length === 0) {
    return null;
  }
  if (typeof record.redeemedAt !== 'string' || record.redeemedAt.length === 0) {
    return null;
  }
  const code = typeof record.code === 'string' ? record.code : '';
  let accessExpiresAt: string | undefined;
  if (typeof record.accessExpiresAt === 'string' && record.accessExpiresAt.length > 0) {
    const expiresMs = new Date(record.accessExpiresAt).getTime();
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      return null;
    }
    accessExpiresAt = record.accessExpiresAt;
  }
  return {
    codeId: record.codeId,
    code,
    userId: record.userId,
    redeemedAt: record.redeemedAt,
    accessExpiresAt,
    status: 'active',
  };
}

/**
 * Fail closed: missing function id, JWT failure, non-JSON body, or an
 * unconfirmed payload all return null. Never reads redemption rows.
 */
export async function requestServerConfirmedAdminAccess(
  deps: ServerAccessCheckDeps
): Promise<ServerConfirmedGrant | null> {
  if (!deps.functionId) {
    return null;
  }
  try {
    const { jwt } = await deps.createJWT();
    const execution = await deps.createExecution({
      functionId: deps.functionId,
      body: JSON.stringify({ action: 'check', jwt }),
      async: false,
    });
    let parsed: unknown = null;
    try {
      parsed = execution.responseBody ? JSON.parse(execution.responseBody) : null;
    } catch {
      return null;
    }
    return activeGrantFromServerCheck(parsed);
  } catch {
    return null;
  }
}
