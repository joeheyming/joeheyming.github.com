// Multi-disc PlayStation sets for the /emulator/ shell.
//
// Picking two or more disc images at once builds a store-only zip holding an
// .m3u playlist plus the discs. EmulatorJS unpacks the zip, the pcsx_rearmed
// core loads the playlist, and its Disks menu swaps between the discs.
//
// Loaded on demand by launch.js; no globals, no DOM.

const DISC_EXTENSIONS = new Set(['chd', 'pbp', 'iso']);
const MAX_DISCS = 6;
const MAX_ZIP_BYTES = 0xffffffff;
const CHUNK_BYTES = 8 * 1024 * 1024;
// Fixed DOS date and time (1980-01-01 00:00), so the same discs build the same zip.
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const UTF8_FLAG = 0x0800;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/**
 * @param {number} crc running CRC32 (0 to start)
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function crc32Update(crc, bytes) {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * @param {Blob} blob
 * @returns {Promise<number>}
 */
async function crc32Of(blob) {
  let crc = 0;
  for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
    const part = new Uint8Array(await blob.slice(offset, offset + CHUNK_BYTES).arrayBuffer());
    crc = crc32Update(crc, part);
  }
  return crc;
}

/**
 * Disc order from file names: "Disc 2" after "Disc 1", numbers compared as numbers.
 * @template {{ name: string }} T
 * @param {T[]} files
 * @returns {T[]}
 */
export function sortDiscs(files) {
  return files
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));
}

/**
 * Zip entry names are flat and must not contain path separators. Duplicates
 * get a counter before the extension.
 * @param {string[]} names
 * @returns {string[]}
 */
export function uniqueEntryNames(names) {
  const used = new Set();
  return names.map((raw) => {
    const base =
      String(raw || 'disc')
        .replace(/[\\/]/g, '_')
        .replace(/^\.+/, '')
        .trim() || 'disc';
    let name = base;
    const dot = base.lastIndexOf('.');
    const stem = dot > 0 ? base.slice(0, dot) : base;
    const ext = dot > 0 ? base.slice(dot) : '';
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      name = `${stem} (${n})${ext}`;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

/**
 * @param {string[]} entryNames disc file names, in disc order
 * @returns {string} M3U playlist text
 */
export function makeM3u(entryNames) {
  return entryNames.join('\n') + '\n';
}

/**
 * Title for the set: the first disc's name without its extension or disc tag.
 * @param {string} firstName
 * @returns {string}
 */
export function discSetTitle(firstName) {
  return (
    String(firstName || 'game')
      .replace(/\.[^.]+$/, '')
      .replace(/\s*[([]disc\s*\d+[)\]].*$/i, '')
      .trim() || 'game'
  );
}

/**
 * @param {number} size
 * @returns {DataView}
 */
function headerView(size) {
  return new DataView(new ArrayBuffer(size));
}

/**
 * One store-only zip entry: local header, data, and the matching central
 * directory record, written with its offset.
 * @param {{ nameBytes: Uint8Array, crc: number, size: number, offset: number }} entry
 * @returns {{ local: Uint8Array, central: Uint8Array }}
 */
function entryHeaders(entry) {
  const local = headerView(30);
  local.setUint32(0, 0x04034b50, true);
  local.setUint16(4, 20, true);
  local.setUint16(6, UTF8_FLAG, true);
  local.setUint16(8, 0, true);
  local.setUint16(10, DOS_TIME, true);
  local.setUint16(12, DOS_DATE, true);
  local.setUint32(14, entry.crc, true);
  local.setUint32(18, entry.size, true);
  local.setUint32(22, entry.size, true);
  local.setUint16(26, entry.nameBytes.length, true);
  local.setUint16(28, 0, true);

  const central = headerView(46);
  central.setUint32(0, 0x02014b50, true);
  central.setUint16(4, 20, true);
  central.setUint16(6, 20, true);
  central.setUint16(8, UTF8_FLAG, true);
  central.setUint16(10, 0, true);
  central.setUint16(12, DOS_TIME, true);
  central.setUint16(14, DOS_DATE, true);
  central.setUint32(16, entry.crc, true);
  central.setUint32(20, entry.size, true);
  central.setUint32(24, entry.size, true);
  central.setUint16(28, entry.nameBytes.length, true);
  central.setUint16(30, 0, true);
  central.setUint16(32, 0, true);
  central.setUint16(34, 0, true);
  central.setUint16(36, 0, true);
  central.setUint32(38, 0, true);
  central.setUint32(42, entry.offset, true);

  const localBytes = new Uint8Array(local.buffer);
  const centralBytes = new Uint8Array(central.buffer);
  return {
    local: concatBytes([localBytes, entry.nameBytes]),
    central: concatBytes([centralBytes, entry.nameBytes])
  };
}

/**
 * @param {Uint8Array[]} parts
 * @returns {Uint8Array}
 */
function concatBytes(parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * Build the zip as a File. Disc data is referenced, not copied, so the
 * browser reads each disc from disk when the zip is consumed.
 *
 * @param {Blob[]} discs disc files, already in disc order
 * @param {string[]} names unique zip entry names, one per disc
 * @param {number[]} crcs CRC32 of each disc
 * @param {string} zipName
 * @returns {File}
 */
function assembleZip(discs, names, crcs, zipName) {
  const encoder = new TextEncoder();
  const playlist = encoder.encode(makeM3u(names));
  const all = names.map((name, i) => ({ name, blob: discs[i], crc: crcs[i] }));
  all.push({
    name: `${discSetTitle(names[0])}.m3u`,
    blob: new Blob([playlist]),
    crc: crc32Update(0, playlist)
  });

  const parts = [];
  const centrals = [];
  let offset = 0;
  for (const item of all) {
    const nameBytes = encoder.encode(item.name);
    const size = item.blob.size;
    const { local, central } = entryHeaders({
      nameBytes,
      crc: item.crc,
      size,
      offset
    });
    parts.push(local);
    parts.push(item.blob);
    centrals.push(central);
    offset += local.length + size;
    if (offset > MAX_ZIP_BYTES) {
      throw new Error('Those discs are too large to combine into one set. Try a single disc.');
    }
  }

  const centralStart = offset;
  const centralBytes = concatBytes(centrals);
  parts.push(centralBytes);

  const eocd = headerView(22);
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(4, 0, true);
  eocd.setUint16(6, 0, true);
  eocd.setUint16(8, all.length, true);
  eocd.setUint16(10, all.length, true);
  eocd.setUint32(12, centralBytes.length, true);
  eocd.setUint32(16, centralStart, true);
  eocd.setUint16(20, 0, true);
  parts.push(new Uint8Array(eocd.buffer));

  return new File(parts, zipName, { type: 'application/zip' });
}

/**
 * Build the set and hand it to the page's launcher. A bad pick is shown
 * through `onError` and nothing launches.
 *
 * @param {File[]} files
 * @param {(message: string) => void} onError
 * @returns {Promise<void>}
 */
export async function launchDiscSet(files, onError) {
  let set;
  try {
    set = await buildDiscSet(files);
  } catch (err) {
    onError(err instanceof Error && err.message ? err.message : 'Those discs did not load.');
    return;
  }
  window.launchEmulator(set.file, set.name);
}

/**
 * @param {File[]} files the discs the player selected
 * @returns {Promise<{ file: File, name: string }>} the zip to boot, and its title
 */
export async function buildDiscSet(files) {
  const picked = Array.from(files || []);
  if (picked.length < 2) {
    throw new Error('Select two or more discs to play a multi-disc game.');
  }
  if (picked.length > MAX_DISCS) {
    throw new Error(`A disc set takes up to ${MAX_DISCS} discs. Pick fewer files.`);
  }
  for (const disc of picked) {
    const ext = String(disc.name || '')
      .split('.')
      .pop()
      .toLowerCase();
    if (!DISC_EXTENSIONS.has(ext)) {
      throw new Error('Pick only disc images (.chd, .pbp, or .iso) for a multi-disc game.');
    }
  }

  const ordered = sortDiscs(picked);
  const names = uniqueEntryNames(ordered.map((disc) => disc.name));
  const crcs = [];
  for (const disc of ordered) crcs.push(await crc32Of(disc));

  const zipName = `${discSetTitle(ordered[0].name)}.zip`;
  const file = assembleZip(ordered, names, crcs, zipName);
  return { file, name: zipName };
}
