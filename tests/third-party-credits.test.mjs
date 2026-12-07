// Credit lines for third-party content that carries a license or attribution
// requirement. Each page that shows the content must name the source, and
// link the license where the license asks for it.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { ROOT } from './import-graph-helpers.mjs';

const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

/** Text of every .site-credit paragraph on a page. */
function credits(rel) {
  const { document } = new JSDOM(read(rel)).window;
  return [...document.querySelectorAll('p.site-credit')].map((p) => ({
    text: p.textContent.replace(/\s+/g, ' ').trim(),
    hrefs: [...p.querySelectorAll('a')].map((a) => a.getAttribute('href'))
  }));
}

describe('Open Trivia DB (CC BY-SA 4.0)', () => {
  it('trivia names OpenTDB and links the license', () => {
    const [c] = credits('trivia/index.html');
    assert.ok(c, 'trivia has a credit line');
    assert.match(c.text, /Open Trivia DB/);
    assert.ok(c.hrefs.includes('https://opentdb.com/'));
    assert.ok(c.hrefs.includes('https://creativecommons.org/licenses/by-sa/4.0/'));
  });
});

describe('piano samples (CC BY 3.0)', () => {
  const pages = ['play/piano/index.html', 'play/strings/index.html', 'play/composer/index.html'];
  for (const page of [...pages, 'piano-hero/index.html']) {
    it(`${page} credits the sampler and links CC BY 3.0`, () => {
      const piano = credits(page).find((c) => /Salamander/.test(c.text));
      assert.ok(piano, `${page} names the Salamander samples`);
      assert.match(piano.text, /Alexander Holm/);
      assert.ok(piano.hrefs.includes('https://creativecommons.org/licenses/by/3.0/'));
      assert.ok(piano.hrefs.includes('https://github.com/nbrosowsky/tonejs-instruments'));
    });
  }

  it('no source still calls the samples public domain', () => {
    for (const rel of [...pages, 'piano-hero/index.html', 'play/shared/piano-synth.js']) {
      assert.doesNotMatch(read(rel), /public-domain\s+(`?nbrosowsky|tonejs)/, rel);
    }
  });
});

describe('Internet Archive', () => {
  it('piano-hero credits the Archive for its MIDI search', () => {
    const ia = credits('piano-hero/index.html').find((c) => /Internet Archive/.test(c.text));
    assert.ok(ia, 'piano-hero has an Internet Archive credit');
    assert.ok(ia.hrefs.includes('https://archive.org/'));
  });

  it('doom credits the Archive for the Pokémon file and the idgames mirror', () => {
    const about = read('doom/about.js');
    assert.match(about, /label: 'Internet Archive'[\s\S]*?archive\.org\/details\/pokemon-doom-wad/);
    assert.match(about, /label: 'idgames archive'/);
  });
});
