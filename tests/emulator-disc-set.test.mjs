// Multi-disc PS1 sets from emulator/disc-set.js: CRC32, disc order, playlist
// text, and the zip layout EmulatorJS unpacks.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDiscSet,
  crc32Update,
  discSetTitle,
  makeM3u,
  sortDiscs,
  uniqueEntryNames
} from '../emulator/disc-set.js';

function fakeDisc(name, text) {
  return new File([text], name, { type: 'application/octet-stream' });
}

/** Read a store-only zip the way a plain unzip does: central directory first. */
async function readStoredZip(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const decoder = new TextDecoder();
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, 'end of central directory present');
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    assert.equal(view.getUint32(at, true), 0x02014b50, 'central header signature');
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    assert.equal(method, 0, 'stored, not deflated');
    assert.equal(view.getUint32(local, true), 0x04034b50, 'local header signature');
    const dataStart = local + 30 + view.getUint16(local + 26, true);
    const data = bytes.subarray(dataStart, dataStart + size);
    assert.equal(crc32Update(0, data), crc, `CRC matches for ${name}`);
    entries.set(name, decoder.decode(data));
    at += 46 + nameLen;
  }
  return entries;
}

describe('crc32Update', () => {
  it('matches the standard check value', () => {
    const data = new TextEncoder().encode('123456789');
    assert.equal(crc32Update(0, data), 0xcbf43926);
  });

  it('can be fed in pieces', () => {
    const data = new TextEncoder().encode('hello disc world');
    const whole = crc32Update(0, data);
    const split = crc32Update(crc32Update(0, data.subarray(0, 5)), data.subarray(5));
    assert.equal(split, whole);
  });
});

describe('sortDiscs', () => {
  it('puts Disc 2 after Disc 1 and compares numbers as numbers', () => {
    const names = [
      'Metal Gear Solid (Disc 2).chd',
      'Metal Gear Solid (Disc 10).chd',
      'Metal Gear Solid (Disc 1).chd'
    ];
    const sorted = sortDiscs(names.map((name) => ({ name }))).map((d) => d.name);
    assert.deepEqual(sorted, [
      'Metal Gear Solid (Disc 1).chd',
      'Metal Gear Solid (Disc 2).chd',
      'Metal Gear Solid (Disc 10).chd'
    ]);
  });
});

describe('uniqueEntryNames', () => {
  it('strips path separators and leading dots', () => {
    assert.deepEqual(uniqueEntryNames(['a/b.chd', '..hidden.chd']), ['a_b.chd', 'hidden.chd']);
  });

  it('numbers duplicates before the extension', () => {
    assert.deepEqual(uniqueEntryNames(['Disc.chd', 'disc.chd', 'DISC.chd']), [
      'Disc.chd',
      'disc (2).chd',
      'DISC (3).chd'
    ]);
  });
});

describe('playlist text and titles', () => {
  it('lists the discs one per line in order', () => {
    assert.equal(makeM3u(['A (Disc 1).chd', 'A (Disc 2).chd']), 'A (Disc 1).chd\nA (Disc 2).chd\n');
  });

  it('drops the extension and disc tag from the set title', () => {
    assert.equal(discSetTitle('Metal Gear Solid (Disc 1).chd'), 'Metal Gear Solid');
    assert.equal(discSetTitle('Final Fantasy VII [Disc 2] (USA).bin'), 'Final Fantasy VII');
    assert.equal(discSetTitle('Crash Bandicoot.chd'), 'Crash Bandicoot');
  });
});

describe('buildDiscSet', () => {
  it('builds a zip holding the discs and a playlist in disc order', async () => {
    const disc2 = fakeDisc('Metal Gear Solid (Disc 2).chd', 'second disc bytes');
    const disc1 = fakeDisc('Metal Gear Solid (Disc 1).chd', 'first disc bytes');
    const { file, name } = await buildDiscSet([disc2, disc1]);

    assert.equal(name, 'Metal Gear Solid.zip');
    assert.equal(file.name, 'Metal Gear Solid.zip');
    const entries = await readStoredZip(file);
    assert.deepEqual([...entries.keys()].sort(), [
      'Metal Gear Solid (Disc 1).chd',
      'Metal Gear Solid (Disc 2).chd',
      'Metal Gear Solid.m3u'
    ]);
    assert.equal(entries.get('Metal Gear Solid (Disc 1).chd'), 'first disc bytes');
    assert.equal(entries.get('Metal Gear Solid (Disc 2).chd'), 'second disc bytes');
    assert.equal(
      entries.get('Metal Gear Solid.m3u'),
      'Metal Gear Solid (Disc 1).chd\nMetal Gear Solid (Disc 2).chd\n'
    );
  });

  it('rejects a single disc', async () => {
    await assert.rejects(buildDiscSet([fakeDisc('Game (Disc 1).chd', 'x')]), /two or more/);
  });

  it('rejects files that are not disc images', async () => {
    await assert.rejects(
      buildDiscSet([fakeDisc('Game (Disc 1).chd', 'x'), fakeDisc('Game.cue', 'x')]),
      /disc images/
    );
  });

  it('rejects more discs than a set holds', async () => {
    const discs = Array.from({ length: 7 }, (_, i) => fakeDisc(`G (Disc ${i + 1}).chd`, 'x'));
    await assert.rejects(buildDiscSet(discs), /up to 6/);
  });
});
