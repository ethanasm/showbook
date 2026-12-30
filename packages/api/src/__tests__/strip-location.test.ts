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
import { LocationStripError, stripLocation } from '../strip-location';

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

function pngChunk(type: string, body: Buffer): Buffer {
  const chunk = Buffer.alloc(12 + body.length);
  chunk.writeUInt32BE(body.length, 0);
  chunk.write(type, 4, 'latin1');
  body.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + body.length)), 8 + body.length);
  return chunk;
}

const PNG_START = fixture('photo.png').subarray(0, 8);
const XMP_KEYWORD = Buffer.from('XML:com.adobe.xmp\0', 'latin1');

/** Exif with an artist and a two-entry GPS table, using the given value types. */
function exif(artistType: number, gpsType: number): Buffer {
  const out = Buffer.alloc(110);
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    out.writeUInt16LE(tag, at);
    out.writeUInt16LE(type, at + 2);
    out.writeUInt32LE(count, at + 4);
    out.writeUInt32LE(value, at + 8);
  };
  out.write('II*\0', 0, 'latin1');
  out.writeUInt32LE(8, 4);
  out.writeUInt16LE(2, 8);
  entry(10, 0x13b, artistType, 4, 0);
  out.write('Anna', 18);
  entry(22, 0x8825, 4, 1, 38);
  out.writeUInt16LE(2, 38);
  entry(40, 2, 5, 3, 70);
  entry(52, 27, gpsType, 4, 0);
  out.write('LATITUDE', 70);
  return out;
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

  it('clears the position when an Exif value has a type it does not know', () => {
    // 129 is Exif 3.0 text; 0 is damage.
    for (const [artist, gps] of [[129, 2], [0, 2], [2, 129], [2, 0]] as const) {
      const file = exif(artist, gps);
      assert.equal(stripLocation(file), 1);
      assert.ok(!file.includes('LATITUDE'));
      assert.ok(file.includes('Anna'), 'the artist stays');
    }
  });

  it('clears every picture in a file that holds two', () => {
    const file = Buffer.concat([fixture('photo.jpg'), fixture('photo.jpg')]);
    stripLocation(file);
    assert.ok(!EXIF_LATITUDES.some((lat) => file.includes(lat)));
    assert.ok(!file.includes('37,46'));
  });

  it('clears the clip inside a motion photo', () => {
    for (const clip of ['video.mp4', 'video.mov', 'video-udta.mov']) {
      const file = Buffer.concat([fixture('photo.jpg'), fixture(clip)]);
      stripLocation(file);
      const tail = file.subarray(-fixture(clip).length);
      const alone = fixture(clip);
      stripLocation(alone);
      assert.ok(tail.equals(alone), clip);
    }
  });

  it('reads an old QuickTime file that has no ftyp', () => {
    const whole = fixture('video-udta.mov');
    const file = Buffer.from(whole.subarray(whole.readUInt32BE(0)));
    assert.equal(stripLocation(file), 1);
    assert.ok(!file.includes('+37.7749'));
  });

  it('finds XMP positions whatever wraps them', () => {
    for (const xmp of [
      '<rdf:RDF><d exif:GPSLatitude="37,46.4N"/></rdf:RDF>',
      '<x:xapmeta><d exif:GPSLatitude="37,46.4N"/></x:xapmeta>',
      '<x:xmpmeta><d exif:GPSLatitude = "37,46.4N"/></x:xmpmeta >',
      '<x:xmpmeta><exif:GPSLatitude><![CDATA[37,46.4N]]></exif:GPSLatitude></x:xmpmeta>',
    ]) {
      const file = Buffer.from(xmp);
      assert.equal(stripLocation(file), 1, xmp);
      assert.ok(!file.includes('37,46'), xmp);
    }
  });

  it('gives a PNG tEXt chunk it edits a new checksum', () => {
    const file = Buffer.concat([
      PNG_START,
      pngChunk('tEXt', Buffer.concat([XMP_KEYWORD, Buffer.from('<d exif:GPSLatitude="37,46.4N"/>')])),
    ]);
    assert.equal(stripLocation(file), 1);
    assert.ok(!file.includes('37,46'));
    assert.ok(pngChunks(file).every((c) => c.crcOk));
  });

  describe('files built to waste time', () => {
    const boxes = (count: number, write: (at: number, index: number) => [number, string]) => {
      const file = Buffer.alloc(16 + count * 8);
      file.writeUInt32BE(16, 0);
      file.write('ftyp', 4);
      for (let i = 0; i < count; i++) {
        const at = 16 + i * 8;
        const [size, type] = write(at, i);
        file.writeUInt32BE(size, at);
        file.write(type, at + 4);
      }
      return file;
    };
    /** Tables that each clear the same stretch, or headers that share a table. */
    const overlappingClears = () => {
      const tables = 10;
      const stretch = 5_000_000;
      const tableSize = 2 + 12_000;
      const head = 8 + 2 + 12 * tables + 4;
      const file = Buffer.alloc(head + tables * tableSize + stretch);
      file.write('II*\0', 0, 'latin1');
      file.writeUInt32LE(8, 4);
      file.writeUInt16LE(tables, 8);
      for (let i = 0; i < tables; i++) {
        const pointer = 10 + i * 12;
        const table = head + i * tableSize;
        file.writeUInt16LE(0x8825, pointer);
        file.writeUInt16LE(4, pointer + 2);
        file.writeUInt32LE(1, pointer + 4);
        file.writeUInt32LE(table, pointer + 8);
        file.writeUInt16LE(1000, table);
        for (let j = 0; j < 1000; j++) {
          const entry = table + 2 + j * 12;
          file.writeUInt16LE(1, entry + 2);
          file.writeUInt32LE(stretch, entry + 4);
          file.writeUInt32LE(head + tables * tableSize, entry + 8);
        }
      }
      return file;
    };
    const sharedTable = () => {
      const headers = 100_000;
      const file = Buffer.alloc(headers * 8 + 2 + 12_000 + 4);
      for (let i = 0; i < headers; i++) {
        file.write('II*\0', i * 8, 'latin1');
        file.writeUInt32LE((headers - i) * 8, i * 8 + 4);
      }
      file.writeUInt16LE(1000, headers * 8);
      return file;
    };

    /** Generous for a slow CI machine; the old code took from 2 seconds to hours. */
    const timed = (run: () => void) => {
      const start = performance.now();
      run();
      assert.ok(performance.now() - start < 1500, 'takes under 1.5 seconds');
    };

    for (const [name, make] of [
      ['GPS tables that all clear the same bytes', overlappingClears],
      ['thousands of Exif headers', sharedTable],
      ['XMP tags that never close', () => Buffer.from('<exif:GPSa'.repeat(500_000))],
      ['nested boxes', () => boxes(20_000, (_, i) => [(20_000 - i) * 8, 'moov'])],
      ['millions of empty boxes', () => boxes(2_000_000, () => [8, 'free'])],
    ] as const) {
      it(`refuses ${name}, quickly`, () => {
        const file = make();
        timed(() => assert.throws(() => stripLocation(file), LocationStripError));
      });
    }

    it('gets through one endless XMP tag', () => {
      const file = Buffer.from(`<exif:GPS${'a'.repeat(5_000_000)}`);
      timed(() => assert.equal(stripLocation(file), 0));
    });

    it('unpacks at most 4 MB of a PNG, and removes the XMP it did not read', () => {
      const packed = Buffer.concat([XMP_KEYWORD, Buffer.from([0]), deflateSync(Buffer.alloc(3_000_000))]);
      const file = Buffer.concat([PNG_START, ...Array<Buffer>(1000).fill(pngChunk('zTXt', packed))]);
      timed(() => assert.equal(stripLocation(file), 999));
      assert.equal(pngChunks(file).filter((c) => c.type === 'zTXt').length, 1);
    });
  });
});
