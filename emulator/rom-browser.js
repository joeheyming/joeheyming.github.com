// <rom-browser> web component for the unified emulator shell.
//
// Reads the active console either from a `console="nes"` attribute or
// from `window.getEmulatorConsole()` (resolved off `?console=`). When
// a console has no Internet Archive collection wired up, the element
// hides itself so the boot card just shows the local-file picker.
//
// Picking a result plays it in the page and writes `?rom=<name>` so the
// browser Back button returns to this list. Each game also has a Download
// control beside the card. A cartridge is stored in this browser (so a
// phone that installed the app can play it offline) and handed to the
// device as a file. Disc collections marked iaExternalDownload without
// iaAllowInBrowser (Sega CD, Saturn) open the download handoff instead —
// those images are too large to stream, and their button is a link.
//
// Lean-back (TV): cards are focusable with roving tabindex, and search is
// demoted behind a toggle. The list is inline on the boot card.
//
// GBA's Archive item is ~3,500 zips. Painting every card at once stalls
// the tab, so the list opens a window and grows when asked.
const ROM_PAGE_SIZE = 48;

// Apostrophes are removed; other punctuation becomes a space so
// "zelda links" and "zeldas awakening" both meet "Link's Awakening".
const normalizeSearchText = (value) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/['’ʼ`´]/g, '')
    .replace(/[:\-_.,!?&/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

class RomBrowserElement extends HTMLElement {
  constructor() {
    super();
    this.allRoms = [];
    this.filteredRoms = [];
    this._romRoving = null;
    this._onModalKey = null;
    this._romLoadController = null;
    this.attachShadow({ mode: 'open' });
  }

  get consoleId() {
    return this.getAttribute('console') || window.getEmulatorConsoleId?.() || null;
  }

  get consoleConfig() {
    const id = this.consoleId;
    if (!id) return null;
    return (window.EMULATOR_CONSOLES || {})[id] || null;
  }

  get iaClient() {
    if (this._ia) return this._ia;
    const cfg = this.consoleConfig;
    const acquire = window.emulatorRomAcquire;
    if (!cfg || !acquire || typeof acquire.createIaClient !== 'function') return null;
    this._ia = acquire.createIaClient(cfg);
    return this._ia;
  }

  get isTv() {
    return document.documentElement.dataset.mode === 'tv';
  }

  connectedCallback() {
    this.render();
    this.init();
    // Back online while the list shows only saved games: load the full list.
    this._onOnline = () => {
      if (!this._offlineList) return;
      this._offlineList = false;
      this._restoreSubtitle();
      this._bustListCache();
      this.allRoms = [];
      this.loadAllRoms();
    };
    window.addEventListener('online', this._onOnline);
  }

  disconnectedCallback() {
    if (this._onOnline) window.removeEventListener('online', this._onOnline);
    if (this._onTitleScroll) window.removeEventListener('scroll', this._onTitleScroll, true);
    if (this._romLoadController) this._romLoadController.abort();
    this.closeBrowser();
  }

  render() {
    const cfg = this.consoleConfig;
    // Hide the component entirely if we don't have an IA collection to
    // browse. Boot card falls back to the local-file picker which is
    // always there.
    if (!cfg || !cfg.iaBaseUrl) {
      this.hidden = true;
      this.shadowRoot.innerHTML = '';
      return;
    }
    this.hidden = false;

    const tv = this.isTv;
    const isDisc = !!cfg.iaExternalDownload;
    const downloadOnly = isDisc && !cfg.iaAllowInBrowser;
    const onPhone = !tv && this._phoneLike();

    // All chrome reads from /brand.css through the host page; identity
    // colors (`--accent-bright`, `--accent-gold`) are set on `:root` by
    // launch.js based on the active console. CSS custom properties
    // inherit through shadow DOM, so this whole component re-tints
    // automatically when the console changes.
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; width: 100%; }
        .library-pin {
          position: sticky;
          top: 0;
          z-index: 2;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px 12px;
          background: var(--card-bg);
          padding-bottom: 8px;
        }
        .library-head {
          flex: 1 1 140px;
          min-width: 0;
          margin: 0;
        }
        .library-title {
          /* Headings use brand text tokens — console accents (PS1 navy /
           * SNES deep purple) fail AA on dark surfaces. */
          font-size: 0.95rem;
          font-weight: 700;
          color: var(--text-1);
          margin: 0;
        }
        .library-sub {
          margin: 0;
          color: var(--text-2);
          font-size: 0.8rem;
          line-height: 1.3;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .library-tools {
          display: flex;
          gap: 0.5rem;
          align-items: center;
          flex: 1 1 180px;
          margin: 0;
        }
        .library-tools .search-container { flex: 1; margin: 0; }
        .search-toggle {
          background: var(--surface-2);
          color: var(--text-1);
          font-weight: bold;
          padding: 0.75rem 2rem;
          border-radius: 0.75rem;
          border: 1px solid var(--hairline-strong);
          cursor: pointer;
          transition: background-color 0.2s, transform 0.2s;
        }
        .search-toggle:hover { background: var(--accent-primary-soft); transform: scale(1.05); }
        .search-toggle:focus-visible {
          outline: 4px solid var(--accent-bright);
          outline-offset: 3px;
        }
        .content-area { min-height: 100vh; }
        .error {
          display: flex;
          flex-direction: column;
          justify-content: center;
          align-items: center;
          gap: 0.75rem;
          min-height: 200px;
          color: var(--danger);
          font-size: 1.1rem;
          text-align: center;
          padding: 1rem;
        }
        .error-detail {
          color: var(--text-2);
          font-size: 0.9rem;
          max-width: 36rem;
          line-height: 1.4;
        }
        .error-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 0.5rem;
          justify-content: center;
        }
        .error-actions button,
        .error-actions a {
          appearance: none;
          border: 1px solid var(--hairline);
          background: var(--surface-1);
          color: var(--text-1);
          border-radius: 0.5rem;
          padding: 0.5rem 0.9rem;
          font: inherit;
          cursor: pointer;
          text-decoration: none;
        }
        .error-actions button.primary,
        .error-actions a.primary {
          border-color: var(--accent-bright);
          background: var(--accent-bright-soft);
        }
        .loading {
          display: flex;
          flex-direction: column;
          justify-content: center;
          align-items: center;
          gap: 0.5rem;
          height: 200px;
          color: var(--text-2);
          font-size: 1.25rem;
          text-align: center;
          padding: 1rem;
        }
        .loading-hint {
          font-size: 0.9rem;
          opacity: 0.85;
          max-width: 28rem;
        }
        .loading.rom-loading {
          height: auto;
          align-items: stretch;
          text-align: left;
          font-size: 1rem;
          color: inherit;
        }
        .rom-crt {
          width: 100%;
          max-width: 28rem;
        }
        .rom-crt-bezel {
          position: relative;
          overflow: hidden;
          padding: 16px 16px 14px;
          background: #140e0a;
          color: #f3e2c2;
          border-radius: 10px;
          border: 3px solid #3d2a1c;
          box-shadow:
            inset 0 0 0 1px #6b4a2c,
            0 8px 0 #1a120c;
          font-family: var(--font-mono), ui-monospace, monospace;
        }
        .rom-crt-bezel::after {
          content: '';
          position: absolute;
          inset: 0;
          pointer-events: none;
          background: repeating-linear-gradient(
            to bottom,
            rgba(0, 0, 0, 0.18) 0 1px,
            transparent 1px 3px
          );
        }
        .rom-crt-kicker {
          display: flex;
          align-items: center;
          gap: 8px;
          margin: 0 0 8px;
          font-size: 11px;
          letter-spacing: 0.22em;
          text-transform: uppercase;
          color: var(--accent-bright);
        }
        .rom-crt-led {
          width: 8px;
          height: 8px;
          flex: 0 0 auto;
          background: var(--accent-bright);
          box-shadow: 0 0 8px var(--accent-bright);
          animation: rom-crt-blink 0.9s steps(1, end) infinite;
        }
        .rom-crt-title {
          margin: 0 0 14px;
          font-size: 18px;
          font-weight: 700;
          line-height: 1.3;
          color: #f6ead4;
          overflow-wrap: anywhere;
        }
        .rom-crt-meter {
          height: 18px;
          padding: 3px;
          overflow: hidden;
          background: #1a100c;
          border: 2px solid #5c3b22;
          box-shadow: inset 0 0 0 1px #000;
        }
        .rom-crt-fill {
          height: 100%;
          width: 38%;
          background: repeating-linear-gradient(
            90deg,
            var(--accent-bright) 0 8px,
            #2a1810 8px 12px
          );
          animation: rom-crt-sweep 1.05s steps(8, end) infinite;
        }
        .rom-crt-status {
          margin: 10px 0 0;
          font-size: 12px;
          letter-spacing: 0.14em;
          text-transform: uppercase;
          color: #c4a882;
        }
        @keyframes rom-crt-blink {
          50% {
            opacity: 0;
          }
        }
        @keyframes rom-crt-sweep {
          0% {
            transform: translateX(-120%);
          }
          100% {
            transform: translateX(280%);
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .rom-crt-led,
          .rom-crt-fill {
            animation: none;
          }
          .rom-crt-fill {
            width: 100%;
            opacity: 0.9;
          }
        }
        .external-download {
          display: flex;
          flex-direction: column;
          align-items: stretch;
          gap: 0.85rem;
          max-width: 32rem;
          margin: 1.5rem auto;
          padding: 1.25rem 1.5rem;
          text-align: left;
          color: var(--text-1);
          background: var(--surface-1);
          border: 1px solid var(--hairline);
          border-radius: 0.75rem;
        }
        .external-download .drop-hint {
          font-size: 0.85rem;
          color: var(--text-2);
          border: 1px dashed var(--hairline);
          border-radius: 0.5rem;
          padding: 0.55rem 0.75rem;
          text-align: center;
        }
        .external-download h3 {
          margin: 0;
          font-size: 1.15rem;
          line-height: 1.3;
        }
        .external-download p {
          margin: 0;
          color: var(--text-2);
          font-size: 0.95rem;
          line-height: 1.45;
        }
        .external-download .size-line {
          font-variant-numeric: tabular-nums;
          color: var(--text-1);
          font-weight: 600;
        }
        .external-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 0.6rem;
          margin-top: 0.25rem;
        }
        .external-actions button,
        .external-actions a.buttonish {
          appearance: none;
          border: 1px solid var(--hairline);
          background: var(--surface-0);
          color: var(--text-1);
          border-radius: 0.5rem;
          padding: 0.65rem 0.9rem;
          font-size: 0.95rem;
          cursor: pointer;
          text-decoration: none;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .external-actions button.primary,
        .external-actions a.buttonish.primary {
          border-color: var(--accent-bright);
          background: var(--accent-bright);
          color: var(--text-on-accent);
          font-weight: 600;
        }
        .rom-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(${tv ? '200px' : '168px'}, 1fr));
          gap: ${tv ? '14px' : '12px'};
          padding: 2px 0 12px;
          align-items: stretch;
        }
        .rom-tile {
          display: flex;
          flex-direction: column;
          min-width: 0;
          height: 100%;
        }
        .rom-card {
          appearance: none;
          display: flex;
          flex-direction: column;
          width: 100%;
          min-width: 0;
          flex: 1 1 auto;
          margin: 0;
          box-sizing: border-box;
          background: var(--surface-2);
          border: 1px solid var(--hairline-strong);
          border-radius: 12px;
          padding: ${tv ? '12px' : '10px'};
          box-shadow: var(--shadow-card);
          color: inherit;
          font: inherit;
          text-align: left;
          cursor: pointer;
          transition: border-color 0.2s, transform 0.2s, background-color 0.2s;
        }
        .rom-card:hover {
          background: var(--accent-bright-soft);
          border-color: var(--accent-bright);
          transform: translateY(-2px);
        }
        .rom-card:focus-visible {
          outline: 4px solid var(--accent-bright);
          outline-offset: 3px;
          background: var(--accent-bright-soft);
          border-color: var(--accent-bright);
        }
        .rom-art-frame {
          display: grid;
          place-items: center;
          aspect-ratio: 4 / 3;
          margin: 0 0 8px;
          border-radius: 8px;
          overflow: hidden;
          background:
            linear-gradient(160deg, var(--accent-bright-soft), var(--surface-0));
        }
        .rom-art {
          display: block;
          width: 100%;
          height: 100%;
          object-fit: contain;
          background: transparent;
        }
        /* Stay out of the layout until the image actually loads. Eager
           fetch still runs: loading=lazy plus display:none never starts.
           The frame keeps the grid aligned while the file is in flight. */
        .rom-art[hidden] { display: none !important; }
        /* Missing box art: a disc-label stand-in in the console accent. */
        .rom-art-placeholder {
          display: flex;
          flex-direction: column;
          justify-content: center;
          gap: 6px;
          width: 100%;
          height: 100%;
          padding: 10px;
          box-sizing: border-box;
          text-align: center;
          background:
            radial-gradient(circle at 50% 50%, transparent 18%, var(--accent-bright-soft) 19%),
            linear-gradient(160deg, var(--surface-1, #1e293b), var(--surface-0));
          border: 1px solid var(--accent-bright-soft);
          border-radius: 8px;
        }
        .rom-art-placeholder[hidden] { display: none !important; }
        .rom-art-placeholder-badge {
          align-self: center;
          padding: 1px 8px;
          border-radius: 999px;
          background: var(--accent-bright);
          color: var(--text-on-accent, #fff);
          font-size: 0.65rem;
          font-weight: 800;
          letter-spacing: 0.12em;
        }
        .rom-art-placeholder-title {
          color: var(--text-1);
          font-size: 0.78rem;
          font-weight: 700;
          line-height: 1.2;
          display: -webkit-box;
          -webkit-line-clamp: 3;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }
        .rom-resume {
          align-self: flex-start;
          margin: 0 0 6px;
          padding: 2px 8px;
          border-radius: 999px;
          background: var(--accent-bright);
          color: var(--text-on-accent, #fff);
          font-size: 0.72rem;
          font-weight: 700;
          letter-spacing: 0.04em;
          text-transform: uppercase;
        }
        .rom-title {
          font-weight: 700;
          color: var(--text-1);
          margin-bottom: 2px;
          font-size: ${tv ? '1.15rem' : '0.95rem'};
          line-height: 1.25;
          display: -webkit-box;
          -webkit-box-orient: vertical;
          -webkit-line-clamp: 2;
          overflow: hidden;
        }
        .rom-variant {
          color: var(--text-2);
          font-size: ${tv ? '0.95rem' : '0.75rem'};
          font-weight: 600;
          line-height: 1.3;
          margin-bottom: 4px;
        }
        .rom-title-pop {
          position: fixed;
          z-index: 40;
          max-width: min(22rem, calc(100vw - 16px));
          margin: 0;
          padding: 8px 10px;
          border-radius: 8px;
          border: 1px solid var(--accent-bright);
          background: var(--surface-0);
          color: var(--text-1);
          box-shadow: var(--shadow-card);
          font-size: 0.95rem;
          font-weight: 700;
          line-height: 1.35;
          pointer-events: none;
          overflow-wrap: anywhere;
        }
        .rom-title-pop[hidden] { display: none !important; }
        .rom-info {
          color: var(--text-2);
          font-size: 0.75rem;
          line-height: 1.35;
          display: -webkit-box;
          -webkit-box-orient: vertical;
          -webkit-line-clamp: 2;
          overflow: hidden;
        }
        .rom-size {
          color: var(--text-3);
          font-size: 0.7rem;
          margin-top: 4px;
        }
        .rom-download {
          flex: 0 0 auto;
          margin-top: 6px;
          min-height: 32px;
          padding: 4px 8px;
          border-radius: 8px;
          border: 1px solid var(--hairline-strong);
          background: var(--surface-0);
          color: var(--text-1);
          font: inherit;
          font-size: 0.72rem;
          font-weight: 700;
          letter-spacing: 0.02em;
          text-align: center;
          text-decoration: none;
          cursor: pointer;
        }
        .rom-download:hover,
        .rom-download:focus-visible {
          border-color: var(--accent-bright);
          background: var(--accent-bright-soft);
          outline: none;
        }
        .rom-download[data-state='saved'] {
          color: var(--text-2);
        }
        .rom-download:disabled {
          cursor: progress;
          opacity: 0.7;
        }
        .play-count {
          color: var(--text-3);
          font-size: 0.7rem;
          font-weight: 600;
          margin-top: 4px;
          font-variant-numeric: tabular-nums;
        }
        ${
          tv
            ? ''
            : `@media (max-width: 480px) {
          .rom-grid {
            grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
            gap: 8px;
          }
          .rom-card {
            padding: 6px;
            border-radius: 10px;
          }
          .rom-art-frame {
            margin-bottom: 6px;
            border-radius: 6px;
          }
          .rom-title {
            font-size: 0.75rem;
            margin-bottom: 0;
          }
          .rom-info,
          .rom-size {
            display: none;
          }
          .rom-download {
            min-height: 36px;
            font-size: 0.7rem;
          }
        }`
        }
        .rom-more {
          display: block;
          margin: 16px auto 8px;
          padding: 10px 16px;
          border-radius: 4px;
          border: 1px solid var(--hairline, #444);
          background: transparent;
          color: inherit;
          font: inherit;
          cursor: pointer;
        }
        .search-container { margin-bottom: 0; position: relative; }
        .search-container[hidden] { display: none !important; }
        .search-input {
          width: 100%;
          padding: 0.75rem 1rem;
          border: 1px solid var(--hairline-strong);
          border-radius: 0.75rem;
          background: var(--surface-1);
          color: var(--text-1);
          font-size: 1rem;
          box-sizing: border-box;
        }
        .search-input::placeholder { color: var(--text-3); }
        .search-input:focus {
          outline: none;
          border-color: var(--accent-bright);
          box-shadow: 0 0 0 2px var(--accent-bright-ring);
        }
        .visually-hidden {
          position: absolute;
          width: 1px;
          height: 1px;
          padding: 0;
          margin: -1px;
          overflow: hidden;
          clip: rect(0, 0, 0, 0);
          white-space: nowrap;
          border: 0;
        }
      </style>

      <div class="library">
        <div class="library-pin">
        <div class="library-head">
          <h2 class="library-title" id="romBrowserTitle">${cfg.title} collection</h2>
          <p class="library-sub">${
            downloadOnly
              ? 'Download a disc, then load the saved file.'
              : onPhone
              ? 'Download a game to keep it on this phone.'
              : 'Pick a game, or load a file you already have.'
          }</p>
        </div>
        <div class="library-tools">
          <div class="search-container" id="searchContainer" ${tv ? 'hidden' : ''}>
            <input type="text" class="search-input" id="searchInput" placeholder="Search games..." aria-label="Search games">
          </div>
          ${
            tv
              ? '<button class="search-toggle" id="searchToggleBtn" type="button" aria-expanded="false" aria-controls="searchContainer">Search</button>'
              : ''
          }
        </div>
        </div>
        <p id="searchStatus" class="visually-hidden" role="status" aria-live="polite"></p>
        <div class="content-area" id="contentArea">
          <div class="loading">Loading ROM collection...</div>
        </div>
      </div>
    `;
    this._ensureTitlePop();
  }

  /**
   * Region and revision sit at the end of a No-Intro name. Pull them out
   * so the card can show them under the clamped title.
   * @param {string} title
   * @returns {{ name: string, variant: string }}
   */
  _titleParts(title) {
    const text = String(title || '').trim();
    const groups = [];
    let rest = text;
    let match = rest.match(/^(.*)\s*(\([^)]*\))\s*$/);
    while (match) {
      groups.unshift(match[2]);
      rest = match[1].trim();
      match = rest.match(/^(.*)\s*(\([^)]*\))\s*$/);
    }
    if (!rest || groups.length === 0) return { name: text, variant: '' };
    return { name: rest, variant: groups.join(' ') };
  }

  _titleClipped(el) {
    if (!el) return false;
    return el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
  }

  _hideTitlePop() {
    if (!this._titlePop) return;
    this._titlePop.hidden = true;
    this._titlePopCard = null;
  }

  _placeTitlePop(card) {
    const pop = this._titlePop;
    if (!pop || pop.hidden || !card) return;
    const rect = card.getBoundingClientRect();
    const margin = 8;
    pop.style.maxWidth = Math.min(352, window.innerWidth - margin * 2) + 'px';
    pop.style.left = '0px';
    pop.style.top = '0px';
    const popRect = pop.getBoundingClientRect();
    let left = rect.left;
    if (left + popRect.width > window.innerWidth - margin) {
      left = window.innerWidth - margin - popRect.width;
    }
    left = Math.max(margin, left);
    let top = rect.bottom + 6;
    if (top + popRect.height > window.innerHeight - margin) {
      top = rect.top - popRect.height - 6;
    }
    if (top < margin) top = margin;
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }

  _showTitlePop(card) {
    const pop = this._titlePop;
    const full = card && card.dataset.fullTitle;
    const titleEl = card && card.querySelector('.rom-title');
    const needsPop =
      !!card && (this._titleClipped(titleEl) || !!card.querySelector('.rom-variant'));
    if (!pop || !full || !needsPop) {
      if (this._titlePopCard === card) this._hideTitlePop();
      return;
    }
    pop.textContent = full;
    pop.hidden = false;
    this._titlePopCard = card;
    this._placeTitlePop(card);
  }

  _ensureTitlePop() {
    let pop = this.shadowRoot.querySelector('.rom-title-pop');
    if (!pop) {
      pop = document.createElement('div');
      pop.className = 'rom-title-pop';
      pop.hidden = true;
      pop.setAttribute('role', 'tooltip');
      this.shadowRoot.appendChild(pop);
    }
    this._titlePop = pop;
    if (this._titlePopBound) return;
    this._titlePopBound = true;

    const cardFrom = (event) => {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return null;
      return target.closest('.rom-card');
    };

    this.shadowRoot.addEventListener('pointerover', (event) => {
      const card = cardFrom(event);
      if (!card || card === this._titlePopCard) return;
      this._showTitlePop(card);
    });
    this.shadowRoot.addEventListener('pointerout', (event) => {
      const card = cardFrom(event);
      if (!card || this._titlePopCard !== card) return;
      const next = event.relatedTarget;
      if (next && typeof next.closest === 'function' && next.closest('.rom-card') === card) return;
      if (this.shadowRoot.activeElement === card) return;
      this._hideTitlePop();
    });
    this.shadowRoot.addEventListener('focusin', (event) => {
      const card = cardFrom(event);
      if (card) this._showTitlePop(card);
    });
    this.shadowRoot.addEventListener('focusout', (event) => {
      const card = cardFrom(event);
      if (card && this._titlePopCard === card) this._hideTitlePop();
    });
    this._onTitleScroll = () => this._hideTitlePop();
    window.addEventListener('scroll', this._onTitleScroll, true);
  }

  init() {
    const searchInput = this.shadowRoot.getElementById('searchInput');
    if (!searchInput) return;

    const searchToggle = this.shadowRoot.getElementById('searchToggleBtn');
    if (searchToggle) {
      searchToggle.addEventListener('click', async () => {
        const box = this.shadowRoot.getElementById('searchContainer');
        if (!box) return;
        const show = box.hasAttribute('hidden');
        if (show) box.removeAttribute('hidden');
        else box.setAttribute('hidden', '');
        searchToggle.setAttribute('aria-expanded', show ? 'true' : 'false');
        if (show) {
          searchInput.focus();
        } else {
          const hadQuery = Boolean(searchInput.value);
          searchInput.value = '';
          if (hadQuery) {
            await window.afterNextPaint();
            this.handleSearch('');
          }
        }
      });
    }

    // Debounce the ROM search — full fuzzy-score + grid re-render on every
    // keystroke was the dominant INP cost on this page (hundreds of cards
    // rebuilt via innerHTML inside the keypress handler). 120ms is short
    // enough to feel live while still batching a fast typist's 3-5 char
    // burst into a single render.
    const searchDebounce = window.debounceTask((value) => this.handleSearch(value), 120);
    searchInput.addEventListener('input', (e) => searchDebounce.schedule(e.target.value));
    searchInput.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'Enter') return;
      if (typeof searchDebounce.cancel === 'function') searchDebounce.cancel();
      this.handleSearch(searchInput.value);
      const contentArea = this.shadowRoot.getElementById('contentArea');
      const firstCard = contentArea && contentArea.querySelector('.rom-card');
      if (!firstCard) return;
      e.preventDefault();
      e.heymingHandled = true;
      if (this._romRoving && typeof this._romRoving.focusFirst === 'function') {
        this._romRoving.focusFirst();
      } else {
        firstCard.focus({ preventScroll: false });
      }
    });

    if (this.iaClient) this.openBrowser();
  }

  /**
   * Load the collection and paint the cards. A second call joins the
   * request already in flight.
   */
  openBrowser() {
    if (this.allRoms.length > 0) {
      this.filteredRoms = [...this.allRoms];
      this.renderRoms(this.filteredRoms);
      return Promise.resolve();
    }
    if (!this._openPromise) {
      this._openPromise = this.loadAllRoms().finally(() => {
        this._openPromise = null;
      });
    }
    return this._openPromise;
  }

  /** Drop TV focus tracking. The list stays on the page. */
  closeBrowser() {
    if (this._romRoving) {
      this._romRoving.dispose();
      this._romRoving = null;
    }
  }

  _usesGamesSheet() {
    const sheet = window.emulatorGamesSheet;
    return !!(sheet && typeof sheet.isConfigured === 'function' && sheet.isConfigured());
  }

  _bustListCache() {
    const sheet = window.emulatorGamesSheet;
    if (this._usesGamesSheet() && sheet && typeof sheet.clearCache === 'function') {
      sheet.clearCache(this.consoleId);
    }
    if (this.iaClient) this.iaClient.clearListCache();
  }

  /** True when the browser knows it has no connection. */
  _isOffline() {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  }

  /** The subtitle the list opened with, before an offline note replaced it. */
  _restoreSubtitle() {
    const sub = this.shadowRoot && this.shadowRoot.querySelector('.library-sub');
    if (sub && this._subtitleText != null) sub.textContent = this._subtitleText;
  }

  /**
   * Show the games saved on this device. The live list needs the network,
   * so with no connection this is the list: a saved game opens from the
   * browser's own copy.
   * @param {HTMLElement} contentArea
   * @param {string} note
   * @returns {Promise<boolean>} true when saved games were shown
   */
  async _showSavedList(contentArea, note) {
    const ia = this.iaClient;
    let saved = [];
    try {
      saved = ia && typeof ia.listSaved === 'function' ? await ia.listSaved() : [];
    } catch (err) {
      saved = [];
    }
    const sub = this.shadowRoot.querySelector('.library-sub');
    if (sub && this._subtitleText == null) this._subtitleText = sub.textContent;
    if (!saved.length) return false;
    this._offlineList = true;
    this.allRoms = saved;
    this.filteredRoms = [...saved];
    if (sub) sub.textContent = note;
    this.renderRoms(this.filteredRoms);
    return true;
  }

  /**
   * No connection and nothing saved. Say so, and say what to do.
   * @param {HTMLElement} contentArea
   */
  _showOfflineEmpty(contentArea) {
    this._offlineList = true;
    contentArea.innerHTML =
      '<div class="error">You’re offline.' +
      '<div class="error-detail">Games you play while connected are saved on this device and ' +
      'show up here. You can also load a game file you already have.</div>' +
      '<div class="error-actions">' +
      '<button type="button" class="primary" data-action="retry-list">Try again</button>' +
      '<button type="button" data-action="load-local">Load a file</button>' +
      '</div></div>';
    contentArea.querySelector('[data-action="retry-list"]')?.addEventListener('click', () => {
      this._offlineList = false;
      this._bustListCache();
      this.allRoms = [];
      this.loadAllRoms();
    });
    contentArea.querySelector('[data-action="load-local"]')?.addEventListener('click', () => {
      if (typeof window.openEmulatorRomPicker === 'function') window.openEmulatorRomPicker();
      else document.getElementById('romFileInput')?.click();
    });
  }

  async loadAllRoms() {
    const contentArea = this.shadowRoot.getElementById('contentArea');
    if (this._isOffline()) {
      const shown = await this._showSavedList(
        contentArea,
        'You’re offline. Showing games saved on this device.'
      );
      if (!shown) this._showOfflineEmpty(contentArea);
      return;
    }
    contentArea.innerHTML =
      '<div class="loading">Loading ROM collection…' +
      '<div class="loading-hint">This can take a minute on slow connections.</div></div>';

    try {
      const fromSheet = this._usesGamesSheet();
      const ia = this.iaClient;
      if (!fromSheet && !ia) {
        throw new Error('ROM browser is not configured for this console.');
      }

      const systems = this.consoleConfig && this.consoleConfig.iaThumbnailSystems;
      const acquire = window.emulatorRomAcquire;
      // The sheet already stores box-art URLs, so skip the libretro name
      // index. The live Archive listing still needs it for fuzzy matches.
      const preloadIndexes = () =>
        acquire && typeof acquire.preloadThumbnailIndexes === 'function'
          ? acquire.preloadThumbnailIndexes(systems)
          : Promise.resolve();
      let indexPromise = fromSheet ? Promise.resolve() : preloadIndexes();
      const sheet = window.emulatorGamesSheet;
      if (fromSheet) {
        try {
          this.allRoms = await sheet.loadConsoleGames(this.consoleId, {
            descriptionPrefix: this.consoleConfig && this.consoleConfig.iaDescriptionPrefix
          });
        } catch (err) {
          if (!ia) throw err;
          console.warn('Games sheet unavailable; listing Internet Archive instead.', err);
          this.allRoms = [];
        }
        // A console added after the sheet was filled has no rows. The
        // Archive listing is the same library the sheet was dumped from.
        if (ia && this.allRoms.length === 0) {
          console.warn(
            'Games sheet has no rows for this console; listing Internet Archive instead.'
          );
          indexPromise = preloadIndexes();
          this.allRoms = await ia.fetchRomList();
        }
      } else {
        this.allRoms = await ia.fetchRomList();
      }
      await indexPromise;
      this.filteredRoms = [...this.allRoms];

      if (this.allRoms.length === 0) {
        contentArea.innerHTML =
          '<div class="error">No ROMs found. Check your connection and try again.' +
          '<div class="error-actions"><button type="button" class="primary" data-action="retry-list">Retry</button></div></div>';
        contentArea.querySelector('[data-action="retry-list"]')?.addEventListener('click', () => {
          this._bustListCache();
          this.allRoms = [];
          this.loadAllRoms();
        });
        return;
      }

      this.renderRoms(this.filteredRoms);
    } catch (error) {
      console.error('Error loading ROMs:', error);
      const shown = await this._showSavedList(
        contentArea,
        'Can’t reach the game library. Showing games saved on this device.'
      );
      if (shown) return;
      contentArea.innerHTML =
        '<div class="error">Could not load the game list.' +
        '<div class="error-detail">Try again in a moment.</div>' +
        '<div class="error-actions"><button type="button" class="primary" data-action="retry-list">Retry</button></div></div>';
      contentArea.querySelector('[data-action="retry-list"]')?.addEventListener('click', () => {
        this._bustListCache();
        this.allRoms = [];
        this.loadAllRoms();
      });
    }
  }

  /**
   * A saved game on this console, if the resume index knows this ROM.
   * @param {{ name?: string, title?: string }} rom
   */
  _resumeFor(rom) {
    const api = window.emulatorResumes;
    if (!api || typeof api.forRom !== 'function') return null;
    try {
      return api.forRom(localStorage, this.consoleId, rom);
    } catch (err) {
      return null;
    }
  }

  /**
   * Stand-in cover for a game with no box art: the console badge over the
   * title. Shown while art loads and kept if every URL misses.
   * @param {string} title
   * @returns {HTMLDivElement}
   */
  _artPlaceholder(title) {
    const cfg = this.consoleConfig || {};
    const box = document.createElement('div');
    box.className = 'rom-art-placeholder';
    box.setAttribute('aria-hidden', 'true');
    const badge = document.createElement('span');
    badge.className = 'rom-art-placeholder-badge';
    badge.textContent = cfg.title || '';
    const name = document.createElement('span');
    name.className = 'rom-art-placeholder-title';
    name.textContent = title;
    box.append(badge, name);
    return box;
  }

  /**
   * Hidden box-art image for this ROM. Stays out of the card until it loads.
   * A 404 advances to the next playlist. When every URL misses, a quick-save
   * screenshot stands in for the box.
   * @param {{ name?: string }} rom
   * @param {string} [shot]
   * @returns {HTMLImageElement|null}
   */
  _romArt(rom, shot) {
    const acquire = window.emulatorRomAcquire;
    const systems = this.consoleConfig && this.consoleConfig.iaThumbnailSystems;
    const resolve =
      acquire &&
      (typeof acquire.thumbnailUrlsResolved === 'function'
        ? acquire.thumbnailUrlsResolved
        : acquire.thumbnailUrls);
    const fallback = resolve ? resolve(systems, rom && rom.name) : [];
    const direct = rom && typeof rom.thumbnailUrl === 'string' ? rom.thumbnailUrl : '';
    const ordered = direct ? [direct].concat(fallback.filter((url) => url !== direct)) : fallback;
    const remote =
      acquire && typeof acquire.withThumbnailMirrors === 'function'
        ? acquire.withThumbnailMirrors(ordered)
        : ordered;
    const savedShot = typeof shot === 'string' && shot.startsWith('data:image/') ? shot : '';
    // Offline, remote box art cannot load. Keep the titled stand-in rather
    // than a run of broken-image errors. A quick-save screenshot is local.
    const urls = this._isOffline() ? [] : remote;
    if (!urls.length && !savedShot) return null;

    const img = document.createElement('img');
    img.className = 'rom-art';
    img.alt = '';
    img.hidden = true;
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    let index = 0;
    img.addEventListener('load', () => {
      img.hidden = false;
    });
    img.addEventListener('error', () => {
      index += 1;
      if (index < urls.length) {
        img.hidden = true;
        img.src = urls[index];
        return;
      }
      if (savedShot && img.src !== savedShot) {
        img.hidden = true;
        img.src = savedShot;
        return;
      }
      img.remove();
    });
    img.src = urls[0] || savedShot;
    return img;
  }

  _escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  _deepActive() {
    let active = document.activeElement;
    let guard = 0;
    while (active && active.shadowRoot && active.shadowRoot.activeElement && guard < 8) {
      active = active.shadowRoot.activeElement;
      guard += 1;
    }
    return active || null;
  }

  // The first paint is the one chance to place focus. A later repaint
  // must not pull it back. Typing in the search field is left alone.
  // On TV, a control this repaint removed still needs a card under the
  // remote, so focus moves to the first card.
  _focusGameList(card) {
    if (!card || this._listFocused) return;
    this._listFocused = true;
    const active = this._deepActive();
    if (active === this.shadowRoot.getElementById('searchInput')) return;
    const placeholder =
      !active ||
      active === document.body ||
      active === document.documentElement ||
      active.id === 'loadRomBtn' ||
      (active.classList && active.classList.contains('heyming-nav-toggle'));
    const remote = window.heymingRemote;
    if (remote && typeof remote.focusIfIdle === 'function') {
      remote.focusIfIdle(card, placeholder, true);
      return;
    }
    if (!placeholder) return;
    try {
      card.focus({ preventScroll: true, focusVisible: true });
    } catch (err) {
      card.focus();
    }
  }

  renderRoms(roms) {
    this._romWindow = roms;
    this._romShown = ROM_PAGE_SIZE;
    this._paintRomWindow();
  }

  _createRomTile(rom) {
    const tile = document.createElement('div');
    tile.className = 'rom-tile';
    const romCard = document.createElement('button');
    romCard.type = 'button';
    romCard.className = 'rom-card';
    const fullTitle = String(rom.title || '');
    const parts = this._titleParts(fullTitle);
    const title = this._escapeHtml(parts.name);
    const variant = this._escapeHtml(parts.variant);
    const description = this._escapeHtml(rom.description);
    const size = this._escapeHtml(rom.size);
    romCard.dataset.fullTitle = fullTitle;
    const saved = this._resumeFor(rom);
    if (fullTitle) romCard.setAttribute('aria-label', saved ? `Continue ${fullTitle}` : fullTitle);

    const sameAsTitle =
      rom.description === rom.title ||
      (rom.title && String(rom.description || '').endsWith(`: ${rom.title}`));
    romCard.innerHTML = `
        <div class="rom-title">${title}</div>
        ${variant ? `<div class="rom-variant">${variant}</div>` : ''}
        ${sameAsTitle ? '' : `<div class="rom-info">${description}</div>`}
        <div class="rom-size">${size}</div>
      `;
    const frame = document.createElement('div');
    frame.className = 'rom-art-frame';
    const art = this._romArt(rom, saved && saved.shot);
    if (art) frame.appendChild(art);
    // Every console gets a stand-in. Box art hides it once a URL loads;
    // a miss (BIOS dumps, 404s) keeps the title on the card.
    const placeholder = this._artPlaceholder(parts.name || fullTitle);
    frame.appendChild(placeholder);
    if (art) {
      art.addEventListener('load', () => {
        placeholder.hidden = true;
      });
    }
    romCard.prepend(frame);
    if (saved) {
      const badge = document.createElement('div');
      badge.className = 'rom-resume';
      badge.textContent = 'Continue';
      frame.after(badge);
    }
    romCard.addEventListener('click', () => this.loadRom(rom, { resume: !!saved }));
    tile.appendChild(romCard);
    if (!this.isTv && rom.downloadUrl) tile.appendChild(this._downloadControl(rom));
    return tile;
  }

  _appendRomSlice(start, end) {
    const roms = this._romWindow || [];
    const slice = roms.slice(start, end);
    const contentArea = this.shadowRoot.getElementById('contentArea');
    const romGrid = contentArea && contentArea.querySelector('.rom-grid');
    if (!romGrid || !slice.length) {
      this._paintRomWindow();
      return;
    }
    const fragment = document.createDocumentFragment();
    slice.forEach((rom) => fragment.appendChild(this._createRomTile(rom)));
    romGrid.appendChild(fragment);

    const shownCount = Math.min(this._romShown, roms.length);
    const more = contentArea.querySelector('[data-action="show-more"]');
    if (shownCount < roms.length) {
      if (more) more.textContent = `Show more (${shownCount} of ${roms.length})`;
    } else if (more) {
      more.remove();
    }

    if (window.heymingCounts && typeof window.heymingCounts.paintShadow === 'function') {
      window.heymingCounts.paintShadow(this.shadowRoot);
    }
    this._markSavedRoms(slice);
  }

  _paintRomWindow() {
    this._hideTitlePop();
    const prior = this._deepActive();
    const roms = this._romWindow || [];
    const shown = roms.slice(0, this._romShown);
    const contentArea = this.shadowRoot.getElementById('contentArea');
    if (!contentArea) return;
    const focusWasInList = !!(prior && contentArea.contains(prior));
    if (this._romRoving) {
      this._romRoving.dispose();
      this._romRoving = null;
    }

    const romGrid = document.createElement('div');
    romGrid.className = 'rom-grid';

    shown.forEach((rom) => {
      romGrid.appendChild(this._createRomTile(rom));
    });

    contentArea.innerHTML = '';
    contentArea.appendChild(romGrid);

    if (shown.length < roms.length) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'rom-more';
      more.dataset.action = 'show-more';
      more.textContent = `Show more (${shown.length} of ${roms.length})`;
      more.addEventListener('click', async () => {
        if (more.disabled) return;
        more.disabled = true;
        more.textContent = 'Loading…';
        await window.afterNextPaint();
        if (!more.isConnected) return;
        const prev = this._romShown;
        this._romShown += ROM_PAGE_SIZE;
        this._appendRomSlice(prev, this._romShown);
        if (more.isConnected) more.disabled = false;
      });
      contentArea.appendChild(more);
    }

    const lb = window.emulatorLeanback;
    const firstCard = romGrid.querySelector('.rom-card');
    const lostListFocus = focusWasInList && !prior.isConnected;
    if (lb && typeof lb.applyRovingTabindex === 'function') {
      this._romRoving = lb.applyRovingTabindex(romGrid, {
        selector: '.rom-card'
      });
      if (this.isTv && lostListFocus) this._romRoving.focusFirst();
      else if (!this.isTv) this._focusGameList(firstCard);
    } else if (this.isTv) {
      if (lostListFocus && firstCard) firstCard.focus({ preventScroll: false });
    } else {
      this._focusGameList(firstCard);
    }

    if (window.heymingCounts && typeof window.heymingCounts.paintShadow === 'function') {
      window.heymingCounts.paintShadow(this.shadowRoot);
    }

    if (firstCard && !this._romListReady) {
      this._romListReady = true;
      this.dispatchEvent(new CustomEvent('rom-list-ready', { bubbles: true }));
    }

    this._markSavedRoms(shown);
  }

  /**
   * A phone or tablet. The installed app keeps downloaded games in this
   * browser; a desktop still gets the same button, plus a file.
   */
  _phoneLike() {
    const ua = navigator.userAgent || '';
    if (/Android|iPhone|iPad|iPod/i.test(ua)) return true;
    const media = window.matchMedia;
    if (typeof media !== 'function') return false;
    try {
      return media('(pointer: coarse)').matches && !media('(any-pointer: fine)').matches;
    } catch (err) {
      return false;
    }
  }

  /** Discs and over-cap games leave the browser and download from Archive. */
  _externalDownload(rom) {
    const cfg = this.consoleConfig;
    if (!rom || !rom.downloadUrl) return true;
    if (cfg && cfg.iaExternalDownload && !cfg.iaAllowInBrowser) return true;
    return this._tooBigForBrowser(rom);
  }

  /**
   * @param {{ title?: string, name?: string, downloadUrl?: string }} rom
   */
  _downloadControl(rom) {
    const name = rom.title || rom.name || 'game';
    if (this._externalDownload(rom)) {
      const link = document.createElement('a');
      link.className = 'rom-download';
      link.href = rom.downloadUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Download';
      link.setAttribute('aria-label', `Download ${name}`);
      return link;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'rom-download';
    button.dataset.romUrl = rom.downloadUrl || '';
    button.textContent = 'Download';
    button.setAttribute('aria-label', `Download ${name}`);
    button.addEventListener('click', () => this.downloadRom(rom, button));
    return button;
  }

  /**
   * @param {HTMLButtonElement} button
   * @param {string} name
   */
  _markDownloadSaved(button, name) {
    if (!button) return;
    button.disabled = false;
    button.dataset.state = 'saved';
    button.textContent = 'Saved';
    button.setAttribute('aria-label', `Saved on this device, ${name}`);
  }

  /**
   * Games already stored for offline play show Saved. Missing hasCached
   * (the test stub, or a list with no Archive client) leaves the buttons alone.
   * @param {Array<{ title?: string, name?: string, downloadUrl?: string }>} roms
   */
  _markSavedRoms(roms) {
    const ia = this.iaClient;
    if (this.isTv || !ia || typeof ia.hasCached !== 'function') return;
    const generation = (this._savedGeneration = (this._savedGeneration || 0) + 1);
    const pending = (roms || []).filter(
      (rom) => rom && rom.downloadUrl && !this._externalDownload(rom)
    );
    Promise.all(
      pending.map(async (rom) => {
        try {
          return (await ia.hasCached(rom.downloadUrl)) ? rom : null;
        } catch (err) {
          return null;
        }
      })
    ).then((saved) => {
      if (generation !== this._savedGeneration || !this.shadowRoot) return;
      const buttons = this.shadowRoot.querySelectorAll('.rom-download[data-rom-url]');
      for (const rom of saved) {
        if (!rom || !rom.downloadUrl) continue;
        for (const button of buttons) {
          if (button.dataset.romUrl !== rom.downloadUrl) continue;
          if (button.dataset.state === 'busy') continue;
          this._markDownloadSaved(button, rom.title || rom.name || 'game');
        }
      }
    });
  }

  /**
   * Keep the ROM in this browser, then hand the visitor the file.
   * The cache is what the installed phone app plays offline. The file
   * is a best-effort extra so they can also open it somewhere else.
   * @param {{ title?: string, name?: string, downloadUrl?: string, fileExtension?: string }} rom
   * @param {HTMLButtonElement} button
   */
  async downloadRom(rom, button) {
    if (!button || button.dataset.state === 'busy') return;
    const name = rom.title || rom.name || 'game';
    if (this._externalDownload(rom)) {
      window.open(rom.downloadUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    button.dataset.state = 'busy';
    button.disabled = true;
    button.textContent = 'Saving…';
    await window.afterNextPaint();
    try {
      const ia = this.iaClient;
      if (!ia) throw new Error('ROM source unavailable.');
      const bytes = await ia.loadRom(rom);
      const cache = window.emulatorRomCache;
      let stored = false;
      if (cache && typeof cache.write === 'function' && rom.downloadUrl) {
        stored = await cache.write(rom.downloadUrl, bytes, {
          title: rom.title,
          name: rom.name,
          fileExtension: rom.fileExtension,
          consoleId: this.consoleId || ''
        });
      }
      const acquire = window.emulatorRomAcquire;
      const file =
        acquire && typeof acquire.fileFromRomBytes === 'function'
          ? acquire.fileFromRomBytes(bytes, rom)
          : new File([bytes], `${name}${rom.fileExtension || '.zip'}`);
      try {
        await this._offerRomFile(file);
      } catch (err) {
        if (!stored) throw err;
      }
      if (stored) this._markDownloadSaved(button, name);
      else {
        button.disabled = false;
        button.dataset.state = '';
        button.textContent = 'Download';
        button.setAttribute('aria-label', `Download ${name}`);
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        button.disabled = false;
        button.dataset.state = '';
        button.textContent = 'Download';
        return;
      }
      console.error('ROM download failed', err);
      button.disabled = false;
      button.dataset.state = 'error';
      button.textContent = 'Try again';
    }
  }

  /**
   * @param {File} file
   */
  async _offerRomFile(file) {
    const payload = { files: [file], title: file.name };
    const nav = navigator;
    let shareFiles = false;
    try {
      shareFiles =
        this._phoneLike() &&
        typeof nav.canShare === 'function' &&
        nav.canShare(payload) &&
        typeof nav.share === 'function';
    } catch (err) {
      shareFiles = false;
    }
    if (shareFiles) {
      try {
        await nav.share(payload);
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    this.shadowRoot.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async loadRom(rom, options) {
    this._hideTitlePop();
    const resume = !!(options && options.resume);
    if (typeof window.emulatorPushRomQuery === 'function') {
      window.emulatorPushRomQuery(rom, { resume });
    }
    const contentArea = this.shadowRoot.getElementById('contentArea');
    const restoreList = () => {
      if (typeof window.emulatorClearRomQuery === 'function') window.emulatorClearRomQuery();
      this.renderRoms(this.filteredRoms.length ? this.filteredRoms : this.allRoms);
    };

    const cfg = this.consoleConfig;
    if (cfg && typeof window.trackEmulatorGame === 'function') {
      window.trackEmulatorGame(cfg.id, rom.title || rom.name);
    }
    // Recording the play loads a script. The click must not wait on it.
    if (
      cfg &&
      window.heymingAnalytics &&
      typeof window.heymingAnalytics.whenCounts === 'function'
    ) {
      window.heymingAnalytics.whenCounts((counts) => {
        if (typeof counts.recordEmulatorPlay === 'function') {
          counts.recordEmulatorPlay(cfg.id, rom.title || rom.name);
        }
      });
    }
    if (cfg && cfg.iaExternalDownload && !cfg.iaAllowInBrowser) {
      this.showExternalDownload(rom, restoreList);
      return;
    }
    if (cfg && this._tooBigForBrowser(rom)) {
      this.showExternalDownload(rom, restoreList, { tooBigForBrowser: true });
      return;
    }

    if (this._romLoadController) this._romLoadController.abort();
    const controller = new AbortController();
    this._romLoadController = controller;

    try {
      if (contentArea) {
        contentArea.innerHTML =
          '<div class="loading rom-loading">' +
          '<div class="rom-crt" role="status" aria-live="polite">' +
          '<div class="rom-crt-bezel">' +
          '<p class="rom-crt-kicker"><span class="rom-crt-led" aria-hidden="true"></span> Now loading</p>' +
          `<p class="rom-crt-title">${this._escapeHtml(rom.title)}</p>` +
          '<div class="rom-crt-meter" aria-hidden="true"><div class="rom-crt-fill"></div></div>' +
          '<p class="rom-crt-status">Reading cartridge</p>' +
          '</div></div>' +
          '<div class="error-actions"><button type="button" data-action="cancel-rom">Cancel — back to game list</button></div></div>';
        contentArea.querySelector('[data-action="cancel-rom"]')?.addEventListener('click', () => {
          controller.abort();
          restoreList();
        });
      }

      // Let the browser paint the "Now loading" CRT before starting IndexedDB /
      // network / WASM boot so the tap's INP closes on the visual feedback frame.
      await window.afterNextPaint();
      if (controller.signal.aborted) return;

      const ia = this.iaClient;
      if (!ia) {
        throw new Error('ROM source unavailable.');
      }

      // A direct download reports bytes. The proxy does not, so until the
      // first progress event, show elapsed time. Without it a 30 MB game
      // looks frozen for the minute the proxy needs.
      const statusEl = contentArea && contentArea.querySelector('.rom-crt-status');
      const startedAt = Date.now();
      let sawProgress = false;
      const ticker = statusEl
        ? setInterval(() => {
            if (sawProgress) return;
            const secs = Math.floor((Date.now() - startedAt) / 1000);
            if (secs < 5) return;
            const mins = Math.floor(secs / 60);
            const clock = `${mins}:${String(secs % 60).padStart(2, '0')}`;
            statusEl.textContent = `Reading cartridge… ${clock}. Big games can take a few minutes.`;
          }, 1000)
        : 0;
      let romData;
      try {
        romData = await ia.loadRom(rom, {
          signal: controller.signal,
          onProgress: (progress) => {
            if (!progress || !progress.received) return;
            sawProgress = true;
            const paint = window.emulatorRomCache && window.emulatorRomCache.paintProgress;
            if (paint) paint(contentArea, progress);
          }
        });
      } finally {
        if (ticker) clearInterval(ticker);
      }
      if (controller.signal.aborted) return;

      // Wrap in a File so EmulatorJS sees a real filename — libretro cores
      // detect format from the suffix. Shared helper keeps deep-link and
      // browser paths identical.
      const acquire = window.emulatorRomAcquire;
      const romFile =
        acquire && typeof acquire.fileFromRomBytes === 'function'
          ? acquire.fileFromRomBytes(romData, rom)
          : new File([romData], `${rom.title}${rom.fileExtension || '.zip'}`, {
              type:
                (rom.fileExtension || '.zip') === '.zip'
                  ? 'application/zip'
                  : 'application/octet-stream'
            });

      this.closeBrowser();

      if (typeof window.launchEmulator === 'function') {
        window.launchEmulator(romFile, romFile.name, { tracked: true, resume });
      } else {
        console.error('launchEmulator not available on window');
        alert('Emulator not ready. Please reload the page and try again.');
      }
    } catch (error) {
      if (controller.signal.aborted || (error && error.name === 'AbortError')) return;
      console.error('Error loading ROM:', error);
      const canDownload = !!(cfg && cfg.iaBaseUrl && rom.downloadUrl);
      const downloadAction = canDownload
        ? `<a class="primary" href="${this._escapeHtml(
            rom.downloadUrl
          )}" target="_blank" rel="noopener noreferrer">Download instead</a>` +
          '<button type="button" data-action="load-local">Load saved ROM</button>'
        : '';
      if (contentArea) {
        contentArea.innerHTML =
          `<div class="error">Could not load ${this._escapeHtml(rom.title)}.` +
          '<div class="error-detail">Try again, or download the file and load it from your device.</div>' +
          '<div class="error-actions">' +
          '<button type="button" class="primary" data-action="retry-rom">Try again</button>' +
          downloadAction +
          '<button type="button" data-action="back-list">Back to list</button>' +
          '</div></div>';
        contentArea.querySelector('[data-action="retry-rom"]')?.addEventListener('click', () => {
          this.loadRom(rom);
        });
        contentArea
          .querySelector('[data-action="back-list"]')
          ?.addEventListener('click', restoreList);
        contentArea.querySelector('[data-action="load-local"]')?.addEventListener('click', () => {
          this.closeBrowser();
          if (typeof window.openEmulatorRomPicker === 'function') window.openEmulatorRomPicker();
          else document.getElementById('romFileInput')?.click();
        });
      } else {
        alert('Could not load this game. Try again or load a saved file.');
      }
    } finally {
      if (this._romLoadController === controller) this._romLoadController = null;
    }
  }

  /** True when the console caps in-page play and this game's size label is over it. */
  _tooBigForBrowser(rom) {
    const acquire = window.emulatorRomAcquire;
    return !!(acquire && acquire.exceedsInBrowserLimit(this.consoleConfig, rom));
  }

  /** Hand the user the Archive URL, then offer the local file picker. */
  showExternalDownload(rom, restoreList, opts) {
    const contentArea = this.shadowRoot.getElementById('contentArea');
    if (!contentArea) return;

    const cfg = this.consoleConfig;
    const tooBig = !!(opts && opts.tooBigForBrowser);
    const isDisc = !!(cfg && cfg.iaExternalDownload);
    const sizeLabel =
      rom.size && rom.size !== 'Unknown'
        ? rom.size
        : isDisc
        ? 'often 100–500+ MB'
        : 'size unavailable';
    const href = rom.downloadUrl || '#';
    const explanation = tooBig
      ? `This game is over ${cfg.iaInBrowserMaxMB} MB, too big to load in the page. Download it from Internet Archive in a new tab, then load the saved file here.`
      : isDisc
      ? `${this._escapeHtml(
          cfg.title
        )} discs are too large to load in the page. Download from Internet Archive in a new tab, then load the saved file here. Chromebooks with little disk space may not have room.`
      : 'Download this ROM directly from Internet Archive, then load the saved file here.';

    contentArea.innerHTML = `
      <div class="external-download">
        <h3>${this._escapeHtml(rom.title)}</h3>
        <p class="size-line">${isDisc ? 'Disc image' : 'ROM'} size: ${this._escapeHtml(
      sizeLabel
    )}</p>
        <p>${explanation}</p>
        <div class="external-actions">
          <a class="buttonish primary" data-action="open-ia" href="${this._escapeHtml(
            href
          )}" target="_blank" rel="noopener noreferrer">Download from Internet Archive</a>
          <button type="button" class="primary" data-action="load-local">I have the file — load it</button>
          <button type="button" data-action="back-list">Back to list</button>
        </div>
        <p class="drop-hint">${
          cfg && cfg.discSets
            ? 'Or drag and drop your saved disc file(s) here — drop all discs together for multi-disc games.'
            : 'Or drag and drop your saved file here.'
        }</p>
      </div>
    `;

    contentArea.querySelector('[data-action="back-list"]')?.addEventListener('click', restoreList);
    contentArea.querySelector('[data-action="load-local"]')?.addEventListener('click', () => {
      this.closeBrowser();
      if (typeof window.openEmulatorRomPicker === 'function') window.openEmulatorRomPicker();
      else document.getElementById('romFileInput')?.click();
    });
  }

  // Fuzzy match score (higher = better, 0 = no match). Borrowed from
  // the sega rom browser since it already scored exact substring hits
  // ahead of in-order character matches and was the better UX of the two.
  _scoreNormalized(t, q) {
    if (!q || !t) return 0;

    if (t.includes(q)) return 1000 + (1000 - t.indexOf(q));

    let ti = 0;
    let qi = 0;
    let score = 0;
    let consecutive = 0;

    while (ti < t.length && qi < q.length) {
      if (t[ti] === q[qi]) {
        consecutive++;
        score += 10 + consecutive * 5;
        if (ti === 0 || /[\s([,+]/.test(t[ti - 1])) score += 20;
        qi++;
      } else {
        consecutive = 0;
      }
      ti++;
    }

    return qi === q.length ? score : 0;
  }

  fuzzyScore(text, query) {
    return this._scoreNormalized(normalizeSearchText(text), normalizeSearchText(query));
  }

  _announceSearchCount(count) {
    const status = this.shadowRoot && this.shadowRoot.getElementById('searchStatus');
    if (!status || !this.allRoms.length) return;
    status.textContent = count === 1 ? '1 result' : `${count} results`;
  }

  handleSearch(query) {
    const normQuery = normalizeSearchText(query);
    if (!normQuery) {
      this.filteredRoms = [...this.allRoms];
    } else {
      const scored = [];
      for (let i = 0; i < this.allRoms.length; i++) {
        const rom = this.allRoms[i];
        if (rom._normTitle === undefined) rom._normTitle = normalizeSearchText(rom.title);
        if (rom._normName === undefined) rom._normName = normalizeSearchText(rom.name);
        let score = this._scoreNormalized(rom._normTitle, normQuery);
        if (rom._normName !== rom._normTitle) {
          const nameScore = this._scoreNormalized(rom._normName, normQuery);
          if (nameScore > score) score = nameScore;
        }
        if (score > 0) scored.push({ rom, score });
      }
      scored.sort((a, b) => b.score - a.score);
      this.filteredRoms = scored.map(({ rom }) => rom);
    }
    this.renderRoms(this.filteredRoms);
    this._announceSearchCount(this.filteredRoms.length);
  }
}

customElements.define('rom-browser', RomBrowserElement);
window.RomBrowserElement = RomBrowserElement;
