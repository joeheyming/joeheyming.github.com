import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import * as inpModule from '../shared/inp.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadAppFilter() {
  const dom = new JSDOM(
    `<!doctype html>
      <input id="filter">
      <div id="apps">
        <a data-filterable="true">Doom</a>
        <a data-filterable="true">Calculator</a>
      </div>`,
    { runScripts: 'outside-only', url: 'https://joeheyming.github.io/' }
  );

  class FakeXMLHttpRequest {
    open() {}

    send() {
      this.status = 200;
      this.responseText = '[]';
    }
  }

  dom.window.XMLHttpRequest = FakeXMLHttpRequest;
  dom.window.eval(readFileSync(path.join(ROOT, 'app.js'), 'utf8'));
  return dom;
}

test('AppFilter defers per-keystroke DOM filtering', async () => {
  const dom = loadAppFilter();
  const { document, Event } = dom.window;
  const input = document.getElementById('filter');
  const items = document.querySelectorAll('[data-filterable="true"]');
  const controller = dom.window.AppFilter.create({
    container: document.getElementById('apps'),
    filterInput: input
  });
  controller.bindKeyboardShortcuts();

  input.value = 'doom';
  input.dispatchEvent(new Event('input', { bubbles: true }));

  assert.equal(items[1].style.display, '');
  await delay(150);
  assert.equal(items[0].style.display, '');
  assert.equal(items[1].style.display, 'none');
  dom.window.close();
});

test('AppFilter reset cancels a pending stale query', async () => {
  const dom = loadAppFilter();
  const { document, Event } = dom.window;
  const input = document.getElementById('filter');
  const items = document.querySelectorAll('[data-filterable="true"]');
  const controller = dom.window.AppFilter.create({
    container: document.getElementById('apps'),
    filterInput: input
  });
  controller.bindKeyboardShortcuts();

  input.value = 'doom';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  controller.reset();

  await delay(150);
  assert.equal(input.value, '');
  assert.equal(items[0].style.display, '');
  assert.equal(items[1].style.display, '');
  dom.window.close();
});

test('Notepad autosave waits for idle typing and flushes on pagehide', async () => {
  const dom = new JSDOM('<!doctype html>', {
    runScripts: 'outside-only',
    url: 'https://joeheyming.github.io/notepad/'
  });
  const source = readFileSync(path.join(ROOT, 'notepad/notepad.js'), 'utf8');
  const classSource = source.split('// Initialize the rich notepad')[0];
  dom.window.eval(`${classSource}\nwindow.RichNotepadForTest = RichNotepad;`);

  const writes = [];
  Object.defineProperty(dom.window, 'localStorage', {
    value: {
      setItem(key, value) {
        writes.push([key, value]);
      }
    }
  });

  let onTextChange;
  const notepad = Object.create(dom.window.RichNotepadForTest.prototype);
  notepad.autoSaveTimer = null;
  notepad.autoSaveDirty = false;
  notepad.quill = {
    getContents: () => ({ ops: [{ insert: 'hello\n' }] }),
    on(type, listener) {
      if (type === 'text-change') onTextChange = listener;
    }
  };

  notepad.setupAutoSave();
  onTextChange();
  assert.equal(writes.length, 0);

  await delay(780);
  assert.equal(writes.length, 1);

  onTextChange();
  dom.window.dispatchEvent(new dom.window.Event('pagehide'));
  assert.equal(writes.length, 2);
  dom.window.close();
});

// analytics.js loads /shared/inp.js with a dynamic import. jsdom cannot
// resolve that, so the test routes it to the real module file.
async function loadInpPage(url) {
  const dom = new JSDOM('<!doctype html><button id="submit">Submit</button>', {
    runScripts: 'outside-only',
    url
  });
  const observers = [];

  class FakePerformanceObserver {
    constructor(callback) {
      this.callback = callback;
      this.records = [];
      observers.push(this);
    }

    observe() {}

    takeRecords() {
      const records = this.records;
      this.records = [];
      return records;
    }
  }

  dom.window.PerformanceObserver = FakePerformanceObserver;
  dom.window.__appImport = (spec) =>
    spec === '/shared/inp.js' ? Promise.resolve(inpModule) : Promise.reject(new Error(spec));
  const analytics = readFileSync(path.join(ROOT, 'analytics.js'), 'utf8').replace(
    "import('/shared/inp.js')",
    'window.__appImport("/shared/inp.js")'
  );
  dom.window.eval(analytics);
  await delay(0);
  return { dom, observers };
}

function deliverInp(observer, entry) {
  observer.records.push(entry);
  observer.callback({ getEntries: () => observer.records.splice(0) });
}

function reportedInp(dom) {
  return dom.window.dataLayer
    .map((args) => Array.from(args))
    .filter((args) => args[0] === 'event' && args[1] === 'web_vital_inp');
}

test('analytics reports the slowest buffered interaction on pagehide', async () => {
  const { dom, observers } = await loadInpPage('https://joeheyming.github.io/wordle-finder/');

  assert.equal(observers.length, 1);
  const submit = dom.window.document.getElementById('submit');
  deliverInp(observers[0], {
    interactionId: 1,
    duration: 287,
    name: 'click',
    target: submit
  });
  submit.remove();
  dom.window.dispatchEvent(new dom.window.Event('pagehide'));

  const [inpEvent] = reportedInp(dom);
  assert.ok(inpEvent);
  assert.equal(inpEvent[2].event_category, 'Web Vitals');
  assert.equal(inpEvent[2].event_label, 'click button#submit');
  assert.equal(inpEvent[2].value, 287);
  assert.equal(inpEvent[2].page_path, '/wordle-finder/');
  dom.window.close();
});

test('analytics names a click whose target was removed before Event Timing', async () => {
  const { dom, observers } = await loadInpPage('https://joeheyming.github.io/wordle-finder/');
  const submit = dom.window.document.getElementById('submit');
  const event = new dom.window.MouseEvent('click', { bubbles: true, composed: true });
  submit.dispatchEvent(event);
  deliverInp(observers[0], {
    interactionId: 1,
    duration: 640,
    name: 'click',
    startTime: event.timeStamp,
    target: null
  });
  dom.window.dispatchEvent(new dom.window.Event('pagehide'));

  const [inpEvent] = reportedInp(dom);
  assert.equal(inpEvent[2].event_label, 'click button#submit');
  assert.equal(inpEvent[2].value, 640);
  dom.window.close();
});

test('analytics names the control inside a shadow root', async () => {
  const { dom, observers } = await loadInpPage('https://joeheyming.github.io/stepmania/');
  const host = dom.window.document.createElement('loading-overlay');
  host.id = 'loading-overlay';
  dom.window.document.body.appendChild(host);
  const button = dom.window.document.createElement('button');
  button.id = 'play-btn';
  host.attachShadow({ mode: 'open' }).appendChild(button);
  const event = new dom.window.MouseEvent('click', { bubbles: true, composed: true });
  button.dispatchEvent(event);
  deliverInp(observers[0], {
    interactionId: 1,
    duration: 420,
    name: 'click',
    startTime: event.timeStamp,
    target: host
  });
  dom.window.dispatchEvent(new dom.window.Event('pagehide'));

  const [inpEvent] = reportedInp(dom);
  assert.equal(inpEvent[2].event_label, 'click loading-overlay#loading-overlay button#play-btn');
  dom.window.close();
});

test('analytics caps a multi-day interaction and records the page path', async () => {
  const { dom, observers } = await loadInpPage('https://joeheyming.github.io/doom');
  const submit = dom.window.document.getElementById('submit');
  deliverInp(observers[0], {
    interactionId: 1,
    duration: 444570536,
    name: 'pointerup',
    target: submit
  });
  dom.window.dispatchEvent(new dom.window.Event('pagehide'));

  const [inpEvent] = reportedInp(dom);
  assert.equal(inpEvent[2].event_label, 'pointerup button#submit');
  assert.equal(inpEvent[2].value, 10000);
  assert.equal(inpEvent[2].page_path, '/doom/');
  dom.window.close();
});

test('analytics splits the worst interaction into input, processing, and presentation', async () => {
  const { dom, observers } = await loadInpPage('https://joeheyming.github.io/doom/');
  const submit = dom.window.document.getElementById('submit');
  deliverInp(observers[0], {
    interactionId: 1,
    duration: 287,
    name: 'click',
    startTime: 100,
    processingStart: 130,
    processingEnd: 180,
    target: submit
  });
  dom.window.dispatchEvent(new dom.window.Event('pagehide'));

  const [inpEvent] = reportedInp(dom);
  assert.equal(inpEvent[2].value, 287);
  assert.equal(inpEvent[2].input_delay_ms, 30);
  assert.equal(inpEvent[2].processing_ms, 50);
  assert.equal(inpEvent[2].presentation_delay_ms, 207);
  dom.window.close();
});

test('analytics omits the INP split when Event Timing lacks processing timestamps', async () => {
  const { dom, observers } = await loadInpPage('https://joeheyming.github.io/doom/');
  const submit = dom.window.document.getElementById('submit');
  deliverInp(observers[0], {
    interactionId: 1,
    duration: 300,
    name: 'click',
    startTime: 100,
    target: submit
  });
  dom.window.dispatchEvent(new dom.window.Event('pagehide'));

  const [inpEvent] = reportedInp(dom);
  assert.equal(inpEvent[2].value, 300);
  assert.equal('input_delay_ms' in inpEvent[2], false);
  assert.equal('processing_ms' in inpEvent[2], false);
  assert.equal('presentation_delay_ms' in inpEvent[2], false);
  dom.window.close();
});

test('INP debug loads the pinned web-vitals build only behind ?inp-debug', async () => {
  const analyticsSrc = readFileSync(path.join(ROOT, 'analytics.js'), 'utf8');
  assert.match(
    analyticsSrc,
    /if \(new URLSearchParams\(window\.location\.search\)\.has\('inp-debug'\)\)/
  );
  assert.match(analyticsSrc, /import\('\/shared\/inp-debug\.js'\)/);

  const debugSrc = readFileSync(path.join(ROOT, 'shared/inp-debug.js'), 'utf8');
  assert.match(debugSrc, /web-vitals@6\.2\.3\/dist\/web-vitals\.attribution\.iife\.js/);
  assert.doesNotMatch(debugSrc, /web-vitals@latest/);

  const { dom } = await loadInpPage('https://joeheyming.github.io/doom/');
  assert.equal(dom.window.webVitals, undefined);
  dom.window.close();
});

test('INP observer lives in shared/inp.js, not the synchronous analytics head', () => {
  const analyticsSrc = readFileSync(path.join(ROOT, 'analytics.js'), 'utf8');
  assert.doesNotMatch(analyticsSrc, /new PerformanceObserver/);
  assert.match(analyticsSrc, /import\('\/shared\/inp\.js'\)/);
  const inpSrc = readFileSync(path.join(ROOT, 'shared/inp.js'), 'utf8');
  assert.match(inpSrc, /type: 'event', buffered: true, durationThreshold: 40/);
});

test('Emulator ROM clicks do not wait on the play counter', () => {
  const roms = readFileSync(path.join(ROOT, 'emulator/rom-browser.js'), 'utf8');
  const loadRomStart = roms.indexOf('async loadRom(rom)');
  const loadRom = roms.slice(loadRomStart, roms.indexOf('contentArea.innerHTML', loadRomStart));
  assert.doesNotMatch(loadRom, /await[^;]*enable\('play-counts'\)/);

  const launch = readFileSync(path.join(ROOT, 'emulator/launch.js'), 'utf8');
  const launchStart = launch.indexOf('window.launchEmulator = async function');
  const tracking = launch.slice(launchStart, launch.indexOf('wasmSupported()', launchStart));
  assert.doesNotMatch(tracking, /await[^;]*enable\('play-counts'\)/);
});

test('Doom caps catch-up work in its browser main loop', () => {
  const source = readFileSync(path.join(ROOT, 'doom/uzdoom-loader-engine.js'), 'utf8');
  assert.match(source, /vid_maxfps 60/);
  assert.match(source, /cl_capfps 1/);
});

test('Doom does not parse the engine while the flavor picker is idle', () => {
  const loader = readFileSync(path.join(ROOT, 'doom/engine.js'), 'utf8');
  assert.match(loader, /export const ensureEngine = once\(/);
  assert.doesNotMatch(loader, /DOMContentLoaded/);

  const flavors = readFileSync(path.join(ROOT, 'doom/flavors.js'), 'utf8');
  assert.doesNotMatch(flavors, /Preparing engine/);
  assert.doesNotMatch(flavors, /btn\.disabled = true/);

  const launch = readFileSync(path.join(ROOT, 'doom/uzdoom-loader.js'), 'utf8');
  const clickStart = launch.indexOf('async function launchEngine()');
  assert.ok(clickStart > 0, 'uzdoom-loader.js defines launchEngine');
  assert.match(launch, /\$\('launchBtn'\)\.addEventListener\('click', launchEngine\)/);
  assert.match(launch, /await launchEngine\(\)/, 'UZDoomLoader.launch calls launchEngine directly');
  assert.doesNotMatch(launch, /\$\('launchBtn'\)\.click\(\)/);
  const click = launch.slice(clickStart, launch.indexOf('setInterval(', clickStart));
  assert.ok(click.indexOf('await window.afterNextPaint()') < click.indexOf('mountDoomChat()'));
  assert.ok(click.indexOf('mountDoomChat()') < click.indexOf('ensureEngine()'));
  assert.ok(click.indexOf('ensureEngine()') < click.indexOf('bootEngine()'));
  assert.doesNotMatch(click, /await window\.yieldToMain\(\)/);
});

test('StepMania paints interaction feedback before heavy continuations', () => {
  const browserSource = readFileSync(path.join(ROOT, 'stepmania/js/zenius-browser.js'), 'utf8');
  const showBrowserStart = browserSource.indexOf('async showBrowser()');
  const showBrowser = browserSource.slice(
    showBrowserStart,
    browserSource.indexOf('\n  hideBrowser()', showBrowserStart)
  );
  assert.ok(
    showBrowser.indexOf('await window.afterNextPaint()') <
      showBrowser.indexOf('renderRecentChips()')
  );
  assert.doesNotMatch(showBrowser, /await window\.yieldToMain\(\)/);

  const controllerSource = readFileSync(
    path.join(ROOT, 'stepmania/js/mainPageController.js'),
    'utf8'
  );
  const startPlayingStart = controllerSource.indexOf('async startPlaying()');
  const startPlaying = controllerSource.slice(
    startPlayingStart,
    controllerSource.indexOf('\n  getDifficultyShortCode', startPlayingStart)
  );
  assert.ok(
    startPlaying.indexOf('LoadingOverlay.hide()') <
      startPlaying.indexOf('await window.afterNextPaint()')
  );
  assert.ok(
    startPlaying.indexOf('await window.afterNextPaint()') < startPlaying.indexOf('resetGame()')
  );
  assert.doesNotMatch(startPlaying, /await window\.yieldToMain\(\)/);

  const menu = readFileSync(path.join(ROOT, 'stepmania/js/main.js'), 'utf8');
  const play = menu.indexOf('onPlayZenius:');
  const playHandler = menu.slice(play, menu.indexOf('});', play));
  assert.ok(playHandler.indexOf('showHomeStatus(') < playHandler.indexOf('afterPaint()'));
  assert.ok(playHandler.indexOf('afterPaint()') < playHandler.indexOf('ensurePlay()'));

  const library = readFileSync(path.join(ROOT, 'stepmania/js/zenius-browser.js'), 'utf8');
  const loadStart = library.indexOf('async loadContent(path)');
  const load = library.slice(loadStart, library.indexOf('async fetchZeniusContent', loadStart));
  assert.ok(load.indexOf("showLoading('Loading content...')") < load.indexOf('afterNextPaint()'));
  assert.ok(load.indexOf('afterNextPaint()') < load.indexOf('fetchZeniusContent'));

  const searchStart = library.indexOf('async runZeniusSearch()');
  const search = library.slice(
    searchStart,
    library.indexOf('reapplyCurrentListSort()', searchStart)
  );
  assert.ok(search.indexOf("showLoading('Searching…')") < search.indexOf('afterNextPaint()'));
  assert.ok(search.indexOf('afterNextPaint()') < search.indexOf('ensureProxy()'));

  const playEngine = readFileSync(path.join(ROOT, 'stepmania/js/play.js'), 'utf8');
  const bootStart = playEngine.indexOf(
    "const { startStepmania } = await loadModule('stepmania.js');"
  );
  const boot = playEngine.slice(
    bootStart,
    playEngine.indexOf('return startMainPageController()', bootStart)
  );
  const controllerAt = boot.indexOf("loadModule('mainPageController.js')");
  const startAt = boot.indexOf('startStepmania()');
  assert.ok(boot.indexOf('await yieldForInput()') < controllerAt);
  assert.ok(boot.indexOf('await yieldForInput()', controllerAt) < startAt);

  const html = readFileSync(path.join(ROOT, 'stepmania/index.html'), 'utf8');
  assert.doesNotMatch(html, /<script[^>]+src=["'][^"']*proxy\.js["']/);
  assert.doesNotMatch(html, /import\s*\{[^}]*mountLiveChat/);
  assert.match(html, /if \(phone\(\)\) return;/);
  assert.match(
    readFileSync(path.join(ROOT, 'stepmania/css/components/zenius-browser.css'), 'utf8'),
    /content-visibility:\s*auto/
  );
});

test('Doom renders at half scale on phones', () => {
  const source = readFileSync(path.join(ROOT, 'doom/uzdoom-loader-engine.js'), 'utf8');
  const mobileStart = source.indexOf("classList.contains('mobile')");
  assert.ok(mobileStart > 0, 'engine binds are gated on the mobile class');
  const mobileBlock = source.slice(mobileStart, source.indexOf('FS.writeFile', mobileStart));
  assert.match(mobileBlock, /vid_scalefactor 0\.5/);
  assert.doesNotMatch(source.slice(0, mobileStart), /vid_scalefactor/);
});

test('Doom flavor card paints Loading before its bookkeeping and prime', () => {
  const source = readFileSync(path.join(ROOT, 'doom/flavor-controller.js'), 'utf8');
  assert.doesNotMatch(source, /function waitForPaint\(/);

  const clickStart = source.indexOf("card.addEventListener('click'");
  const click = source.slice(clickStart, source.indexOf('// Auto-launch path', clickStart));
  const paint = click.indexOf('await window.afterNextPaint()');
  assert.ok(paint > 0, 'card click waits for a paint');
  assert.ok(click.indexOf("classList.add('loading')") < paint);
  assert.ok(paint < click.indexOf('recordDoomClick(flavor)'));
  assert.ok(paint < click.indexOf('pushHistorySilent'));
  assert.ok(paint < click.indexOf('primeFlavor(flavor'));
  assert.doesNotMatch(click, /yieldToMain/);
});

test('Doom hero click paints Loading before its bookkeeping and launch', () => {
  const source = readFileSync(path.join(ROOT, 'doom/flavor-controller.js'), 'utf8');
  const hero = source.indexOf("getElementById('cleanLaunchBtn')");
  const clickStart = source.indexOf("btn.addEventListener('click'", hero);
  const click = source.slice(clickStart, source.indexOf('return ui;', clickStart));
  const paint = click.indexOf('await window.afterNextPaint()');
  assert.ok(paint > 0, 'hero click waits for a paint');
  assert.ok(click.indexOf("btn.textContent = 'Loading…'") < paint);
  assert.ok(paint < click.indexOf('recordDoomClick(flavor)'));
  assert.ok(paint < click.indexOf('UZDoomLoader.launch'));
});

test('afterNextPaint waits for a frame instead of yielding', () => {
  const source = readFileSync(path.join(ROOT, 'analytics.js'), 'utf8');
  assert.match(
    source,
    /window\.afterNextPaint = function afterNextPaint\(\) \{[\s\S]*requestAnimationFrame[\s\S]*setTimeout\(finish, 250\)/
  );
});

test('remote.js caches ancestor styles and skips poorArrowTarget for non-candidates', async () => {
  const buttons = Array.from({ length: 40 }, (_, i) => `<button id="b${i}">B${i}</button>`).join(
    ''
  );
  const dom = new JSDOM(`<!doctype html><body><div id="wrap">${buttons}</div></body>`, {
    url: 'https://joeheyming.github.io/'
  });
  const { window } = dom;
  let styleCalls = 0;
  const origGetComputedStyle = window.getComputedStyle.bind(window);
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.getComputedStyle = (el) => {
    styleCalls += 1;
    return origGetComputedStyle(el);
  };
  const remoteHref = new URL('../remote.js?inp-cache=1', import.meta.url).href;
  await import(remoteHref);

  const els = Array.from(window.document.querySelectorAll('button'));
  els.forEach((el, i) => {
    el.getBoundingClientRect = () => ({
      x: 10,
      y: 10 + i * 50,
      left: 10,
      top: 10 + i * 50,
      width: 80,
      height: 40,
      right: 90,
      bottom: 50 + i * 50,
      toJSON() {
        return {};
      }
    });
  });

  // Focus near the bottom and press ArrowDown: only 1 element is ahead,
  // and shared ancestors (wrap, body, html) should only be styled once.
  els[38].focus();
  styleCalls = 0;
  els[38].dispatchEvent(
    new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
  );
  assert.equal(window.document.activeElement, els[39]);
  // Without ancestor caching + deferred poorArrowTarget, 40 buttons × 4 ancestors + 40 = 200 calls.
  // With caching + deferred poorArrowTarget: 40 buttons + 3 ancestors + 1 candidate = 44 calls.
  assert.ok(styleCalls < 60, `expected < 60 getComputedStyle calls, got ${styleCalls}`);
  window.close();
});

test('nav.js defers populating the app drawer until it is opened', () => {
  const source = readFileSync(path.join(ROOT, 'nav.js'), 'utf8');
  const bootStart = source.indexOf('function boot()');
  const bootEnd = source.indexOf('\n  if (document.readyState', bootStart);
  const bootBody = source.slice(bootStart, bootEnd);
  assert.doesNotMatch(bootBody, /populateDrawer/);
  const openStart = source.indexOf('function openDrawer()');
  const openEnd = source.indexOf('function closeDrawer()', openStart);
  assert.match(source.slice(openStart, openEnd), /ensureDrawerPopulated\(\)/);
});

test('gamepad-keys.js only runs focusIdleControl when a key is pressed', () => {
  const source = readFileSync(path.join(ROOT, 'gamepad-keys.js'), 'utf8');
  assert.match(source, /if \(keys\.size && focusIdleControl\(\)\)/);
});

test('Pac-Man waits for a painted frame before audio/WebGL work on start', () => {
  const source = readFileSync(path.join(ROOT, 'pacman/js/game.js'), 'utf8');
  const yStart = source.indexOf('async yieldForPaint()');
  const yEnd = source.indexOf('async startGame()', yStart);
  const yieldBody = source.slice(yStart, yEnd);
  assert.match(yieldBody, /afterNextPaint/);
  assert.doesNotMatch(yieldBody, /yieldToMain/);

  const startBody = source.slice(yEnd, source.indexOf('pauseGame()', yEnd));
  const yieldAt = startBody.indexOf('await this.yieldForPaint()');
  const dirtyAfterYield = startBody.indexOf('this._staticFrameDirty = true;', yieldAt);
  assert.ok(yieldAt > 0 && dirtyAfterYield > yieldAt);
});

test('Periodic Speller debounces typing and defers heavy modal/export work past paint', () => {
  const indexSrc = readFileSync(path.join(ROOT, 'periodic-speller/index.js'), 'utf8');
  const inputStart = indexSrc.indexOf("input.addEventListener('input'");
  const inputEnd = indexSrc.indexOf("clearBtn.addEventListener('click'", inputStart);
  assert.match(indexSrc.slice(inputStart, inputEnd), /_spellerRender\.schedule\(\)/);

  const tableSrc = readFileSync(path.join(ROOT, 'periodic-speller/periodic-table.js'), 'utf8');
  const clickStart = tableSrc.indexOf("tableBtn.addEventListener('click'");
  const clickEnd = tableSrc.indexOf("closeBtn.addEventListener('click'", clickStart);
  const clickBody = tableSrc.slice(clickStart, clickEnd);
  const paintAt = clickBody.indexOf('await window.afterNextPaint()');
  assert.ok(clickBody.indexOf('modal.hidden = false') < paintAt);
  assert.ok(paintAt < clickBody.indexOf('buildPeriodicGrid()'));

  const exportSrc = readFileSync(path.join(ROOT, 'periodic-speller/export.js'), 'utf8');
  const exportStart = exportSrc.indexOf('export async function exportPNG()');
  const exportBody = exportSrc.slice(exportStart);
  assert.ok(
    exportBody.indexOf('await window.afterNextPaint()') < exportBody.indexOf('renderToCanvas()')
  );
});

test('Wordle Finder waits for next paint before running the entropy solver', () => {
  const source = readFileSync(path.join(ROOT, 'wordle-finder/index.js'), 'utf8');
  const guessStart = source.indexOf('async function guess(event)');
  const guessEnd = source.indexOf('function resetScorer()', guessStart);
  const guessBody = source.slice(guessStart, guessEnd);
  assert.match(guessBody, /await window\.afterNextPaint\(\)/);
  assert.doesNotMatch(guessBody, /yieldToMain/);
});

test('Emulator game switcher and rom-browser avoid synchronous INP spikes', () => {
  const launchSrc = readFileSync(path.join(ROOT, 'emulator/launch.js'), 'utf8');
  assert.match(launchSrc, /input\.addEventListener\('input', scheduleRender\)/);
  assert.match(launchSrc, /if \(list\.hidden\) render\(input\.value\)/);

  const browserSrc = readFileSync(path.join(ROOT, 'emulator/rom-browser.js'), 'utf8');
  const moreStart = browserSrc.indexOf("more.addEventListener('click'");
  const moreEnd = browserSrc.indexOf('contentArea.appendChild(more)', moreStart);
  const moreBody = browserSrc.slice(moreStart, moreEnd);
  assert.ok(
    moreBody.indexOf('await window.afterNextPaint()') <
      moreBody.indexOf('this._appendRomSlice(prev, this._romShown)')
  );

  const dlStart = browserSrc.indexOf('async downloadRom(rom, button)');
  const dlEnd = browserSrc.indexOf('async _offerRomFile(file)', dlStart);
  const dlBody = browserSrc.slice(dlStart, dlEnd);
  assert.ok(
    dlBody.indexOf("button.textContent = 'Saving…'") <
      dlBody.indexOf('await window.afterNextPaint()')
  );
  assert.doesNotMatch(browserSrc, /_waitForPaint/);
});

test('Doom core asset loader throttles progress writes and yields between FS writes', () => {
  const source = readFileSync(path.join(ROOT, 'doom/uzdoom-loader-engine.js'), 'utf8');
  const fetchStart = source.indexOf('async function fetchCoreAssets()');
  const fetchEnd = source.indexOf('async function resolveSideloadedIwad()', fetchStart);
  const fetchBody = source.slice(fetchStart, fetchEnd);
  assert.match(fetchBody, /lastProgressAt/);
  assert.match(fetchBody, /await yieldStep\(\)/);
});
