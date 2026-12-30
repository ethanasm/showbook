import { crc32, inflateSync } from 'node:zlib';

/**
 * Removes the position a camera wrote into a photo or video.
 *
 * Works in place and never changes the length: the upload's size was reserved
 * and is checked again afterwards, and in HEIC and MP4 the picture data is
 * found by its offset in the file, so nothing may move. The picture itself
 * and the other details (date, orientation, camera) stay as they were.
 *
 * Covers what phones and cameras write:
 *  - Exif GPS block: JPEG, HEIC, WebP, PNG
 *  - XMP exif:GPS* fields, in any of those
 *  - MP4 and MOV: `©xyz`, `loci`, and QuickTime `...location...` metadata,
 *    also in the clip inside a motion photo
 *
 * Not covered: a position in a camera maker's private notes, in a telemetry
 * track (action cameras, drones), in the hex text ImageMagick adds to PNGs, in
 * XMP fields with another prefix (some drones), or in XMP's rare `rdf:value`
 * form.
 *
 * Returns how many places held a position. Throws `LocationStripError` for a
 * file built to need far more work than a real one: this runs on the web
 * server's only thread, so the work has a ceiling, and a file that wasn't
 * read to the end must not be stored as if it were clean.
 */
export function stripLocation(file: Buffer): number {
  const budget = new Budget();
  const removed =
    stripExifGps(file, budget) +
    stripXmpGps(file, budget) +
    stripVideoLocation(file, budget) +
    stripPngCompressedXmp(file, budget);
  if (removed > 0) repairPngChecksums(file, budget);
  return removed;
}

export class LocationStripError extends Error {
  constructor() {
    super('file metadata is too large or too deeply nested to check for a position');
    this.name = 'LocationStripError';
  }
}

/** Ceilings for one file, hundreds of times what a real one needs. */
class Budget {
  /** Table entries, boxes, chunks and text fields looked at. */
  private steps = 500_000;
  /** Bytes blanked. A real position takes a few hundred. */
  private cleared = 4 * 1024 * 1024;

  step(count = 1): void {
    this.steps -= count;
    if (this.steps < 0) throw new LocationStripError();
  }

  clear(file: Buffer, from: number, to: number, value = 0): void {
    this.cleared -= to - from;
    if (this.cleared < 0) throw new LocationStripError();
    file.fill(value, from, to);
  }
}

const SPACE = 0x20;

// ---------------------------------------------------------------------------
// Exif
// ---------------------------------------------------------------------------

const TAG_GPS_IFD = 0x8825;
const TYPE_LONG = 4;
const TYPE_IFD = 13;
/** GPS tags run from 0 to 31, and the longest value is a short text. */
const MAX_GPS_TAG = 31;
const MAX_GPS_ENTRIES = 64;
const MAX_GPS_VALUE = 64 * 1024;
const MAX_IFD_ENTRIES = 1000;
const MAX_IFD_CHAIN = 8;
/** Bytes per value by TIFF type. An unknown type counts as one byte. */
const TIFF_TYPE_SIZE: Record<number, number> = {
  3: 2, 4: 4, 5: 8, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4,
};

/**
 * Every container stores Exif as one unbroken TIFF block, and one file can
 * hold several (an iPhone JPEG may carry a second picture). So look for the
 * TIFF header itself rather than parse each container. In picture data, a
 * chance match would also need a GPS entry of the right type in the right
 * place, which takes 14 exact bytes.
 */
function stripExifGps(file: Buffer, budget: Budget): number {
  let removed = 0;
  for (const [magic, little] of [
    [Buffer.from([0x49, 0x49, 0x2a, 0x00]), true],
    [Buffer.from([0x4d, 0x4d, 0x00, 0x2a]), false],
  ] as const) {
    for (let at = file.indexOf(magic); at !== -1; at = file.indexOf(magic, at + 1)) {
      budget.step();
      removed += stripTiffGps(file.subarray(at), little, budget);
    }
  }
  return removed;
}

function stripTiffGps(tiff: Buffer, little: boolean, budget: Budget): number {
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  /** How many entries of the table at `at` are really there; 0 for no table. */
  const entryCount = (at: number) =>
    at < 8 || at + 2 > tiff.length
      ? 0
      : Math.min(u16(at), MAX_IFD_ENTRIES, Math.floor((tiff.length - at - 2) / 12));

  if (tiff.length < 8) return 0;
  let removed = 0;
  let ifdAt = u32(4);
  for (let i = 0; i < MAX_IFD_CHAIN && ifdAt !== 0; i++) {
    const count = entryCount(ifdAt);
    if (count === 0) break;
    budget.step(count);
    for (let n = 0; n < count; n++) {
      const entry = ifdAt + 2 + n * 12;
      if (u16(entry) !== TAG_GPS_IFD) continue;
      const type = u16(entry + 2);
      if (type !== TYPE_LONG && type !== TYPE_IFD) continue;
      if (clearGpsTable(u32(entry + 8))) removed += 1;
    }
    const nextAt = ifdAt + 2 + u16(ifdAt) * 12;
    ifdAt = nextAt + 4 <= tiff.length ? u32(nextAt) : 0;
  }
  return removed;

  /**
   * Leaves an empty table behind. A damaged pointer can lead into the picture,
   * so what it leads to has to look like a GPS table.
   */
  function clearGpsTable(at: number): boolean {
    const count = entryCount(at);
    if (count === 0 || count > MAX_GPS_ENTRIES) return false;
    budget.step(count);
    let gpsTags = 0;
    for (let n = 0; n < count; n++) {
      if (u16(at + 2 + n * 12) <= MAX_GPS_TAG) gpsTags += 1;
    }
    if (gpsTags * 2 <= count) return false;
    for (let n = 0; n < count; n++) {
      const entry = at + 2 + n * 12;
      const size = (TIFF_TYPE_SIZE[u16(entry + 2)] ?? 1) * u32(entry + 4);
      const valueAt = u32(entry + 8);
      // Up to four bytes sit in the entry itself, which is cleared below.
      if (size > 4 && size <= MAX_GPS_VALUE && valueAt >= 8 && valueAt < tiff.length) {
        budget.clear(tiff, valueAt, Math.min(valueAt + size, tiff.length));
      }
    }
    budget.clear(tiff, at, at + 2 + count * 12);
    return true;
  }
}

// ---------------------------------------------------------------------------
// XMP
// ---------------------------------------------------------------------------

const XMP_GPS = 'exif:GPS';
/** Longest tag head or value looked at. A real one is under 50 characters. */
const MAX_XMP_FIELD = 1024;

/** Finds `exif:GPSx="..."` and `<exif:GPSx>...</exif:GPSx>`, whatever wraps them. */
function stripXmpGps(file: Buffer, budget: Budget): number {
  let removed = 0;
  for (let at = file.indexOf(XMP_GPS); at !== -1; at = file.indexOf(XMP_GPS, at + 1)) {
    budget.step(8);
    const value = xmpValue(file, at);
    if (!value) continue;
    const [from, to] = value;
    if (file.toString('latin1', from, to).trim() === '') continue;
    budget.clear(file, from, to, SPACE);
    removed += 1;
  }
  return removed;
}

/** Where the value of the field named at `at` starts and ends. */
function xmpValue(file: Buffer, at: number): [number, number] | null {
  const before = at > 0 ? file[at - 1] : 0;
  if (before === 0x2f /* / */) return null;
  // latin1 keeps one character per byte, so positions hold.
  const field = file.toString('latin1', at, at + 2 * MAX_XMP_FIELD);

  if (before === 0x3c /* < */) {
    const open = field.indexOf('>');
    if (open === -1 || field[open - 1] === '/') return null;
    const close = field.indexOf('</exif:GPS', open);
    const end = close !== -1 ? close : field.indexOf('<', open);
    return [at + open + 1, at + (end !== -1 ? end : field.length)];
  }

  const head = /^exif:GPS\w{0,64}\s{0,64}=\s{0,64}(["'])/.exec(field);
  if (!head) return null;
  const from = head[0].length;
  const end = field.indexOf(head[1]!, from);
  return [at + from, at + (end !== -1 ? end : field.length)];
}

// ---------------------------------------------------------------------------
// MP4 and MOV
// ---------------------------------------------------------------------------

interface Box {
  type: string;
  at: number;
  bodyAt: number;
  end: number;
}

const MAX_BOX_DEPTH = 8;
/** What a movie file can start with. Old QuickTime files have no `ftyp`. */
const MOVIE_START = new Set(['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot']);

function* readBoxes(file: Buffer, from: number, to: number, budget: Budget): Generator<Box> {
  let at = from;
  while (at + 8 <= to) {
    budget.step();
    let size = file.readUInt32BE(at);
    let header = 8;
    if (size === 1 && at + 16 <= to) {
      size = Number(file.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < header || at + size > to) return;
    yield {
      type: file.toString('latin1', at + 4, at + 8),
      at,
      bodyAt: at + header,
      end: at + size,
    };
    at += size;
  }
}

/** Turn a box into padding, which every reader skips. */
function blankBox(file: Buffer, box: Box, budget: Budget): void {
  file.write('free', box.at + 4, 'latin1');
  budget.clear(file, box.bodyAt, box.end);
}

function stripVideoLocation(file: Buffer, budget: Budget): number {
  let removed = 0;
  if (MOVIE_START.has(file.toString('latin1', 4, 8))) {
    removed += stripBoxes(file, 0, file.length, 0, budget);
  }
  // A motion photo has a whole MP4 after, or inside, the picture.
  for (let at = file.indexOf('ftyp', 8); at !== -1; at = file.indexOf('ftyp', at + 1)) {
    budget.step();
    removed += stripBoxes(file, at - 4, file.length, 0, budget);
  }
  return removed;
}

function stripBoxes(file: Buffer, from: number, to: number, depth: number, budget: Budget): number {
  if (depth > MAX_BOX_DEPTH) throw new LocationStripError();
  let removed = 0;
  for (const box of readBoxes(file, from, to, budget)) {
    if (box.type === '\u00a9xyz' || box.type === 'loci') {
      blankBox(file, box, budget);
      removed += 1;
    } else if (box.type === 'moov' || box.type === 'trak' || box.type === 'udta') {
      removed += stripBoxes(file, box.bodyAt, box.end, depth + 1, budget);
    } else if (box.type === 'meta') {
      removed += stripMetaBox(file, box, budget);
    }
  }
  return removed;
}

/** `keys` lists the names; each `ilst` item is typed by its 1-based place there. */
function stripMetaBox(file: Buffer, meta: Box, budget: Budget): number {
  let keys: Box | undefined;
  let items: Box | undefined;
  // MP4 puts a version field before the children, QuickTime doesn't.
  for (const start of [meta.bodyAt, meta.bodyAt + 4]) {
    for (const box of readBoxes(file, start, meta.end, budget)) {
      if (box.type === 'keys') keys ??= box;
      if (box.type === 'ilst') items ??= box;
    }
    if (items) break;
  }
  if (!items) return 0;

  const located = new Set<number>();
  if (keys) {
    let place = 0;
    // Each key is laid out like a box: size, namespace, name.
    for (const key of readBoxes(file, keys.bodyAt + 8, keys.end, budget)) {
      place += 1;
      const name = file.toString('latin1', key.bodyAt, Math.min(key.end, key.bodyAt + 256));
      if (/location/i.test(name)) located.add(place);
    }
  }
  let removed = 0;
  for (const item of readBoxes(file, items.bodyAt, items.end, budget)) {
    if (item.type === '\u00a9xyz' || located.has(file.readUInt32BE(item.at + 4))) {
      blankBox(file, item, budget);
      removed += 1;
    }
  }
  return removed;
}

// ---------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface PngChunk {
  type: string;
  at: number;
  bodyAt: number;
  end: number;
}

function* readPngChunks(file: Buffer, budget: Budget): Generator<PngChunk> {
  if (!file.subarray(0, 8).equals(PNG_SIGNATURE)) return;
  let at = 8;
  while (at + 12 <= file.length) {
    budget.step();
    const end = at + 8 + file.readUInt32BE(at);
    if (end + 4 > file.length) return;
    yield { type: file.toString('latin1', at + 4, at + 8), at, bodyAt: at + 8, end };
    at = end + 4;
  }
}

const PNG_XMP_KEYWORD = 'XML:com.adobe.xmp\0';
/** For all of a file's compressed XMP together. */
const MAX_XMP_BYTES = 4 * 1024 * 1024;
/** Starting to unpack is slow, however little there is. A PNG has one XMP. */
const UNPACK_STEPS = 5000;

/**
 * PNG may compress its XMP, which can't be edited without changing its size.
 * If that XMP holds a position, or can't be read, all of it goes: the chunk
 * becomes a private, optional type that readers skip.
 */
function stripPngCompressedXmp(file: Buffer, budget: Budget): number {
  let removed = 0;
  let unpackable = MAX_XMP_BYTES;
  for (const chunk of readPngChunks(file, budget)) {
    if (chunk.type !== 'iTXt' && chunk.type !== 'zTXt') continue;
    const body = file.subarray(chunk.bodyAt, chunk.end);
    const afterKeyword = PNG_XMP_KEYWORD.length;
    if (body.toString('latin1', 0, afterKeyword) !== PNG_XMP_KEYWORD) continue;
    // zTXt: a method byte, then the data. iTXt: a flag that says whether it is
    // compressed, a method, a language and a translated keyword, then the data.
    let dataAt = afterKeyword + 1;
    if (chunk.type === 'iTXt') {
      if (body[afterKeyword] !== 1) continue;
      const languageEnd = body.indexOf(0, afterKeyword + 2);
      dataAt = languageEnd === -1 ? body.length : body.indexOf(0, languageEnd + 1) + 1;
    }
    if (unpackable > 0) {
      budget.step(UNPACK_STEPS);
      try {
        const xmp = inflateSync(body.subarray(dataAt), { maxOutputLength: unpackable });
        unpackable -= xmp.length;
        if (!xmp.includes(XMP_GPS)) continue;
      } catch {
        // Unreadable or implausibly large. Remove it, and don't try another.
        unpackable = 0;
      }
    }
    file.write('noSx', chunk.at + 4, 'latin1');
    budget.clear(body, 0, body.length);
    removed += 1;
  }
  return removed;
}

/** PNG guards each chunk with a checksum, so an edited one needs a new one. */
function repairPngChecksums(file: Buffer, budget: Budget): void {
  for (const { type, at, end } of readPngChunks(file, budget)) {
    if (type === 'eXIf' || type === 'iTXt' || type === 'tEXt' || type === 'noSx') {
      file.writeUInt32BE(crc32(file.subarray(at + 4, end)), end);
    }
  }
}
