import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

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

function decodeRgba(filePath: string): { width: number; height: number; pixels: Buffer } {
  const buf = fs.readFileSync(filePath);
  let offset = 8;
  const idats: Buffer[] = [];
  let width = 0;
  let height = 0;
  let colorType = 0;
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    offset += 4;
    const type = buf.subarray(offset, offset + 4).toString('ascii');
    offset += 4;
    const data = buf.subarray(offset, offset + length);
    offset += length + 4;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    }
  }
  assert.equal(colorType, 6, 'RGBA');
  const inflated = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * 4;
  const pixels = Buffer.alloc(height * stride);
  let cursor = 0;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = inflated[cursor++];
    const row = inflated.subarray(cursor, cursor + stride);
    cursor += stride;
    const out = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const left = i >= 4 ? out[i - 4] : 0;
      const up = prev[i];
      const upLeft = i >= 4 ? prev[i - 4] : 0;
      let value = row[i];
      if (filter === 1) value = (row[i] + left) & 255;
      else if (filter === 2) value = (row[i] + up) & 255;
      else if (filter === 3) value = (row[i] + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) {
        const pa = Math.abs(up - upLeft);
        const pb = Math.abs(left - upLeft);
        const pc = Math.abs(left + up - 2 * upLeft);
        const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        value = (row[i] + predictor) & 255;
      }
      out[i] = value;
    }
    out.copy(pixels, y * stride);
    prev = out;
  }
  return { width, height, pixels };
}

describe('phase 2 client assets', () => {
  it('points both Android notification icon plugins at the prepared raven', () => {
    const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')) as {
      expo: { plugins: unknown[] };
    };
    const plugins = app.expo.plugins;
    const oneSignal = plugins.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'onesignal-expo-plugin'
    ) as [string, { smallIcons?: string[]; smallIconAccentColor?: string }] | undefined;
    const notifications = plugins.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-notifications'
    ) as [string, { icon?: string; color?: string }] | undefined;

    assert.ok(oneSignal);
    assert.deepEqual(oneSignal[1].smallIcons, ['./src/assets/notification_icon_android.png']);
    assert.equal(oneSignal[1].smallIconAccentColor, '#8B5CF6');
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

    const { pixels } = decodeRgba(iconPath);
    let visible = 0;
    let transparent = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3];
      if (alpha === 0) {
        transparent++;
        continue;
      }
      visible++;
      assert.equal(pixels[i], 255, 'visible pixel red');
      assert.equal(pixels[i + 1], 255, 'visible pixel green');
      assert.equal(pixels[i + 2], 255, 'visible pixel blue');
    }
    assert.ok(visible > 100, 'silhouette has ink');
    assert.ok(transparent > pixels.length / 8, 'background is transparent, not an opaque square');
  });

  it('bundles the client raven loop as an mp4', () => {
    const buf = fs.readFileSync(videoPath);
    assert.equal(buf.subarray(4, 8).toString('ascii'), 'ftyp');
    assert.ok(buf.length > 3_000_000, 'client file is about 3.3 MB and was not recompressed');
    assert.ok(buf.length < 4_000_000);
  });
});
