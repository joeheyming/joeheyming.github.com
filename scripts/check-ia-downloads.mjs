#!/usr/bin/env node
// Check that the Internet Archive files the emulator plays are downloadable.
//
// check-ia-collections.sh only proves the item's metadata answers. A file can
// still answer 401 "Authorization Required" on its download host, which is
// what the ROM browser and the player hit. This script requests one real file
// per console (plus each BIOS URL) and reports the status it gets after
// redirects. It is a manual dev check: network access, not part of npm test.
//
// Usage:
//   node scripts/check-ia-downloads.mjs                       # every console
//   node scripts/check-ia-downloads.mjs --console saturn      # one console
//   node scripts/check-ia-downloads.mjs --item <id> [--ext .chd]
//                                                             # probe a candidate item
//
// Exits 1 when any checked URL does not answer 200 or 206.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'songs-catalog/0.1 (joeheyming.github.io emulator URL check; dev only)';
const OK_STATUSES = new Set([200, 206]);

/** @returns {Record<string, Record<string, unknown>>} */
function loadConsoles() {
  const src = readFileSync(resolve(REPO_ROOT, 'emulator/consoles.js'), 'utf8');
  const stub = { location: { pathname: '/emulator/', search: '', hash: '' } };
  vm.runInNewContext(src, { window: stub, console, location: stub.location });
  const consoles = stub.EMULATOR_CONSOLES;
  if (!consoles) throw new Error('consoles.js did not publish window.EMULATOR_CONSOLES');
  return consoles;
}

/**
 * @param {string} url
 * @returns {Promise<number | string>} HTTP status after redirects, or an error label
 */
async function probe(url) {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-0', 'User-Agent': UA },
      redirect: 'follow',
      signal: AbortSignal.timeout(40000),
    });
    res.body?.cancel();
    return res.status;
  } catch (err) {
    return `error: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/**
 * @param {string} item
 * @returns {Promise<{ name: string }[]>}
 */
async function listFiles(item) {
  const res = await fetch(`https://archive.org/metadata/${item}/files`, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(40000),
  });
  if (!res.ok) throw new Error(`metadata HTTP ${res.status}`);
  const body = /** @type {{ result?: { name: string }[] }} */ (await res.json());
  return body.result || [];
}

/**
 * Same default the ROM browser uses (emulator/internet-archive.js): the
 * console's iaFileExtensions, else .zip.
 * @param {Record<string, unknown>} cfg
 * @returns {string[]}
 */
function listingExtensions(cfg) {
  const exts = Array.isArray(cfg.iaFileExtensions) ? cfg.iaFileExtensions : [];
  return exts.length ? exts.map((e) => String(e).toLowerCase()) : ['.zip'];
}

/**
 * @param {string} baseUrl
 * @returns {string | null}
 */
function itemFromBase(baseUrl) {
  const m = /archive\.org\/download\/([^/?#]+)/.exec(baseUrl);
  return m ? decodeURIComponent(m[1]) : null;
}

/**
 * @param {string} item
 * @param {string[]} exts
 * @returns {Promise<string | null>} a download URL for one matching file
 */
async function sampleUrl(item, exts) {
  const files = await listFiles(item);
  const hit = files.find((f) => exts.some((ext) => f.name.toLowerCase().endsWith(ext)));
  if (!hit) return null;
  const path = hit.name.split('/').map(encodeURIComponent).join('/');
  return `https://archive.org/download/${item}/${path}`;
}

/**
 * @param {string} label
 * @param {string} url
 * @returns {Promise<boolean>}
 */
async function report(label, url) {
  const status = await probe(url);
  const ok = typeof status === 'number' && OK_STATUSES.has(status);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${String(status).padEnd(6)} ${label}  ${url}`);
  return ok;
}

async function probeItem(item, extOverride) {
  const files = await listFiles(item);
  const exts = extOverride ? [extOverride.toLowerCase()] : ['.chd', '.iso', '.bin', '.cue', '.zip', '.7z'];
  const matches = files.filter((f) => exts.some((ext) => f.name.toLowerCase().endsWith(ext)));
  console.log(`item ${item}: ${files.length} files, ${matches.length} match ${exts.join(' ')}`);
  const sample = matches.slice(0, 3);
  let allOk = sample.length > 0;
  for (const f of sample) {
    const path = f.name.split('/').map(encodeURIComponent).join('/');
    const url = `https://archive.org/download/${item}/${path}`;
    allOk = (await report(f.name, url)) && allOk;
  }
  if (!sample.length) console.log('no matching files');
  return allOk;
}

async function checkConsoles(onlyId) {
  const consoles = loadConsoles();
  let allOk = true;
  for (const [id, cfg] of Object.entries(consoles)) {
    if (onlyId && id !== onlyId) continue;
    const base = typeof cfg.iaBaseUrl === 'string' ? cfg.iaBaseUrl : '';
    if (base) {
      const item = itemFromBase(base);
      const exts = listingExtensions(cfg);
      if (!item) {
        console.log(`FAIL no item id in iaBaseUrl for ${id}: ${base}`);
        allOk = false;
      } else {
        try {
          const url = await sampleUrl(item, exts);
          if (!url) {
            console.log(`FAIL no ${exts.join('/')} file in ${item} (${id})`);
            allOk = false;
          } else {
            allOk = (await report(`${id} ROM`, url)) && allOk;
          }
        } catch (err) {
          console.log(`FAIL ${id} ROM listing: ${err instanceof Error ? err.message : err}`);
          allOk = false;
        }
      }
    }
    if (typeof cfg.biosIaBaseUrl === 'string' && cfg.biosIaBaseUrl) {
      allOk = (await report(`${id} BIOS`, cfg.biosIaBaseUrl)) && allOk;
    }
  }
  return allOk;
}

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const item = argValue('--item');
  const ok = item
    ? await probeItem(item, argValue('--ext'))
    : await checkConsoles(argValue('--console'));
  console.log(ok ? '\nall checked URLs answered 200/206' : '\nsome URLs failed');
  process.exitCode = ok ? 0 : 1;
}

main();
