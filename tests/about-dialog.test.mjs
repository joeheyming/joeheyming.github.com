// The (i) About dialog on the emulator pages, DOOM, and StepMania.
//
// /shared/about.js wires [data-about] buttons, /shared/about-dialog.js builds
// the dialog on the first click, and each page supplies its own text. jsdom
// lacks showModal() and close(), so the tests stand in for them.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { openAbout, renderAbout } from '../shared/about-dialog.js';
import emulatorAbout, { CORE_NAMES } from '../emulator/about.js';
import doomAbout from '../doom/about.js';
import stepmaniaAbout from '../stepmania/about.js';
import { appWindow, loadClassic } from './load-app-script.mjs';
import { ROOT } from './import-graph-helpers.mjs';

const SITE = 'https://joeheyming.github.io/';

/**
 * jsdom has <dialog> but not showModal() or close(). This stands in for the
 * two methods the way a browser behaves: open, then close and fire "close".
 * @param {import('jsdom').DOMWindow} window
 */
function polyfillDialog(window) {
  const proto = /** @type {any} */ (window.HTMLDialogElement.prototype);
  proto.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  proto.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new window.Event('close'));
  };
}

/** @param {string} body */
function page(body) {
  const { window } = new JSDOM(`<!doctype html><html><body>${body}</body></html>`, { url: SITE });
  polyfillDialog(window);
  return window;
}

const BUTTON = '<button type="button" class="about-btn" data-about="/x/about.js">i</button>';

const CONTENT = {
  title: 'About this thing',
  lead: 'Runs in a browser.',
  sections: [
    {
      heading: 'Credits',
      text: 'Thanks.',
      items: [
        { label: 'Alpha', href: 'https://example.com/a', text: 'The front end.' },
        { label: 'Beta', text: 'A core.' },
        { text: 'Only text.' }
      ]
    }
  ]
};

describe('renderAbout', () => {
  it('builds a labelled dialog with the title, lead, sections, and items', () => {
    const { document } = page('');
    const dialog = renderAbout(document, CONTENT);
    assert.equal(dialog.tagName, 'DIALOG');
    const title = dialog.querySelector('h2');
    assert.equal(title?.textContent, 'About this thing');
    assert.equal(dialog.getAttribute('aria-labelledby'), title?.id);
    assert.equal(dialog.querySelector('.about-dialog__lead')?.textContent, 'Runs in a browser.');
    assert.equal(dialog.querySelector('h3')?.textContent, 'Credits');
    const items = [...dialog.querySelectorAll('li')].map((li) => li.textContent);
    assert.deepEqual(items, ['Alpha — The front end.', 'Beta — A core.', 'Only text.']);
  });

  it('opens https links in a new tab without a referrer or opener', () => {
    const { document } = page('');
    const a = renderAbout(document, CONTENT).querySelector('a');
    assert.equal(a?.getAttribute('href'), 'https://example.com/a');
    assert.equal(a?.getAttribute('target'), '_blank');
    assert.equal(a?.getAttribute('rel'), 'noopener noreferrer');
  });

  it('keeps site paths in the same tab and drops unsafe schemes', () => {
    const { document } = page('');
    const dialog = renderAbout(document, {
      title: 'T',
      sections: [
        {
          heading: 'H',
          items: [
            { label: 'Local', href: '/about/' },
            { label: 'Script', href: 'javascript:alert(1)' },
            { label: 'Protocol relative', href: '//evil.example/x' },
            { label: 'Plain http', href: 'http://example.com/' }
          ]
        }
      ]
    });
    const links = [...dialog.querySelectorAll('a')];
    assert.deepEqual(
      links.map((a) => a.getAttribute('href')),
      ['/about/']
    );
    assert.equal(links[0].hasAttribute('target'), false);
    assert.equal(dialog.querySelectorAll('li').length, 4, 'unsafe items still list their label');
  });

  it('treats content as text, never as markup', () => {
    const { document } = page('');
    const dialog = renderAbout(document, {
      title: '<img src=x onerror=alert(1)>',
      lead: '<b>bold</b>',
      sections: [{ heading: '<i>h</i>', items: [{ label: '<u>l</u>', text: '<s>t</s>' }] }]
    });
    assert.equal(dialog.querySelector('img, b, i, u, s'), null);
    assert.match(dialog.textContent || '', /<img src=x onerror=alert\(1\)>/);
  });
});

describe('openAbout', () => {
  /** @type {Document[]} */
  const documents = [];

  // The dialog module remembers the open dialog, so a test that leaves one
  // open would turn the next test's openAbout into a no-op.
  afterEach(() => {
    for (const doc of documents.splice(0)) {
      const close = /** @type {HTMLElement | null} */ (doc.querySelector('[data-about-close]'));
      close?.click();
    }
  });

  /**
   * @param {unknown} mod what the page's content module exports as default
   */
  function setup(mod = CONTENT) {
    const window = page(BUTTON);
    documents.push(window.document);
    const trigger = /** @type {HTMLElement} */ (window.document.querySelector('[data-about]'));
    const load = async (/** @type {string} */ src) => {
      assert.equal(src, '/x/about.js');
      return { default: mod };
    };
    return { window, trigger, load, doc: window.document };
  }

  it('opens the dialog from the module the button names', async () => {
    const { doc, trigger, load } = setup();
    await openAbout(trigger, { load });
    const dialog = doc.querySelector('dialog.about-dialog');
    assert.ok(dialog, 'dialog is in the page');
    assert.ok(dialog.hasAttribute('open'));
    assert.equal(dialog.querySelector('h2')?.textContent, 'About this thing');
  });

  it('calls a function export with the trigger so a page can describe itself', async () => {
    const { doc, trigger, load } = setup();
    /** @type {unknown} */
    let seen = null;
    const fn = (/** @type {unknown} */ t) => {
      seen = t;
      return { ...CONTENT, title: 'From a function' };
    };
    await openAbout(trigger, { load: async () => ({ default: fn }) });
    assert.equal(seen, trigger);
    assert.equal(doc.querySelector('h2')?.textContent, 'From a function');
    assert.ok(load);
  });

  it('closes from the Close button and returns focus to the button', async () => {
    const { doc, trigger, load } = setup();
    await openAbout(trigger, { load });
    /** @type {HTMLElement} */ (doc.querySelector('[data-about-close]')).click();
    assert.equal(doc.querySelector('dialog'), null);
    assert.equal(doc.activeElement, trigger);
  });

  it('closes when the backdrop is clicked but not when the card is', async () => {
    const { doc, trigger, load } = setup();
    await openAbout(trigger, { load });
    /** @type {HTMLElement} */ (doc.querySelector('.about-dialog__body')).click();
    assert.ok(doc.querySelector('dialog'), 'a click inside the card keeps it open');
    /** @type {HTMLElement} */ (doc.querySelector('dialog')).click();
    assert.equal(doc.querySelector('dialog'), null);
  });

  it('opens one dialog at a time and can reopen after closing', async () => {
    const { doc, trigger, load } = setup();
    await openAbout(trigger, { load });
    await openAbout(trigger, { load });
    assert.equal(doc.querySelectorAll('dialog').length, 1);
    /** @type {HTMLElement} */ (doc.querySelector('[data-about-close]')).click();
    await openAbout(trigger, { load });
    assert.equal(doc.querySelectorAll('dialog').length, 1);
    /** @type {HTMLElement} */ (doc.querySelector('[data-about-close]')).click();
  });

  it('keeps keys inside the dialog from reaching a game listening on the document', async () => {
    const { window, doc, trigger, load } = setup();
    await openAbout(trigger, { load });
    let reached = 0;
    doc.addEventListener('keydown', () => reached++);
    const button = /** @type {HTMLElement} */ (doc.querySelector('[data-about-close]'));
    button.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    assert.equal(reached, 0);
    /** @type {HTMLElement} */ (doc.querySelector('[data-about-close]')).click();
  });

  it('rejects content that is not About content and leaves nothing open', async () => {
    const { doc, trigger } = setup();
    await assert.rejects(
      openAbout(trigger, { load: async () => ({ default: { title: 'No sections' } }) }),
      /did not export About content/
    );
    assert.equal(doc.querySelector('dialog'), null);
    await openAbout(trigger, { load: setup().load });
    assert.ok(doc.querySelector('dialog'), 'a failed open does not block the next one');
  });

  it('rejects when the content module does not load', async () => {
    const { doc, trigger } = setup();
    await assert.rejects(
      openAbout(trigger, {
        load: async () => {
          throw new Error('offline');
        }
      }),
      /offline/
    );
    assert.equal(doc.querySelector('dialog'), null);
  });
});

describe('/shared/about.js', () => {
  /** @param {Record<string, object>} imports */
  function boot(imports) {
    const window = appWindow(`<!doctype html><body>${BUTTON}<p id="other">x</p></body>`, {
      imports
    });
    loadClassic(window, '/shared/about.js');
    return window;
  }

  it('opens the dialog for a click on the button, and marks it busy meanwhile', async () => {
    /** @type {HTMLElement[]} */
    const opened = [];
    /** @type {(() => void) | null} */
    let release = null;
    const window = boot({
      '/shared/about-dialog.js': {
        openAbout: (/** @type {HTMLElement} */ trigger) => {
          opened.push(trigger);
          return new Promise((resolve) => (release = () => resolve(undefined)));
        }
      }
    });
    const button = /** @type {HTMLElement} */ (window.document.querySelector('.about-btn'));
    button.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(opened, [button]);
    assert.equal(button.getAttribute('aria-busy'), 'true');
    button.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(opened.length, 1, 'a second click while loading is ignored');
    release?.();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(button.hasAttribute('aria-busy'), false);
  });

  it('ignores clicks elsewhere on the page', async () => {
    let calls = 0;
    const window = boot({
      '/shared/about-dialog.js': {
        openAbout: async () => {
          calls++;
        }
      }
    });
    /** @type {HTMLElement} */ (window.document.querySelector('#other')).click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(calls, 0);
  });

  it('flags the button when the dialog does not load, and clears it on the next try', async () => {
    const window = boot({});
    const button = /** @type {HTMLElement} */ (window.document.querySelector('.about-btn'));
    button.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(button.hasAttribute('data-failed'), true);
    assert.equal(button.hasAttribute('aria-busy'), false);
    const css = readFileSync(path.join(ROOT, 'shared/about.css'), 'utf8');
    assert.match(css, /\.about-btn\[data-failed\]::after\s*\{[^}]*Did not load/);

    window.__appImport = async () => ({ openAbout: async () => {} });
    button.click();
    assert.equal(button.hasAttribute('data-failed'), false, 'a retry clears the note at once');
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(button.hasAttribute('data-failed'), false);
  });
});

describe('the page wiring', () => {
  const html = (/** @type {string} */ rel) => readFileSync(path.join(ROOT, rel), 'utf8');

  const emulatorPages = ['emulator/index.html'];
  for (const entry of readdirSync(path.join(ROOT, 'emulator'), { withFileTypes: true })) {
    const rel = `emulator/${entry.name}/index.html`;
    if (entry.isDirectory() && existsSync(path.join(ROOT, rel))) emulatorPages.push(rel);
  }
  const pages = [
    ...emulatorPages.map((rel) => ({ rel, data: '/emulator/about.js' })),
    { rel: 'doom/index.html', data: '/doom/about.js' },
    { rel: 'stepmania/index.html', data: '/stepmania/about.js' }
  ];

  it('covers the hub and every console lander', () => {
    assert.ok(emulatorPages.length >= 20, `only found ${emulatorPages.join(', ')}`);
  });

  for (const { rel, data } of pages) {
    it(`${rel} has an accessible (i) button, the stylesheet, and the script`, () => {
      const { document } = new JSDOM(html(rel)).window;
      const buttons = document.querySelectorAll('button[data-about]');
      assert.equal(buttons.length, 1);
      const button = buttons[0];
      assert.equal(button.getAttribute('data-about'), data);
      assert.equal(button.getAttribute('type'), 'button');
      assert.ok(button.getAttribute('aria-label'), 'icon button needs a name');
      assert.equal(button.getAttribute('aria-haspopup'), 'dialog');
      assert.ok(button.classList.contains('about-btn'));
      assert.ok(document.querySelector('link[rel="stylesheet"][href="/shared/about.css"]'));
      assert.ok(document.querySelector('script[src="/shared/about.js"][defer]'));
      assert.ok(existsSync(path.join(ROOT, data)), `${data} exists`);
    });
  }

  it('the emulator button sits in the Share row, clear of the 🎯 button at the corner', () => {
    for (const rel of emulatorPages) {
      const { document } = new JSDOM(html(rel)).window;
      const row = document.querySelector('.share-overlay');
      assert.ok(
        row?.querySelector('button[data-about]'),
        `${rel}: button is not in .share-overlay`
      );
      assert.equal(document.querySelector('.about-btn--float'), null, rel);
    }
  });

  it('new emulator landers come with the button', () => {
    const generator = html('scripts/sync-emulator-shell.mjs');
    assert.match(generator, /data-about="\/emulator\/about\.js"/);
    assert.match(generator, /\/shared\/about\.css/);
    assert.match(generator, /\/shared\/about\.js/);
  });
});

/**
 * @param {unknown} content
 * @param {string} where
 */
function assertAboutContent(content, where) {
  const c = /** @type {import('../shared/about-dialog.js').AboutContent} */ (content);
  assert.equal(typeof c.title, 'string', `${where}: title`);
  assert.ok(c.title.length > 0, `${where}: title is empty`);
  assert.ok(Array.isArray(c.sections) && c.sections.length > 0, `${where}: sections`);
  for (const section of c.sections) {
    assert.ok(section.heading, `${where}: a section has no heading`);
    assert.ok(section.text || section.items?.length, `${where}: "${section.heading}" is empty`);
    for (const item of section.items || []) {
      assert.ok(item.label || item.text, `${where}: "${section.heading}" has an empty item`);
      if (item.href) assert.match(item.href, /^(https:\/\/|\/(?!\/))/, `${where}: ${item.href}`);
    }
  }
}

describe('the page content', () => {
  it('DOOM and StepMania export valid content', () => {
    assertAboutContent(doomAbout, 'doom');
    assertAboutContent(stepmaniaAbout, 'stepmania');
  });

  /**
   * Run consoles.js against a stub window, as sync-emulator-shell.mjs does.
   * @param {string} pathname
   */
  function withConsoles(pathname) {
    const stub = { location: { pathname, search: '', hash: '' } };
    new Function('window', readFileSync(path.join(ROOT, 'emulator/consoles.js'), 'utf8'))(stub);
    new Function('window', readFileSync(path.join(ROOT, 'emulator/consoles-copy.js'), 'utf8'))(stub);
    return stub;
  }

  it('the hub lists the emulator behind every console', () => {
    const stub = withConsoles('/emulator/');
    const g = /** @type {any} */ (globalThis);
    g.window = stub;
    try {
      const content = /** @type {import('../shared/about-dialog.js').AboutContent} */ (
        emulatorAbout()
      );
      assertAboutContent(content, 'emulator hub');
      const cores = content.sections.find((s) => /Which emulator/.test(s.heading));
      const listed = new Set((cores?.items || []).map((i) => i.label));
      for (const cfg of Object.values(stub.EMULATOR_CONSOLES)) {
        if (cfg.desktopOnly) continue;
        assert.ok(listed.has(cfg.title), `${cfg.title} is missing from the hub list`);
      }
    } finally {
      delete g.window;
    }
  });

  it('every console in consoles.js has a core name and valid lander content', () => {
    const consoles = withConsoles('/emulator/').EMULATOR_CONSOLES;
    const g = /** @type {any} */ (globalThis);
    for (const cfg of Object.values(consoles)) {
      if (cfg.ejsCore) assert.ok(CORE_NAMES[cfg.ejsCore], `no CORE_NAMES entry for ${cfg.ejsCore}`);
      const stub = withConsoles(`/emulator/${cfg.id}/`);
      g.window = stub;
      try {
        assertAboutContent(emulatorAbout(), cfg.id);
      } finally {
        delete g.window;
      }
    }
  });

  it('a lander names its own core, and Flash credits Ruffle', () => {
    const g = /** @type {any} */ (globalThis);
    /** @param {string} id */
    const textFor = (id) => {
      g.window = withConsoles(`/emulator/${id}/`);
      try {
        return JSON.stringify(emulatorAbout());
      } finally {
        delete g.window;
      }
    };
    assert.match(textFor('gb'), /Gambatte/);
    assert.match(textFor('gba'), /mGBA/);
    assert.match(textFor('flash'), /Ruffle/);
    assert.match(textFor('dreamcast'), /flycast-wasm/);
    assert.match(textFor('3ds'), /Azahar/);
    assert.doesNotMatch(textFor('3ds'), /EmulatorJS/);
  });
});
