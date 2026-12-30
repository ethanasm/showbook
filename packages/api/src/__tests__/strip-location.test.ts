/**
 * The fixtures are tiny generated pictures and clips, tagged with a point in
 * San Francisco: the photos by sharp (Exif and XMP), the videos by ffmpeg
 * (`loci`, QuickTime `keys`, and `©xyz`). None is a real photo.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { stripLocation } from '../strip-location';

const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, 'fixtures', 'location', name));

/** The Exif GPS latitude, 37/1 46/1 2974/100, in either byte order. */
const EXIF_LATITUDES = [true, false].map((little) => {
  const out = Buffer.alloc(24);
  [37, 1, 46, 1].forEach((n, i) => (little ? out.writeUInt32LE(n, i * 4) : out.writeUInt32BE(n, i * 4)));
  return out.subarray(0, 16);
});

function pngChunks(file: Buffer) {
  const chunks: { type: string; body: Buffer; crcOk: boolean }[] = [];
  for (let at = 8; at < file.length; ) {
    const end = at + 8 + file.readUInt32BE(at);
    chunks.push({
      type: file.toString('latin1', at + 4, at + 8),
      body: file.subarray(at + 8, end),
      crcOk: crc32(file.subarray(at + 4, end)) === file.readUInt32BE(end),
    });
    at = end + 4;
  }
  return chunks;
}

describe('stripLocation', () => {
  for (const name of ['photo.jpg', 'photo.webp', 'photo.png', 'photo.avif']) {
    it(`takes the Exif position out of ${name} and keeps the rest`, () => {
      const file = fixture(name);
      const before = file.length;
      const holdsPosition = () => EXIF_LATITUDES.some((lat) => file.includes(lat));
      assert.ok(holdsPosition(), 'the fixture has a position');

      assert.ok(stripLocation(file) >= 1);

      assert.equal(file.length, before, 'nothing moved');
      assert.ok(!holdsPosition());
      assert.ok(!file.includes('37,46'), 'no XMP position');
      assert.ok(file.includes('2026:05:09 20:00:00'), 'the date stays');
      assert.ok(file.includes('iPhone 17'), 'the camera stays');
      assert.equal(stripLocation(file), 0, 'a second pass finds nothing');
    });
  }

  for (const name of ['video.mp4', 'video.mov', 'video-udta.mov']) {
    it(`takes the position out of ${name} and leaves the picture alone`, () => {
      const file = fixture(name);
      const original = Buffer.from(file);

      assert.equal(stripLocation(file), 1);

      assert.equal(file.length, original.length);
      assert.ok(!file.includes('+37.7749'));
      const mdat = original.indexOf('mdat');
      const mdatEnd = mdat - 4 + original.readUInt32BE(mdat - 4);
      assert.ok(file.subarray(mdat, mdatEnd).equals(original.subarray(mdat, mdatEnd)));
      assert.equal(stripLocation(file), 0);
    });
  }

  it('keeps other QuickTime details', () => {
    const file = fixture('video.mov');
    stripLocation(file);
    assert.ok(file.includes('Apple'));
  });

  it('drops compressed XMP with a position from a PNG and keeps every checksum right', () => {
    const file = fixture('photo.png');
    assert.ok(pngChunks(file).some((c) => c.type === 'zTXt'), 'the fixture has compressed XMP');
    stripLocation(file);
    const chunks = pngChunks(file);
    assert.ok(chunks.every((c) => c.crcOk));
    assert.ok(!chunks.some((c) => c.type === 'zTXt'));
  });

  it('drops a compressed PNG iTXt only when it has a position', () => {
    for (const [xmp, expected] of [
      ['<x:xmpmeta>a title</x:xmpmeta>', 0],
      ['<x:xmpmeta exif:GPSLatitude="37,46.4N"></x:xmpmeta>', 1],
    ] as const) {
      const body = Buffer.concat([
        Buffer.from('XML:com.adobe.xmp\0\x01\0\0\0', 'latin1'),
        deflateSync(xmp),
      ]);
      const head = Buffer.alloc(8);
      head.writeUInt32BE(body.length, 0);
      head.write('iTXt', 4);
      const file = Buffer.concat([fixture('photo.png').subarray(0, 8), head, body, Buffer.alloc(4)]);
      const before = Buffer.from(file);
      assert.equal(stripLocation(file), expected);
      assert.equal(file.equals(before), expected === 0);
    }
  });

  it('blanks XMP written as attributes and as elements', () => {
    const file = Buffer.from(
      `x<x:xmpmeta><d exif:GPSLatitude="37,46.4N" exif:GPSLongitude='122,25.1W' tiff:Make="Apple"><exif:GPSAltitude>100/1</exif:GPSAltitude></d></x:xmpmeta>`,
    );
    const before = file.length;
    assert.equal(stripLocation(file), 3);
    assert.equal(file.length, before);
    assert.match(
      file.toString(),
      /GPSLatitude=" {8}" exif:GPSLongitude=' {9}' tiff:Make="Apple"><exif:GPSAltitude> {5}<\//,
    );
  });

  it('leaves files without a position, and things that are not pictures, unchanged', () => {
    const stripped = fixture('photo.jpg');
    stripLocation(stripped);
    const header = (magic: string, ...rest: number[]) =>
      Buffer.concat([Buffer.from(magic, 'latin1'), Buffer.from(rest)]);
    for (const file of [
      stripped,
      Buffer.alloc(0),
      Buffer.from('not a picture'),
      header('II*\0'),
      header('II*\0', 0xff, 0xff, 0xff, 0xff, 1, 2, 3),
      // A table that says it has more entries than there are bytes.
      header('II*\0', 8, 0, 0, 0, 0xff, 0x03, 0, 0),
      // A table with an impossible value type.
      header('MM\0*', 0, 0, 0, 8, 0, 1, 0x88, 0x25, 0, 99, 0, 0, 0, 1, 0, 0, 0, 8),
      Buffer.concat([Buffer.from([0, 0, 0, 12]), Buffer.from('ftypqt  '), Buffer.from([0, 0, 0, 3]), Buffer.from('moov')]),
      Buffer.from('<x:xmpmeta> never closed'),
    ]) {
      const before = Buffer.from(file);
      assert.equal(stripLocation(file), 0);
      assert.ok(file.equals(before));
    }
  });

  it('survives any cut-off or damaged file without throwing', () => {
    for (const name of ['photo.jpg', 'photo.png', 'photo.avif', 'video.mp4', 'video.mov']) {
      const whole = fixture(name);
      for (let length = 0; length < whole.length; length += 7) {
        stripLocation(Buffer.from(whole.subarray(0, length)));
      }
      for (let at = 0; at < whole.length; at += 3) {
        const damaged = Buffer.from(whole);
        damaged[at] = 0xff;
        stripLocation(damaged);
        assert.equal(damaged.length, whole.length);
      }
    }
  });
});
