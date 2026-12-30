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
 *  - MP4 and MOV: `©xyz`, `loci`, and QuickTime `...location...` metadata
 *
 * Not covered: a position in a camera maker's private notes, in a telemetry
 * track (action cameras, drones), or in the hex text ImageMagick adds to PNGs.
 *
 * Returns how many places held a position.
 */
export function stripLocation(file: Buffer): number {
  const removed = stripExifGps(file) + stripXmpGps(file) + stripVideoLocation(file) + stripPngCompressedXmp(file);
  if (removed > 0) repairPngChecksums(file);
  return removed;
}

// ---------------------------------------------------------------------------
// Exif
// ---------------------------------------------------------------------------

const TAG_GPS_IFD = 0x8825;
const MAX_IFD_ENTRIES = 1000;
const MAX_IFD_CHAIN = 8;
/** Bytes per value for each TIFF type, by type number. 0 is not a type. */
const TIFF_TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

/**
 * Every container stores Exif as one unbroken TIFF block, and one file can
 * hold several (an iPhone JPEG may carry a second picture). So look for the
 * TIFF header itself rather than parse each container. A chance match inside
 * picture data is ruled out by `readIfd`, which has to find a well-formed
 * table before anything is written.
 */
function stripExifGps(file: Buffer): number {
  let removed = 0;
  for (const [magic, little] of [
    [Buffer.from([0x49, 0x49, 0x2a, 0x00]), true],
    [Buffer.from([0x4d, 0x4d, 0x00, 0x2a]), false],
  ] as const) {
    for (let at = file.indexOf(magic); at !== -1; at = file.indexOf(magic, at + 1)) {
      removed += stripTiffGps(file.subarray(at), little);
    }
  }
  return removed;
}

interface IfdEntry {
  at: number;
  tag: number;
  type: number;
  count: number;
}

function stripTiffGps(tiff: Buffer, little: boolean): number {
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));

  function readIfd(at: number): { entries: IfdEntry[]; next: number } | null {
    if (at < 8 || at + 2 > tiff.length) return null;
    const count = u16(at);
    const end = at + 2 + count * 12;
    if (count === 0 || count > MAX_IFD_ENTRIES || end > tiff.length) return null;
    const entries: IfdEntry[] = [];
    for (let i = 0; i < count; i++) {
      const entry = at + 2 + i * 12;
      const type = u16(entry + 2);
      if (type === 0 || type >= TIFF_TYPE_SIZE.length) return null;
      entries.push({ at: entry, tag: u16(entry), type, count: u32(entry + 4) });
    }
    return { entries, next: end + 4 <= tiff.length ? u32(end) : 0 };
  }

  if (tiff.length < 8) return 0;
  let removed = 0;
  let ifdAt = u32(4);
  for (let i = 0; i < MAX_IFD_CHAIN && ifdAt !== 0; i++) {
    const ifd = readIfd(ifdAt);
    if (!ifd) break;
    for (const pointer of ifd.entries) {
      if (pointer.tag !== TAG_GPS_IFD || pointer.count !== 1) continue;
      const gpsAt = u32(pointer.at + 8);
      const gps = readIfd(gpsAt);
      if (!gps) continue;
      for (const entry of gps.entries) {
        const size = TIFF_TYPE_SIZE[entry.type]! * entry.count;
        const valueAt = u32(entry.at + 8);
        // Up to four bytes sit in the entry itself, which is cleared below.
        if (size > 4 && valueAt >= 8 && valueAt + size <= tiff.length) {
          tiff.fill(0, valueAt, valueAt + size);
        }
      }
      // What is left is an empty GPS table.
      tiff.fill(0, gpsAt, gpsAt + 2 + gps.entries.length * 12);
      removed += 1;
    }
    ifdAt = ifd.next;
  }
  return removed;
}

// ---------------------------------------------------------------------------
// XMP
// ---------------------------------------------------------------------------

function stripXmpGps(file: Buffer): number {
  let removed = 0;
  let from = 0;
  for (;;) {
    const start = file.indexOf('<x:xmpmeta', from, 'latin1');
    if (start === -1) return removed;
    const close = file.indexOf('</x:xmpmeta>', start, 'latin1');
    if (close === -1) return removed;
    // latin1 keeps one character per byte, so positions and length hold.
    const xmp = file.toString('latin1', start, close);
    const blanked = xmp.replace(
      /(\bexif:GPS\w+\s*=\s*)("[^"]*"|'[^']*')|(<exif:GPS(\w+)[^>]*>)([^<]*)(?=<\/exif:GPS\4\s*>)/g,
      (match, attribute?: string, quoted?: string, open?: string, _name?: string, text?: string) => {
        const value = quoted === undefined ? text! : quoted.slice(1, -1);
        if (value.trim() === '') return match;
        removed += 1;
        const blank = ' '.repeat(value.length);
        return quoted === undefined
          ? `${open}${blank}`
          : `${attribute}${quoted[0]}${blank}${quoted[0]}`;
      },
    );
    file.write(blanked, start, 'latin1');
    from = close;
  }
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

function readBoxes(file: Buffer, from: number, to: number): Box[] {
  const boxes: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = file.readUInt32BE(at);
    let header = 8;
    if (size === 1 && at + 16 <= to) {
      size = Number(file.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < header || at + size > to) break;
    boxes.push({
      type: file.toString('latin1', at + 4, at + 8),
      at,
      bodyAt: at + header,
      end: at + size,
    });
    at += size;
  }
  return boxes;
}

/** Turn a box into padding, which every reader skips. */
function blankBox(file: Buffer, box: Box): void {
  file.write('free', box.at + 4, 'latin1');
  file.fill(0, box.bodyAt, box.end);
}

function stripVideoLocation(file: Buffer): number {
  if (file.length < 12 || file.toString('latin1', 4, 8) !== 'ftyp') return 0;
  return stripBoxes(file, 0, file.length);
}

function stripBoxes(file: Buffer, from: number, to: number): number {
  let removed = 0;
  for (const box of readBoxes(file, from, to)) {
    if (box.type === '\u00a9xyz' || box.type === 'loci') {
      blankBox(file, box);
      removed += 1;
    } else if (box.type === 'moov' || box.type === 'trak' || box.type === 'udta') {
      removed += stripBoxes(file, box.bodyAt, box.end);
    } else if (box.type === 'meta') {
      removed += stripMetaBox(file, box);
    }
  }
  return removed;
}

/** `keys` lists the names; each `ilst` item is typed by its 1-based place there. */
function stripMetaBox(file: Buffer, meta: Box): number {
  // MP4 puts a version field before the children, QuickTime doesn't.
  let children = readBoxes(file, meta.bodyAt, meta.end);
  if (!children.some((box) => box.type === 'hdlr')) {
    children = readBoxes(file, meta.bodyAt + 4, meta.end);
  }
  const keys = children.find((box) => box.type === 'keys');
  const items = children.find((box) => box.type === 'ilst');
  if (!items) return 0;

  const located = new Set<number>();
  if (keys) {
    // Each key is laid out like a box: size, namespace, name.
    readBoxes(file, keys.bodyAt + 8, keys.end).forEach((key, i) => {
      if (/location/i.test(file.toString('latin1', key.bodyAt, key.end))) located.add(i + 1);
    });
  }
  let removed = 0;
  for (const item of readBoxes(file, items.bodyAt, items.end)) {
    if (item.type === '\u00a9xyz' || located.has(file.readUInt32BE(item.at + 4))) {
      blankBox(file, item);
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

function readPngChunks(file: Buffer): PngChunk[] {
  if (!file.subarray(0, 8).equals(PNG_SIGNATURE)) return [];
  const chunks: PngChunk[] = [];
  let at = 8;
  while (at + 12 <= file.length) {
    const end = at + 8 + file.readUInt32BE(at);
    if (end + 4 > file.length) break;
    chunks.push({ type: file.toString('latin1', at + 4, at + 8), at, bodyAt: at + 8, end });
    at = end + 4;
  }
  return chunks;
}

const PNG_XMP_KEYWORD = 'XML:com.adobe.xmp\0';
const MAX_XMP_BYTES = 4 * 1024 * 1024;

/**
 * PNG may compress its XMP, which can't be edited without changing its size.
 * If that XMP holds a position, or can't be read, all of it goes: the chunk
 * becomes a private, optional type that readers skip.
 */
function stripPngCompressedXmp(file: Buffer): number {
  let removed = 0;
  for (const chunk of readPngChunks(file)) {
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
    try {
      const xmp = inflateSync(body.subarray(dataAt), { maxOutputLength: MAX_XMP_BYTES });
      if (!xmp.includes('exif:GPS')) continue;
    } catch {
      // Unreadable or implausibly large: remove it.
    }
    file.write('noSx', chunk.at + 4, 'latin1');
    body.fill(0);
    removed += 1;
  }
  return removed;
}

/** PNG guards each chunk with a checksum, so an edited one needs a new one. */
function repairPngChecksums(file: Buffer): void {
  for (const { type, at, end } of readPngChunks(file)) {
    if (type === 'eXIf' || type === 'iTXt' || type === 'noSx') {
      file.writeUInt32BE(crc32(file.subarray(at + 4, end)), end);
    }
  }
}
