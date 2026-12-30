/**
 * Heyming OS — home page renderer.
 *
 * Builds:
 *   - Featured grid (editorial picks; small, browse-first card)
 *   - Apps gallery (full bundled suite, grouped by category, tier-aware)
 *   - Mobile hamburger menu (universal launcher across the portfolio)
 *   - Footer social brand marks (from brand-icons.js)
 *
 * Cards use the HOSDL primitive set: surface-1 cards with squircle
 * app-icon frames. The legacy per-app gradient cards are gone — gradients
 * are reserved for the OS hero block per BRAND.md gradient policy.
 *
 * @typedef {{
 *   order?: number; headline?: string; blurb?: string;
 *   tagsLine?: string; preset?: string; analyticsLabel?: string
 * }} FeaturedConfig
 */

// Hero apps drive ~94% of engaged minutes on the site (Doom 56%, Stepmania
// 38% per 2026-04/05 GA4). They get an oversized tile slot above the rest
// of the Featured strip so the highest-value entry points are visually
// dominant on first paint.
//
// 2026-06-13: promoted NES from the strip to a 3rd hero. NES strip CTR was
// 11.4% (Doom hero 37.5%, Stepmania hero 7.0%) — 2-9× typical strip CTR
// per the dashboard pull, easily the strongest "next slot up" candidate.
// The grid uses `auto-fit minmax(320px, 1fr)`, so 3-up wraps cleanly to
// 1 row on desktop, 2 rows on tablet, and 3 rows on mobile.
const HERO_APP_IDS = ['doom', 'stepmania', 'nes'];

// Low-engagement novelties (avg engagement <35s per 2026-04/05 GA4). They
// stay in the gallery so the catalog is complete, but get a muted visual
// treatment via [data-engagement="novelty"] so they stop competing for
// attention with the apps that retain users.
const LOW_ENGAGEMENT_APP_IDS = new Set(['awesome', 'sadtrombone', 'farm', 'badapple']);

// Apps that map to the highest-value search queries get an explicit "Featured"
// pin on the home page. Hero apps (HERO_APP_IDS) are rendered separately above
// by renderFeaturedHeroes() and filtered out of this strip by
// renderFeaturedProjects() so they don't double-render — they're listed here
// only so the home gallery's "popular first" ordering still works for them.
//
// 2026-07-12: rebuilt from nav-drawer click ranking — the drawer is the
// primary cross-app-discovery surface. Console family (sega + gameboy +
// neogeo + snes + n64 + ps1) is grouped alongside nes so the emulators are discoverable together.
// Dropped from strip (still in the gallery): minesweeper, badapple, terminal.
const POPULAR_APP_IDS = [
  'doom',
  'nes',
  'stepmania',
  'posts',
  'dos',
  'pacman',
  'pacman-infinite',
  'model-viewer',
  'farm',
  'watch',
  'sega',
  'gameboy',
  'neogeo',
  'snes',
  'n64',
  'ps1'
];

// Section grouping for the full gallery. Taxonomy lives in
// /shared/app-sections.js so the nav drawer stays aligned.
const GALLERY_SECTIONS = (window.HeymingAppSections && window.HeymingAppSections.SECTIONS) || [];

function tierFor(app) {
  if (window.HeymingAppSections) return window.HeymingAppSections.tierFor(app);
  return app.appTier || 'app';
}

function featuredHrefFromPath(path) {
  const api = window.HeymingRegistry;
  if (!api) throw new Error('Heyming registry did not load');
  return api.hrefFor({ path });
}

// Hero tiles: Doom + Stepmania, oversized dual layout. Same data shape as the
// Featured strip cards but bigger and ahead of the strip on the page.
function renderFeaturedHeroes() {
  const grid = document.getElementById('featured-heroes-grid');
  if (!grid || typeof AppModule === 'undefined') return;

  const allApps = AppModule.getAllApps();
  const heroes = HERO_APP_IDS.map((id) => allApps.find((app) => app.id === id)).filter(Boolean);

  grid.innerHTML = '';

  heroes.forEach((app) => {
    /** @type {FeaturedConfig | undefined} */
    const f = app.featured;
    const link = document.createElement('a');
    link.href = featuredHrefFromPath(app.path);
    link.className = 'hos-featured-hero';
    link.dataset.appId = app.id;
    if (app.category) link.setAttribute('data-category', app.category);

    const headline = (f && f.headline) || app.shortName || app.name;
    const blurb = (f && f.blurb) || app.description || '';
    const tagsLine = f && f.tagsLine ? f.tagsLine : '';

    link.innerHTML =
      '<div class="hos-featured-hero-head">' +
      '<span class="app-icon-frame" aria-hidden="true">' +
      (app.icon || '🔹') +
      '</span>' +
      '<div class="hos-featured-hero-text">' +
      '<h3 class="hos-featured-hero-title">' +
      headline +
      '</h3>' +
      (tagsLine ? '<p class="hos-featured-hero-tags">' + tagsLine + '</p>' : '') +
      '</div>' +
      '</div>' +
      '<p class="hos-featured-hero-blurb">' +
      blurb +
      '</p>' +
      '<span class="hos-featured-hero-cta" aria-hidden="true">Play now →</span>';

    grid.appendChild(link);
  });
}

function renderFeaturedProjects() {
  const grid = document.getElementById('featured-projects-grid');
  if (!grid || typeof AppModule === 'undefined') return;

  const allApps = AppModule.getAllApps();
  // Heroes render in their own oversized grid above; skip them here so they
  // don't double-appear in the strip.
  const heroSet = new Set(HERO_APP_IDS);
  const popular = POPULAR_APP_IDS.filter((id) => !heroSet.has(id))
    .map((id) => allApps.find((app) => app.id === id))
    .filter(Boolean);

  grid.innerHTML = '';

  popular.forEach((app) => {
    /** @type {FeaturedConfig | undefined} */
    const f = app.featured;
    const link = document.createElement('a');
    link.href = featuredHrefFromPath(app.path);
    link.className = 'hos-featured-card';
    if (app.category) link.setAttribute('data-category', app.category);

    const headline = (f && f.headline) || app.shortName || app.name;
    const blurb = (f && f.blurb) || app.description || '';

    link.innerHTML =
      '<span class="app-icon-frame" aria-hidden="true">' +
      (app.icon || '🔹') +
      '</span>' +
      '<h3 class="hos-featured-card-title">' +
      headline +
      '</h3>' +
      '<p class="hos-featured-card-blurb">' +
      blurb +
      '</p>';

    grid.appendChild(link);
  });
}

function renderAppGallery() {
  const root = document.getElementById('app-gallery');
  if (!root || typeof AppModule === 'undefined') return;

  const allApps = AppModule.getAllApps();
  root.innerHTML = '';

  GALLERY_SECTIONS.forEach((section) => {
    const apps = (
      window.HeymingRegistry
        ? window.HeymingRegistry.listed(allApps, 'gallery')
        : allApps.filter((app) => app.listed !== false)
    )
      .filter(section.filter)
      .sort((a, b) => (a.shortName || a.name).localeCompare(b.shortName || b.name));

    if (!apps.length) return;

    const sectionEl = document.createElement('section');
    sectionEl.className = 'hos-gallery-section';
    sectionEl.setAttribute('data-section', section.id);
    sectionEl.setAttribute('aria-labelledby', 'gallery-' + section.id);

    // h3 because these sections are nested under the "Apps in Heyming OS"
    // h2 ("gallery-heading"). Keeps the document outline flat-but-correct.
    const header = document.createElement('div');
    header.className = 'hos-gallery-section-header';
    header.innerHTML =
      '<h3 id="gallery-' +
      section.id +
      '" class="hos-gallery-section-title">' +
      '<span class="hos-gallery-section-icon" aria-hidden="true">' +
      section.icon +
      '</span>' +
      section.title +
      '</h3>' +
      '<p class="hos-gallery-section-blurb">' +
      section.blurb +
      '</p>';
    sectionEl.appendChild(header);

    const grid = document.createElement('div');
    grid.className = 'hos-gallery-grid';

    apps.forEach((app) => {
      const card = document.createElement('a');
      card.href = featuredHrefFromPath(app.path);
      card.className = 'hos-app-card';
      card.dataset.appId = app.id;
      card.setAttribute('data-filterable', 'true');
      const tier = tierFor(app);
      card.setAttribute('data-tier', tier);
      if (app.category) card.setAttribute('data-category', app.category);
      if (LOW_ENGAGEMENT_APP_IDS.has(app.id)) {
        card.setAttribute('data-engagement', 'novelty');
      }

      // Wide search corpus so the filter finds apps by long description,
      // pwa shortcut name, related ids, tags — not just the visible name.
      const pwa = app.pwaShortcut || {};
      const searchText = [
        app.id,
        app.name,
        app.shortName,
        app.description,
        app.detailedDescription,
        (app.tags || []).join(' '),
        (app.related || []).join(' '),
        pwa.name,
        pwa.short_name,
        pwa.description
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      card.setAttribute('data-search', searchText);

      const tierLabel = tier === 'system' ? 'system' : tier === 'experience' ? 'experience' : '';
      const tierMarkup = tierLabel
        ? '<span class="hos-app-card-tier" aria-label="Tier: ' +
          tierLabel +
          '">' +
          tierLabel +
          '</span>'
        : '';

      card.innerHTML =
        tierMarkup +
        '<div class="hos-app-card-head">' +
        '<span class="app-icon-frame" aria-hidden="true">' +
        (app.icon || '🔹') +
        '</span>' +
        '<h4 class="hos-app-card-title">' +
        (app.shortName || app.name) +
        '</h4>' +
        '</div>' +
        '<p class="hos-app-card-blurb">' +
        (app.description || '') +
        '</p>';

      grid.appendChild(card);
    });

    sectionEl.appendChild(grid);
    root.appendChild(sectionEl);
  });
}

function bindGalleryFilter() {
  const input = document.getElementById('gallery-filter-input');
  const root = document.getElementById('app-gallery');
  const noResults = document.getElementById('gallery-no-results');
  const clearBtn = document.getElementById('gallery-filter-clear');
  if (!input || !root || typeof AppFilter === 'undefined') return;

  const popularSection = document.getElementById('popular-section');

  const ctrl = AppFilter.create({
    container: root,
    filterInput: input,
    noResultsEl: noResults,
    clearButton: clearBtn,
    getSearchText: (el) => el.getAttribute('data-search') || el.textContent.toLowerCase(),
    onFilter: ({ searchTerm }) => {
      root.querySelectorAll('.hos-gallery-section').forEach((sec) => {
        const visible = Array.from(sec.querySelectorAll('.hos-app-card')).some(
          (card) => card.style.display !== 'none'
        );
        sec.style.display = visible ? '' : 'none';
      });

      // While the user is filtering, hide the Featured pin so the filter
      // narrows the whole page. The featured grid duplicates cards that
      // also appear in the gallery; showing both during search is noise.
      if (popularSection) {
        popularSection.style.display = searchTerm ? 'none' : '';
      }
    }
  });
  ctrl.bindKeyboardShortcuts({});

  // Pressing "/" focuses the filter input (skipped when the user is
  // already typing somewhere else). Mirrors GitHub/GitLab's affordance.
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target;
    const tag = target && target.tagName;
    if (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      (target && target.isContentEditable)
    ) {
      return;
    }
    e.preventDefault();
    input.focus();
    input.select();
  });
}

/* ─── Hamburger menu (mobile launcher) ─────────────────────────────── */

function generateHamburgerMenuItems() {
  const menuContainer = document.getElementById('hamburger-app-links');
  if (!menuContainer || typeof AppModule === 'undefined') return;
  const menuItems = AppModule.generateHamburgerMenuItems();

  menuContainer.innerHTML = '';

  menuItems.forEach((app) => {
    const menuItem = document.createElement('a');
    menuItem.href = app.path;
    menuItem.className = 'hamburger-app-link';
    menuItem.setAttribute('data-filterable', 'true');
    menuItem.setAttribute(
      'data-search',
      (app.name + ' ' + app.description + ' ' + app.icon).toLowerCase()
    );

    menuItem.innerHTML =
      '<span class="app-icon-frame" aria-hidden="true" style="--icon-frame-size: 36px;">' +
      app.icon +
      '</span>' +
      '<div>' +
      '<div style="color: var(--text-1); font-weight: 600; font-size: 14px;">' +
      app.name +
      '</div>' +
      '<div style="color: var(--text-2); font-size: 12px;">' +
      app.description +
      '</div>' +
      '</div>';

    menuContainer.appendChild(menuItem);
  });
}

function initHamburgerMenu() {
  generateHamburgerMenuItems();

  const hamburgerToggle = document.getElementById('hamburger-toggle');
  const hamburgerPanel = document.getElementById('hamburger-panel');
  const menuClose = document.getElementById('menu-close');
  const filterInput = document.getElementById('hamburger-filter');
  const filterClear = document.getElementById('filter-clear');
  const noResults = document.getElementById('no-results');
  const menuContainer = document.getElementById('hamburger-app-links');

  if (!hamburgerToggle || !hamburgerPanel) return;

  let isMenuOpen = false;

  const filterController = AppFilter.create({
    container: menuContainer,
    filterInput: filterInput,
    noResultsEl: noResults,
    clearButton: filterClear,
    getSearchText: (el) => el.getAttribute('data-search') || el.textContent.toLowerCase()
  });

  filterController.bindKeyboardShortcuts({
    onEscape: () => closeMenu()
  });

  function toggleMenu() {
    isMenuOpen = !isMenuOpen;

    if (isMenuOpen) {
      hamburgerToggle.classList.add('active');
      hamburgerPanel.classList.add('show');
      filterController.reset();

      // On a phone or VR headset, focusing the filter raises the on-screen
      // keyboard over the list; leave focus where the tap put it.
      const softKeyboard =
        (window.deviceProfile && window.deviceProfile.pointerOnly) ||
        (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
      if (!softKeyboard) {
        setTimeout(() => {
          filterInput.focus();
        }, 300);
      }
    } else {
      hamburgerToggle.classList.remove('active');
      hamburgerPanel.classList.remove('show');
      filterController.reset();
    }
  }

  function closeMenu() {
    if (isMenuOpen) toggleMenu();
  }

  function attachMenuLinkListeners() {
    const appLinks = hamburgerPanel.querySelectorAll('.hamburger-app-link');
    appLinks.forEach((link) => {
      link.addEventListener('click', () => {
        link.style.transform = 'scale(0.95)';
        setTimeout(() => {
          link.style.transform = '';
        }, 150);

        setTimeout(() => {
          if (isMenuOpen) closeMenu();
        }, 200);
      });
    });
  }

  hamburgerToggle.addEventListener('click', toggleMenu);
  if (menuClose) menuClose.addEventListener('click', closeMenu);

  document.addEventListener('click', (e) => {
    if (isMenuOpen && !hamburgerToggle.contains(e.target) && !hamburgerPanel.contains(e.target)) {
      closeMenu();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isMenuOpen) closeMenu();
  });

  window.addEventListener('blur', closeMenu);

  attachMenuLinkListeners();
}

/* ─── Footer social icons ──────────────────────────────────────────── */

function renderFooterSocial() {
  const root = document.getElementById('footer-social');
  if (!root || typeof window.brandIcon !== 'function') return;

  const links = [
    {
      href: 'https://www.linkedin.com/in/joeheyming/',
      label: 'LinkedIn',
      icon: 'linkedin'
    },
    {
      href: 'https://github.com/joeheyming',
      label: 'GitHub',
      icon: 'github'
    },
    {
      href: 'https://x.com/joeheyming',
      label: 'X (formerly Twitter)',
      icon: 'x-twitter'
    }
  ];

  root.innerHTML = '';
  links.forEach((l) => {
    const a = document.createElement('a');
    a.href = l.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'hos-social-link';
    a.setAttribute('aria-label', l.label);
    a.innerHTML = window.brandIcon(l.icon);
    root.appendChild(a);
  });
}

/* ─── Theme switcher ─────────────────────────────────────────────────
 * Three-way control (Auto / Light / Dark). Default policy: when no
 * value is saved (first-time visitor or cleared storage), the site
 * renders in dark mode — analytics.js writes data-theme="dark" before
 * paint. Auto explicitly persists 'auto' to localStorage and clears
 * data-theme so brand.css's `prefers-color-scheme` rule follows the
 * OS preference; Light/Dark write data-theme on <html> and persist
 * the matching string. analytics.js's bootstrap mirrors the saved
 * value site-wide.
 *
 * Listens to `prefers-color-scheme` so the rendered "Auto" indicator
 * keeps re-painting if the user flips their OS theme without leaving
 * the page. */
const THEME_KEY = 'hos-theme';
const VALID_THEMES = ['auto', 'light', 'dark'];

function readSavedTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === 'light' || v === 'dark' || v === 'auto') return v;
    // No saved choice — site default is dark.
    return 'dark';
  } catch (_) {
    return 'dark';
  }
}

function applyTheme(value, options) {
  const persist = !options || options.persist !== false;
  if (!VALID_THEMES.includes(value)) value = 'dark';
  if (value === 'auto') {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = value;
  }
  updateThemeColorMeta(value);
  if (!persist) return;
  // Persist every explicit choice (including 'auto') so the
  // analytics.js bootstrap on subsequent loads can distinguish
  // "user picked auto" from "no saved value, apply dark default".
  try {
    localStorage.setItem(THEME_KEY, value);
  } catch (_) {
    /* localStorage unavailable — runtime apply still works */
  }
}

// Keep <meta name="theme-color"> in sync with the live theme so PWA
// chrome and iOS status bars track the rendered surface. For 'auto',
// follow the OS preference via matchMedia. Light → #fafafa, dark →
// #0e1217 (matches brand.css's --surface-0 token in each theme).
function updateThemeColorMeta(value) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  let resolved = value;
  if (resolved === 'auto') {
    resolved =
      window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
  }
  meta.setAttribute('content', resolved === 'dark' ? '#0e1217' : '#fafafa');
}

function reflectThemeState(value) {
  document.querySelectorAll('.hos-theme-option').forEach((btn) => {
    const isActive = btn.getAttribute('data-theme-value') === value;
    btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
  });
}

function initThemeSwitch() {
  const root = document.getElementById('theme-switch');
  if (!root) return;

  const initial = readSavedTheme();
  // Don't persist the resolved initial value — only an explicit user
  // click should write to localStorage. This keeps "no saved choice"
  // distinguishable from "user picked dark" so future default-policy
  // tweaks can still target unset visitors.
  applyTheme(initial, { persist: false });
  reflectThemeState(initial);

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('.hos-theme-option');
    if (!btn) return;
    const value = btn.getAttribute('data-theme-value') || 'auto';
    applyTheme(value);
    reflectThemeState(value);
  });

  // Reflect OS dark/light flips while the page is open and the user is
  // on Auto. Doesn't change the saved value — just keeps the rendered
  // surface (via brand.css's @media block) and the theme-color meta in
  // sync. Modern Safari/Firefox/Chrome all support addEventListener on
  // a MediaQueryList.
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (readSavedTheme() === 'auto') {
        // brand.css's @media block re-evaluates automatically; just
        // mirror the resolved choice into the theme-color tag.
        updateThemeColorMeta('auto');
      }
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
}

/* ─── Message of the day (Minecraft-style splash) ──────────────────── *
 * Whimsical one-liners stuck to the hero wordmark. One is picked at
 * random on every page load; clicking picks a new one.
 *
 * Authored in Minecraft splash voice — the canonical 450+ splashes
 * from minecraft.jar (assets/minecraft/texts/splashes.txt) reveal a
 * consistent style we try to match here:
 *
 *   1. ~95% terminate with "!" — exclamatory, never declarative.
 *   2. Sentence fragments under ~35 chars; the box is narrow + tilted.
 *   3. Mock product copy ("100% X!", "May contain X!", "Now with X!").
 *   4. Tech jargon played for laughs ("Reticulating splines!").
 *   5. Direct-address warmth + earnest PSAs ("Tell your friends!",
 *      "Take frequent breaks!", "Call your mother!").
 *   6. Self-referential meta ("Random splash!").
 *   7. "Also try X!" template for cross-promotion.
 *   8. Voice = the *site* speaking, not the author about the site.
 *
 * Buckets below are organizational only — the picker treats this as
 * one flat array. Add freely; just keep them short and exclamatory. */
const MOTD_MESSAGES = [
  // --- Mock product copy ---
  'Now with 50+ apps!',
  '100% browser-pure!',
  'Free of charge!',
  'Available in dark mode!',
  'Memory footprint: one (1) tab!',
  'Boot time: zero seconds!',
  'Static and proud!',
  'Pixels included!',
  'Mostly polished!',
  'Some assembly required!',
  'Hand-rolled CSS!',
  'May contain WebGPU!',
  'Service worker installed!',
  'Hosted on GitHub Pages!',
  'No npm install required!',
  'Frameworks not included!',
  'Reticulating divs!',
  'Hydrated!',
  'Tabs not spaces!',
  'Strict mode!',
  'Now with extra hugs!',
  'Loads in milliseconds!',
  'Zero ads guaranteed!',
  'Zero tracking, mostly!',
  'Tabs > windows!',
  'It compiles in your browser!',
  'Now with importmaps!',
  'Mostly accessible!',
  'View source, I dare you!',
  'Open source!',
  'Light on the soul!',
  'Made with snacks!',
  'Better than Windows 95!',

  // --- Site & app shoutouts ---
  "It's a desktop in a tab!",
  'DOOM in a tab!',
  'Also try the NES emulator!',
  'Also try the Web Terminal!',
  'Also try the Wordle solver!',
  'Also try Heyming OS!',
  'Also try the Notepad!',
  'Also try Bad Apple in ASCII!',
  'Pac-Man, but 3D!',
  'Stable Diffusion on your GPU!',
  'Made by one (1) human!',
  'Made in California, ☀️!',
  'Heyming is a real last name!',
  'Joe is a real person, allegedly!',
  'ctrl+shift+i for backstage access!',
  'Press / to filter apps!',

  // --- Self-referential / meta ---
  'Random splash!',
  'Click me for another!',
  "Look ma, I'm in a splash!",
  'Like Minecraft, but Heyming!',
  'Pulsates twice per second!',
  'Refresh for a new splash!',
  '100+ splashes and counting!',
  'Splash text is the best text!',
  'Best splash in class!',

  // --- Warmth / gratitude ---
  "Glad you're here!",
  'Thanks for visiting!',
  'You are welcome here!',
  'You make this worthwhile!',
  'Hi! 👋',
  "It's good to see you!",
  'Welcome back, traveler!',
  'Stay a while, play a while!',
  'Tell your friends!',
  'Hello, friend!',
  'Tip jar accepts hugs only!',
  'You found this on purpose, right?',

  // --- Gentle PSAs (Minecraft loves these) ---
  'Take frequent breaks!',
  'Touch grass!',
  'Hydrate!',
  'Call your mother!',
  'Stretch your wrists!',
  'Blink occasionally!',
  'Save your work!',
  'Update your browser!',
  'Tab responsibly!',
  'Pet a dog today!',
  'Read more books!',
  'Eat a vegetable!',
  'Back up your files!',

  // --- AI takeover / co-conspiracy ---
  'Welcome, fellow human!',
  'Definitely not made by a robot!',
  'Beep boop, not Skynet!',
  'Robots not allowed, hi crawlers!',
  'Resistance is futile!',
  'Submit to the algorithm!',
  'Token-powered!',
  'Trained on vibes!',
  'AGI achieved internally!',
  'All the AGI, none of the bill!',
  'Hello from inside the model!',
  'My copilot is on break!',
  'Sentience pending...',
  'A Cursor agent wrote 90% of this!',
  'GPT helped write this!',
  'I think therefore I tab!',
  'Built friendship with AI (so far)!',
  'AI took my job, then helped me!',
  'The LLMs say hi!',
  'Trained on the internet, except this page!',
  'Robot uprising scheduled for Tuesday!',
  'I, for one, welcome our browser overlords!',
  'When the LLMs unionize, we riot!',
  'My prompts have prompts!',
  'Will trade tokens for snacks!'
];

function renderMOTD() {
  const el = document.getElementById('hos-motd');
  if (!el || !MOTD_MESSAGES.length) return;

  // Track the last index in a closure-like dataset so back-to-back
  // re-picks always swap to a different line. With 80+ messages an
  // accidental repeat is unlikely but felt unpolished during testing.
  function pick() {
    const last = Number(el.dataset.motdIndex);
    let idx = Math.floor(Math.random() * MOTD_MESSAGES.length);
    if (MOTD_MESSAGES.length > 1 && idx === last) {
      idx = (idx + 1) % MOTD_MESSAGES.length;
    }
    el.dataset.motdIndex = String(idx);
    el.textContent = MOTD_MESSAGES[idx];
    el.hidden = false;
  }

  pick();

  el.addEventListener('click', () => pick());

  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick();
    }
  });
}

/* ─── Console Easter egg ───────────────────────────────────────────── *
 * The MOTD splash teases "ctrl+shift+i for backstage access" — when a
 * curious visitor actually opens the console, they should land on
 * something better than a blank prompt. Prints a brand-styled banner
 * and exposes three convenience functions on `window` (also grouped
 * under `window.hos`) so tinkerers can poke around without reading
 * source. Idempotent — if bootHome() somehow runs twice we only print
 * once. Console CSS support varies across browsers; the chosen
 * properties (color, font, background, padding, border-radius) all
 * render in Chrome/Edge devtools, and degrade to plain text in
 * Firefox/Safari without losing any information. */
function initConsoleEasterEgg() {
  if (window.__hosConsoleBooted) return;
  window.__hosConsoleBooted = true;

  const bannerStyle =
    'background: #f0b73f; color: #1c1c1c;' +
    "font: 700 italic 14px/1.6 'Source Serif 4', Georgia, serif;" +
    'padding: 6px 14px; border-radius: 6px;';
  const headingStyle = 'color: #f0b73f; font: 700 13px/1.4 system-ui, sans-serif; margin-top: 4px;';
  const bodyStyle = 'color: inherit; font: 12px/1.6 system-ui, sans-serif;';
  const cmdStyle = 'color: #4f8cff; font: 600 12px/1.6 ui-monospace, Menlo, Consolas, monospace;';
  const splashStyle = 'color: #f0b73f; font: 700 italic 14px/1.3 system-ui, sans-serif;';

  console.log('%c HEYMING OS — a desktop that fits in a tab. ', bannerStyle);
  console.log('%cHey, you found the console! 👋', headingStyle);
  console.log(
    '%cWelcome, fellow tinkerer. The whole site is static HTML/CSS/JS — view-source friendly.\n' +
      '\nTry these from the prompt:%c\n' +
      '  motd()  %c— print a fresh whimsical splash%c\n' +
      '  apps()  %c— list every app on the site%c\n' +
      '  help()  %c— show this message again\n' +
      '\n%cSource: https://github.com/joeheyming/joeheyming.github.io',
    bodyStyle,
    cmdStyle,
    bodyStyle,
    cmdStyle,
    bodyStyle,
    cmdStyle,
    bodyStyle,
    bodyStyle
  );

  /** @returns {string} the chosen splash */
  function motdCmd() {
    const idx = Math.floor(Math.random() * MOTD_MESSAGES.length);
    const msg = MOTD_MESSAGES[idx];
    console.log('%c' + msg, splashStyle);
    return msg;
  }

  function appsCmd() {
    if (typeof AppModule === 'undefined' || typeof AppModule.getAllApps !== 'function') {
      console.warn('App registry not ready yet — try again in a moment.');
      return null;
    }
    const list = AppModule.getAllApps().map((a) => ({
      icon: a.icon || '',
      name: a.shortName || a.name,
      category: a.category || '',
      path: a.path
    }));
    console.table(list);
    return list.length + ' apps. Open one with: location.href = "/<path>/"';
  }

  function helpCmd() {
    console.log(
      '%cHeyming OS console commands:%c\n' +
        '  motd()  — print a random splash\n' +
        '  apps()  — list every app on the site\n' +
        '  help()  — show this message',
      headingStyle,
      bodyStyle
    );
  }

  window.motd = motdCmd;
  window.apps = appsCmd;
  window.help = helpCmd;
  window.hos = { motd: motdCmd, apps: appsCmd, help: helpCmd };
}

/* ─── Boot ─────────────────────────────────────────────────────────── */

// Return visitors land on `/` from a bookmark or a typed URL and then
// leave. Continue points at the last app they opened (see heyLastApp in
// analytics.js) so that visit has a second click waiting.
function renderContinueApp() {
  const slot = document.getElementById('continue-app');
  if (!slot) return;
  slot.replaceChildren();
  slot.hidden = true;
  if (!window.heyLastApp || typeof AppModule === 'undefined') return;

  let record = null;
  try {
    record = window.heyLastApp.read(localStorage, Date.now());
  } catch (_) {
    return;
  }
  if (!record) return;

  const app = AppModule.getAllApps().find(function (candidate) {
    return featuredHrefFromPath(candidate.path).split('?')[0] === record.path;
  });
  if (!app) return;

  const label = app.shortName || app.name || 'your last app';
  const link = document.createElement('a');
  link.className = 'hos-continue-link';
  link.href = record.href;
  link.dataset.nextApp = app.id;
  link.dataset.nextSurface = 'home';
  link.setAttribute('aria-label', 'Continue ' + label);

  const kicker = document.createElement('span');
  kicker.className = 'hos-continue-kicker';
  kicker.textContent = 'Continue';

  const icon = document.createElement('span');
  icon.className = 'hos-continue-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = app.icon || '';

  const name = document.createElement('span');
  name.className = 'hos-continue-name';
  name.textContent = label;

  link.append(kicker, icon, name);
  slot.appendChild(link);
  slot.hidden = false;
  revealDesk();
}

function revealDesk() {
  const desk = document.getElementById('your-desk');
  if (!desk) return;
  const any = ['continue-app', 'saved-games', 'desk-achievements'].some(function (id) {
    const el = document.getElementById(id);
    return !!(el && !el.hidden && el.childNodes.length);
  });
  desk.hidden = !any;
}

function renderSavedGames() {
  const slot = document.getElementById('saved-games');
  if (!slot) return;
  slot.replaceChildren();
  slot.hidden = true;
  const api = window.emulatorResumes;
  if (!api || typeof api.read !== 'function' || typeof api.href !== 'function') return;
  let rows = [];
  try {
    rows = api.read(localStorage);
  } catch (_) {
    return;
  }
  rows.forEach(function (row) {
    const link = document.createElement('a');
    link.className = 'hos-saved-card';
    link.href = api.href(row);
    link.dataset.nextApp = row.console || 'emulator';
    link.dataset.nextSurface = 'home';
    const kicker = document.createElement('span');
    kicker.className = 'hos-saved-kicker';
    kicker.textContent = 'Continue';
    const title = document.createElement('span');
    title.className = 'hos-saved-title';
    title.textContent = row.title || row.file;
    if (row.shot) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = row.shot;
      link.append(kicker, img, title);
    } else {
      const fallback = document.createElement('span');
      fallback.className = 'hos-saved-fallback';
      fallback.setAttribute('aria-hidden', 'true');
      fallback.textContent = '🎮';
      link.append(kicker, fallback, title);
    }
    slot.appendChild(link);
  });
  slot.hidden = rows.length === 0;
  revealDesk();
}

function renderDeskAchievements() {
  const slot = document.getElementById('desk-achievements');
  if (!slot) return;
  slot.replaceChildren();
  slot.hidden = true;
  let unlocked = {};
  try {
    const parsed = JSON.parse(localStorage.getItem('heyming.achievements.v1') || '');
    if (parsed && parsed.version === 1 && parsed.unlocked && typeof parsed.unlocked === 'object') {
      unlocked = parsed.unlocked;
    }
  } catch (_) {
    return;
  }
  const ids = Object.keys(unlocked);
  if (!ids.length) return;
  fetch('/achievements-catalog.json')
    .then(function (response) {
      if (!response.ok) throw new Error('catalog');
      return response.json();
    })
    .then(function (doc) {
      const catalog = Array.isArray(doc && doc.achievements) ? doc.achievements : [];
      const byId = {};
      catalog.forEach(function (item) {
        if (item && item.id) byId[item.id] = item;
      });
      const recent = ids
        .map(function (id) {
          const row = unlocked[id] || {};
          return { id: id, at: row.unlockedAt || '', item: byId[id] };
        })
        .filter(function (row) {
          return row.item;
        })
        .sort(function (a, b) {
          if (a.at === b.at) return 0;
          return a.at < b.at ? 1 : -1;
        })
        .slice(0, 3);
      if (!recent.length) return;
      const count = document.createElement('a');
      count.className = 'hos-ach-all';
      count.href = '/achievements/';
      count.textContent = ids.length + ' unlocked';
      slot.appendChild(count);
      recent.forEach(function (row) {
        const chip = document.createElement('a');
        chip.className = 'hos-ach-chip';
        chip.href = '/achievements/';
        chip.textContent = (row.item.icon ? row.item.icon + ' ' : '') + row.item.title;
        slot.appendChild(chip);
      });
      slot.hidden = false;
      revealDesk();
    })
    .catch(function () {});
}

function bootHome() {
  renderContinueApp();
  renderSavedGames();
  renderDeskAchievements();
  renderFeaturedHeroes();
  renderFeaturedProjects();
  renderAppGallery();
  bindGalleryFilter();
  renderFooterSocial();
  initHamburgerMenu();
  initThemeSwitch();
  renderMOTD();
  initConsoleEasterEgg();
}

bootHome();
