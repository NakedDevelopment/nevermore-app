import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function readMvhdDurationSeconds(buf: Buffer): number {
  const marker = buf.indexOf(Buffer.from('mvhd'));
  assert.ok(marker > 0);
  const version = buf[marker + 4];
  if (version === 0) {
    const timescale = buf.readUInt32BE(marker + 4 + 12);
    const duration = buf.readUInt32BE(marker + 4 + 16);
    return duration / timescale;
  }
  const timescale = buf.readUInt32BE(marker + 4 + 20);
  const duration = Number(buf.readBigUInt64BE(marker + 4 + 24));
  return duration / timescale;
}

describe('raven push loop asset', () => {
  const videoPath = path.join(__dirname, 'raven-push-loop.mp4');

  it('is the 6-second client mp4 with no audio track', () => {
    const buf = fs.readFileSync(videoPath);
    assert.equal(buf.subarray(4, 8).toString('ascii'), 'ftyp');
    const seconds = readMvhdDurationSeconds(buf);
    assert.ok(Math.abs(seconds - 6) < 0.05, `duration ${seconds}`);
    assert.equal(buf.includes(Buffer.from('soun')), false);
    assert.equal(buf.includes(Buffer.from('mp4a')), false);
  });
});
