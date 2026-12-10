// Layout that must be settled before the first paint, or kept out of sight until
// it is, so the page does not move when its scripts run (Core Web Vitals CLS).
// Source-level checks: no browser, no layout engine.
//   • Accordion: a head script marks the view the player last chose, so controls
//     for other views are hidden at once; loading-status hints stay out of flow so
//     the controls row does not re-wrap when a sound finishes loading.
//   • Emulator consoles: the static fallback stays invisible until launch.js has
//     rendered the real card, with a CSS timer as the safety net.
//   • DOS: the hidden attribute beats display rules, and the sections below the
//     catalog stay invisible until the catalog exists.
//   • badapple, strings, StepMania: reserve the space a late-arriving piece fills.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');

const PREFS_KEY = 'play.accordion.prefs.v1';

function earlyScriptBody() {
  const html = read('play/accordion/index.html');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const body = scripts.find((s) => s.includes(PREFS_KEY));
  assert.ok(body, 'accordion index.html has the early view script');
  return body;
}

function kindAfterScript(stored) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'https://joeheyming.github.io/play/accordion/',
    runScripts: 'outside-only'
  });
  const { window } = dom;
  if (stored !== undefined) window.localStorage.setItem(PREFS_KEY, stored);
  window.eval(earlyScriptBody());
  return window.document.documentElement.getAttribute('data-acc-kind');
}

describe('accordion early view kind', () => {
  it('defaults to stradella when nothing is saved', () => {
    assert.equal(kindAfterScript(undefined), 'stradella');
  });

  it('follows the saved view prefix', () => {
    assert.equal(kindAfterScript(JSON.stringify({ view: 'piano' })), 'piano');
    assert.equal(kindAfterScript(JSON.stringify({ view: 'chromatic-B-h' })), 'chromatic');
    assert.equal(kindAfterScript(JSON.stringify({ view: 'diatonic-v' })), 'diatonic');
    assert.equal(kindAfterScript(JSON.stringify({ view: 'stradella-eastern-v' })), 'stradella');
  });

  it('falls back to stradella for unknown or broken prefs', () => {
    assert.equal(kindAfterScript(JSON.stringify({ view: 'nope-h' })), 'stradella');
    assert.equal(kindAfterScript(JSON.stringify({ view: 42 })), 'stradella');
    assert.equal(kindAfterScript('{not json'), 'stradella');
  });

  it('is applied by CSS to every kind and accordion.js keeps it in step', () => {
    const css = read('play/accordion/styles/shared.css');
    for (const kind of ['stradella', 'piano', 'chromatic', 'diatonic']) {
      assert.match(
        css,
        new RegExp(`html\\[data-acc-kind='${kind}'\\] \\.control\\[data-only-for\\]`),
        `shared.css hides other-view controls for ${kind}`
      );
    }
    const js = read('play/accordion/accordion.js');
    assert.match(js, /setAttribute\('data-acc-kind', cfg\.kind\)/);
  });
});

describe('play status hints stay out of flow', () => {
  const css = read('play/styles/chrome.css');

  it('takes live status hints out of the controls row', () => {
    assert.match(
      css,
      /\.control > \.hint\[aria-live\],\s*\.control > \.hint\[role='status'\]\s*\{/
    );
    const rule = css.match(
      /\.control > \.hint\[aria-live\],\s*\.control > \.hint\[role='status'\]\s*\{([^}]*)\}/
    )[1];
    assert.match(rule, /position:\s*absolute/);
  });

  it('keeps static inline hints like "(space)" in flow', () => {
    assert.doesNotMatch(css, /\.control > \.hint\s*\{/);
  });

  it('is the markup every play page with a status hint relies on', () => {
    for (const page of ['accordion', 'piano', 'strings', 'mallets', 'drums']) {
      const html = read(`play/${page}/index.html`);
      assert.match(html, /class="hint" id="[a-z-]+status"[^>]*aria-live="polite"/, page);
    }
  });
});

describe('emulator console lander stays invisible until it is rendered', () => {
  const src = read('emulator/launch.js');
  const css = read('emulator/emulator.css');

  it('launch.js marks console pages pending while <head> parses', () => {
    assert.match(src, /getEmulatorConsoleIdFromPathname\?\.\(window\.location\.pathname\)/);
    assert.match(src, /classList\.add\('emu-pending'\)/);
  });

  it('launch.js ends the pending state at the first render into the boot card', () => {
    assert.match(src, /new MutationObserver\(/);
    assert.match(
      src,
      /observer\.disconnect\(\);\s*document\.documentElement\.classList\.remove\('emu-pending'\)/
    );
    assert.match(src, /\.observe\(pendingCard, \{ childList: true \}\)/);
  });

  it('emulator.css hides the fallback but reserves its space', () => {
    const rule = css.match(/html\.emu-pending #boot\s*\{([^}]*)\}/);
    assert.ok(rule, 'html.emu-pending #boot rule exists');
    assert.match(rule[1], /visibility:\s*hidden/);
    assert.doesNotMatch(rule[1], /display:\s*none/);
  });

  it('emulator.css reveals the page by itself if scripts never finish', () => {
    const rule = css.match(/html\.emu-pending #boot\s*\{([^}]*)\}/)[1];
    const delay = rule.match(/animation:\s*emu-boot-reveal\s+0s\s+([\d.]+)s\s+forwards/);
    assert.ok(delay, 'reveal animation is wired up');
    assert.ok(Number(delay[1]) <= 3, 'safety net shows the page within 3 seconds');
    assert.match(css, /@keyframes emu-boot-reveal\s*\{\s*to\s*\{\s*visibility:\s*visible;/);
  });

  it('never touches the hub, which is not a console page', () => {
    assert.doesNotMatch(src, /classList\.add\('emu-pending'\)[\s\S]{0,40}else/);
  });
});

describe('DOS launcher', () => {
  const css = read('dos/index.css');
  const js = read('dos/index.js');

  it('lets the hidden attribute beat the display rules', () => {
    assert.match(css, /\n\[hidden\]\s*\{\s*display:\s*none\s*!important;/);
  });

  it('keeps the sections below the catalog invisible until it exists', () => {
    const rule = css.match(/\.launcher:not\(\[data-ready\]\) > details\s*\{([^}]*)\}/);
    assert.ok(rule, 'launcher gate rule exists');
    assert.match(rule[1], /visibility:\s*hidden/);
    const delay = rule[1].match(/animation:\s*dos-reveal\s+0s\s+([\d.]+)s\s+forwards/);
    assert.ok(delay && Number(delay[1]) <= 3, 'reveals on its own within 3 seconds');
    assert.match(css, /@keyframes dos-reveal\s*\{\s*to\s*\{\s*visibility:\s*visible;/);
  });

  it('index.js marks the launcher ready once the first render settles', () => {
    assert.match(js, /renderAll\(\)\.finally\(\(\) => \{\s*els\.launcher\.dataset\.ready = '';/);
  });

  it('keeps the catalog and extra sections inside the launcher section', () => {
    const html = read('dos/index.html');
    const dom = new JSDOM(html);
    const launcher = dom.window.document.getElementById('launcher');
    assert.ok(launcher);
    assert.equal(launcher.querySelectorAll(':scope > details').length, 2);
    assert.ok(launcher.querySelector('#catalog'));
  });
});

describe('badapple stage', () => {
  it('sizes every renderer in CSS before the script fits it', () => {
    const html = read('badapple/index.html');
    assert.match(html, /container-type:\s*size;/);
    const rule = html.match(
      /#frame-canvas,\s*#frame-html,\s*#frame-css\s*\{\s*width:\s*min\(100cqw, 133\.3333cqh\);\s*height:\s*auto;\s*aspect-ratio:\s*4 \/ 3;/
    );
    assert.ok(rule, 'renderers start at the largest 4:3 rect that fits the stage');
  });

  it('matches the grid aspect fitFrame() uses', () => {
    const html = read('badapple/index.html');
    const cols = Number(html.match(/const FRAME_COLS = (\d+);/)[1]);
    const rows = Number(html.match(/const FRAME_ROWS = (\d+);/)[1]);
    const char = Number(html.match(/const CHAR_ASPECT = ([\d.]+);/)[1]);
    assert.equal((cols * char) / rows, 4 / 3);
  });
});

describe('strings fretboard', () => {
  it('reserves the six-string neck on desktop until the grid mounts', () => {
    const css = read('play/strings/fretboard.css');
    const block = css.match(
      /@media \(min-width: 641px\) and \(min-height: 541px\) \{\s*\.fretboard:not\(:has\(> \.fretboard-grid\)\) \{([^}]*)\}/
    );
    assert.ok(block, 'reservation rule exists and is desktop-only');
    assert.match(
      block[1],
      /var\(--fretboard-pad-top\) \+ var\(--fretboard-pad-bottom\) \+ 6 \* clamp\(34px, 5vw, 46px\)/
    );
  });
});

describe('StepMania popular list', () => {
  it('holds its place until the request settles, then gives it back', () => {
    const css = read('stepmania/css/screen.css');
    const rule = css.match(/\.sm-home-popular\[hidden\]:not\(\[data-settled\]\)\s*\{([^}]*)\}/);
    assert.ok(rule, 'placeholder rule exists');
    assert.match(rule[1], /display:\s*block/);
    assert.match(rule[1], /visibility:\s*hidden/);
    assert.match(rule[1], /min-height:/);
  });

  it('homeScreen.js settles the section on success, empty and failure', () => {
    const js = read('stepmania/js/homeScreen.js');
    const settles = js.match(/section\.dataset\.settled = '';/g) || [];
    assert.equal(settles.length, 2, 'paintPopular and the catch path both settle it');
  });

  it('keeps the popular section ahead of browse and recent', () => {
    const html = read('stepmania/index.html');
    const popular = html.indexOf('id="sm-home-popular"');
    assert.ok(popular > 0);
    assert.ok(popular < html.indexOf('sm-home-lists'), 'popular still leads the home screen');
  });

  it('marks #sm-micro as is-home in initial HTML and does not reserve a box for hidden difficulty-selector', () => {
    const html = read('stepmania/index.html');
    assert.match(html, /id="sm-micro"\s+class="[^"]*\bis-home\b/);
    const css = read('stepmania/css/screen.css');
    assert.doesNotMatch(css, /difficulty-selector:not\(:defined\)/);
  });
});

describe('DOOM flavor picker', () => {
  it('mounts flavor cards immediately after #flavorPicker before #flavorPickerSwitcher parses', () => {
    const html = read('doom/index.html');
    const pickerEnd = html.indexOf('</section>', html.indexOf('id="flavorPicker"'));
    const mountCall = html.indexOf('DoomFlavors.mount(document)', pickerEnd);
    const switcher = html.indexOf('id="flavorPickerSwitcher"');
    assert.ok(pickerEnd > 0 && mountCall > pickerEnd && mountCall < switcher);
  });
});

describe('emulator late single-thread notice', () => {
  it('does not grow .boot-card-header when the notice arrives after first paint', () => {
    const js = read('emulator/launch.js');
    const fn = js.match(/function ensureSingleThreadNotice\(\)\s*\{[\s\S]*?\n {2}\}/);
    assert.ok(fn, 'ensureSingleThreadNotice exists');
    assert.match(fn[0], /bootCard\.querySelector\('\.controls-panel'\)/);
  });
});
