import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { reportUnconfiguredCodeCheck } from './unconfiguredCodeCheck';

describe('reportUnconfiguredCodeCheck', () => {
  it('logs a not-configured failure distinctly and ignores other errors', () => {
    const logged: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };
    try {
      reportUnconfiguredCodeCheck(
        new Error('APPWRITE_VALIDATE_CODE_FUNCTION_ID is not configured. Please check your .env file.')
      );
      reportUnconfiguredCodeCheck(new Error('Something else failed'));
    } finally {
      console.error = original;
    }
    assert.equal(logged.length, 1);
    assert.match(String(logged[0][0]), /\[RedeemInviteCode\]/);
    assert.match(String(logged[0][0]), /not configured/);
    assert.match(String(logged[0][1]), /APPWRITE_VALIDATE_CODE_FUNCTION_ID is not configured/);
  });

  it('is called from the code-entry screen catch', () => {
    const source = fs.readFileSync(
      path.join(import.meta.dirname, '../navigation/screens/RedeemInviteCode.tsx'),
      'utf8'
    );
    assert.match(source, /reportUnconfiguredCodeCheck\(error\)/);
    const classify = fs.readFileSync(path.join(import.meta.dirname, 'codeRedemption.service.ts'), 'utf8');
    assert.match(classify, /throwIfUnconfigured\('APPWRITE_VALIDATE_CODE_FUNCTION_ID'/);
  });
});