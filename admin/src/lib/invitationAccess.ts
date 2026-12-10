type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export type CoachEmailDecision = 'eligible' | 'ineligible' | 'skip';

/** Only an explicit eligible false blocks recovery. A failed call skips the gate. */
export function coachEligibilityFromExecution(execution: {
  responseStatusCode?: number;
  responseBody?: string;
}): CoachEmailDecision {
  const status = execution.responseStatusCode ?? 0;
  let body: JsonRecord | null = null;
  if (execution.responseBody) {
    try {
      const parsed: unknown = JSON.parse(execution.responseBody);
      body = isRecord(parsed) ? parsed : null;
    } catch {
      body = null;
    }
  }
  if (status >= 400 || !body || body.success !== true || typeof body.eligible !== 'boolean') {
    return 'skip';
  }
  return body.eligible ? 'eligible' : 'ineligible';
}
