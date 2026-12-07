// The hero under a DOOM flavor links to the mod when we know where it lives.
// Mods that ship from this repo have no outside page, so they get no link.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { appWindow, loadClassic } from './load-app-script.mjs';
import { ROOT } from './import-graph-helpers.mjs';

const window = appWindow('<!doctype html><html><body></body></html>', {
  url: 'https://joeheyming.github.io/doom/'
});
loadClassic(window, 'doom/flavors.js');
const { modLink } = window.DoomFlavors;
const flavors = window.DOOM_FLAVORS;
const byId = Object.fromEntries(flavors.map((f) => [f.id, f]));

describe('doom modLink', () => {
  it('links Freedoom and Pokémon DOOM to their pages', () => {
    assert.deepEqual(
      { ...modLink(byId.freedoom) },
      {
        label: 'Freedoom project',
        href: 'https://freedoom.github.io/'
      }
    );
    assert.equal(modLink(byId.pokemon).href, 'https://archive.org/details/pokemon-doom-wad');
  });

  it('links an idgames flavor to its zip when it has no page', () => {
    assert.deepEqual(
      { ...modLink(byId.batman) },
      {
        label: 'Download the mod',
        href: 'https://youfailit.net/pub/idgames/themes/batman/batman.zip'
      }
    );
    assert.equal(modLink(byId.mayhem).href, byId.mayhem.zips[0].url);
  });

  it('gives no link to a mod that ships from this repo', () => {
    for (const id of ['legend', 'mario', 'metroid', 'sonic', 'castlevania']) {
      assert.equal(modLink(byId[id]), null, id);
    }
  });

  it('only ever returns https links', () => {
    for (const flavor of flavors) {
      const link = modLink(flavor);
      if (link) assert.match(link.href, /^https:\/\//, flavor.id);
    }
  });
});

describe('doom hero markup', () => {
  const html = readFileSync(path.join(ROOT, 'doom/index.html'), 'utf8');
  const doc = new JSDOM(html).window.document;

  it('has a hidden mod link under the flavor tagline', () => {
    const link = doc.querySelector('#cleanHero #heroModLink');
    assert.ok(link, 'heroModLink is inside the clean hero');
    assert.equal(link.hasAttribute('hidden'), true, 'hidden until a flavor sets it');
    const anchor = link.querySelector('a');
    assert.equal(anchor?.getAttribute('target'), '_blank');
    assert.equal(anchor?.getAttribute('rel'), 'noopener noreferrer');
  });

  it('the controller fills and shows the link from modLink', () => {
    const controller = readFileSync(path.join(ROOT, 'doom/flavor-controller.js'), 'utf8');
    assert.match(controller, /getElementById\('heroModLink'\)/);
    assert.match(controller, /DoomFlavors\.modLink\(cfg\)/);
  });
});
