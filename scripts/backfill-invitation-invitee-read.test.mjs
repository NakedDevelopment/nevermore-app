import test from 'node:test';
import assert from 'node:assert/strict';
import { invitationListQueries } from './backfill-invitation-invitee-read.mjs';

test('invitation list queries are JSON with the Appwrite method and values', () => {
  const firstPage = invitationListQueries('');
  assert.equal(firstPage.length, 2);

  const isNotNull = JSON.parse(firstPage[0]);
  assert.equal(isNotNull.method, 'isNotNull');
  assert.equal(isNotNull.attribute, 'inviteeId');
  assert.equal(isNotNull.values, undefined);

  const limit = JSON.parse(firstPage[1]);
  assert.equal(limit.method, 'limit');
  assert.deepEqual(limit.values, [100]);

  const nextPage = invitationListQueries('row_abc');
  assert.equal(nextPage.length, 3);
  const cursorAfter = JSON.parse(nextPage[2]);
  assert.equal(cursorAfter.method, 'cursorAfter');
  assert.deepEqual(cursorAfter.values, ['row_abc']);
});
