import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '../..');
const iconPath = path.join(root, 'src/assets/notification_icon_android.png');
const videoPath = path.join(root, 'src/assets/raven-push-loop.mp4');

function readPngIhdr(filePath: string): { width: number; height: number; bitDepth: number; colorType: number } {
  const buf = fs.readFileSync(filePath);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(buf.subarray(0, 8).equals(signature), 'png signature');
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25],
  };
}

describe('phase 2 client assets', () => {
  it('points both Android notification icon plugins at the prepared raven', () => {
    const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')) as {
      expo: { plugins: unknown[] };
    };
    const plugins = app.expo.plugins;
    const oneSignal = plugins.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'onesignal-expo-plugin'
    ) as [string, { smallIcons?: string[] }] | undefined;
    const notifications = plugins.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-notifications'
    ) as [string, { icon?: string; color?: string }] | undefined;

    assert.ok(oneSignal);
    assert.deepEqual(oneSignal[1].smallIcons, ['./src/assets/notification_icon_android.png']);
    assert.ok(notifications);
    assert.equal(notifications[1].icon, './src/assets/notification_icon_android.png');
    assert.equal(notifications[1].color, '#8B5CF6');
  });

  it('stores a 96x96 white-capable RGBA icon for the xxxhdpi source', () => {
    const ihdr = readPngIhdr(iconPath);
    assert.equal(ihdr.width, 96);
    assert.equal(ihdr.height, 96);
    assert.equal(ihdr.bitDepth, 8);
    assert.equal(ihdr.colorType, 6);
    assert.ok(fs.statSync(iconPath).size < 20_000);
  });

  it('bundles the client raven loop as an mp4', () => {
    const buf = fs.readFileSync(videoPath);
    assert.equal(buf.subarray(4, 8).toString('ascii'), 'ftyp');
    assert.ok(buf.length > 3_000_000, 'client file is about 3.3 MB and was not recompressed');
    assert.ok(buf.length < 4_000_000);
  });
});
