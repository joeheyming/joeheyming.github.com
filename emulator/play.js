// Play path for the /emulator/ shell, loaded by launch.js once a game is
// chosen. `window.emulatorPlay.play(romSource, cfg, opts)` swaps the boot
// card for the game container, mounts the play chrome, and hands the ROM to
// Ruffle or emulatorEjsMount. Nothing here runs on the first screen.
(function () {
  'use strict';

  function isTv() {
    const lb = window.emulatorLeanback;
    return !!(lb && lb.isTv);
  }

  /**
   * A phone has no keyboard to hint at. A touchscreen laptop still does:
   * the primary pointer stays fine. Same gate Doom uses for its card.
   */
  function keyboardLikely() {
    if (isTv()) return false;
    const media = window.matchMedia;
    const coarseOnly =
      typeof media === 'function' &&
      media('(pointer: coarse)').matches &&
      !media('(any-pointer: fine)').matches;
    const mobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
      navigator.userAgent || ''
    );
    return !coarseOnly && !mobileUA;
  }

  function escapeHtml(value) {
    return String(value).replace(
      /[&<>"']/g,
      (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])
    );
  }

  /**
   * Keys chip in the top-right cluster, immediately left of Chat. The list
   * drops down from the chip. Phones never get it.
   * @param {{ controls?: { label: string, key: string }[] }} cfg
   */
  /**
   * True when a listed control already claims this key, so the Keys toggle
   * must leave it for the game.
   * @param {{ key?: string }[]} rows
   * @param {string} token
   */
  function keyIsReserved(rows, token) {
    return rows.some((row) =>
      String(row.key || '')
        .split(/\s*\/\s*/)
        .some((part) => part === token)
    );
  }

  function mountKeyHelp(cfg) {
    document.getElementById('emu-key-help')?.remove();
    const rows = Array.isArray(cfg.controls) ? cfg.controls.slice() : [];
    // Space toggles fast forward. EmulatorJS does not bind that key itself.
    if (cfg.ejsCore) rows.push({ label: 'Fast forward', key: 'Space' });
    // Grave accent is unbound in EmulatorJS's default map. Flash games take
    // whatever keys the movie asks for, so they keep it.
    const backtickToggles = cfg.player !== 'ruffle' && !keyIsReserved(rows, '`');
    if (backtickToggles) rows.push({ label: 'Keys list', key: '`' });
    const overlay = document.querySelector('.share-overlay');
    if (!overlay || !keyboardLikely() || !rows.length) return;

    const root = document.createElement('div');
    root.id = 'emu-key-help';
    root.className = 'emu-keys';
    root.innerHTML =
      '<button type="button" class="emu-keys__chip" aria-expanded="false" aria-controls="emu-key-help-panel">Keys</button>' +
      '<div class="emu-keys__panel" id="emu-key-help-panel" hidden>' +
      '<p class="emu-keys__title">Keyboard</p><ul>' +
      rows
        .map((row) => {
          const button = row.button == null ? '' : ` data-ejs-button="${row.button}"`;
          return (
            `<li${button}><span>${escapeHtml(row.label)}</span>` +
            `<kbd>${escapeHtml(row.key)}</kbd></li>`
          );
        })
        .join('') +
      '</ul></div>';

    const chip = root.querySelector('.emu-keys__chip');
    const panel = root.querySelector('.emu-keys__panel');
    const toggle = () => {
      const open = panel.hidden;
      panel.hidden = !open;
      chip.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    chip.addEventListener('click', toggle);
    if (backtickToggles) {
      window.addEventListener(
        'keydown',
        (event) => {
          if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
          if (event.key !== '`' && event.code !== 'Backquote') return;
          const target = event.target;
          const tag = target && target.tagName;
          if (
            tag === 'INPUT' ||
            tag === 'TEXTAREA' ||
            tag === 'SELECT' ||
            (target && target.isContentEditable)
          ) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          toggle();
        },
        true
      );
    }

    const chat = overlay.querySelector('.live-chat');
    if (chat) overlay.insertBefore(root, chat);
    else overlay.prepend(root);
  }

  async function unlockGameAudio() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) {
      try {
        const ctx = new Ctx();
        if (ctx.state === 'suspended') await ctx.resume();
      } catch {
        /* ignore */
      }
    }
    document.querySelectorAll('audio, video').forEach((el) => {
      el.muted = false;
      const play = el.play && el.play();
      if (play && typeof play.catch === 'function') play.catch(() => {});
    });
    const btn = document.getElementById('emu-sound-btn');
    if (btn) btn.textContent = 'Sound on — click the game if still silent';
  }

  /**
   * @param {{ showSaveStates?: boolean, audioUnlock?: boolean, audioNote?: string }} cfg
   * @param {() => void} onExit
   */
  function mountPlayChrome(cfg, onExit) {
    let bar = document.getElementById('emu-play-chrome');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'emu-play-chrome';
      document.body.appendChild(bar);
    }
    const bits = [];
    if (cfg.showSaveStates) {
      bits.push(
        '<button type="button" class="emu-chrome-btn" id="emu-save-btn">Save (F5)</button>'
      );
      bits.push(
        '<button type="button" class="emu-chrome-btn" id="emu-load-btn">Load (F9)</button>'
      );
      bits.push(
        '<span class="emu-chrome-note">Quick save — not the in-game memory card menu.</span>'
      );
    }
    if (cfg.audioUnlock || cfg.audioNote) {
      bits.push(
        '<button type="button" class="emu-chrome-btn" id="emu-sound-btn">Sound off — click to enable</button>'
      );
    }
    // Web leaves through the breadcrumb bar. TV hides that bar, so the exit
    // stays on the play chrome, pushed clear of Save.
    if (isTv()) {
      bits.push(
        '<button type="button" class="emu-chrome-btn emu-chrome-exit" id="emu-game-list-btn">Back to game list</button>'
      );
    }
    bar.innerHTML = bits.join('');
    bar.hidden = bits.length === 0;
    // The bar gets its own strip under the game, so it never sits on the
    // on-screen pad or EmulatorJS's own toolbar.
    document.getElementById('game-container')?.classList.toggle('has-play-chrome', !bar.hidden);

    document.getElementById('emu-game-list-btn')?.addEventListener('click', onExit);
    document.getElementById('emu-sound-btn')?.addEventListener('click', unlockGameAudio);
    document.getElementById('emu-save-btn')?.addEventListener('click', () => {
      window.emulatorEjsMount?.saveQuickState();
    });
    document.getElementById('emu-load-btn')?.addEventListener('click', () => {
      window.emulatorEjsMount?.loadQuickState();
    });
    document.getElementById('game-container')?.addEventListener(
      'pointerdown',
      () => {
        if (cfg.audioUnlock || cfg.audioNote) unlockGameAudio();
      },
      { once: true }
    );
  }

  /** @param {Blob} romSource */
  async function mountRuffle(romSource) {
    const game = document.getElementById('game');
    const RufflePlayer = window.RufflePlayer;
    if (!game || !RufflePlayer || typeof RufflePlayer.newest !== 'function') {
      if (game) game.textContent = 'Flash player failed to load. Reload and try again.';
      return;
    }
    game.replaceChildren();
    const player = RufflePlayer.newest().createPlayer();
    player.style.width = '100%';
    player.style.height = '100%';
    game.appendChild(player);
    const url = URL.createObjectURL(romSource);
    try {
      await player.ruffle().load(url);
    } catch (err) {
      URL.revokeObjectURL(url);
      game.textContent = 'Could not start this Flash game.';
      console.error(err);
    }
  }

  /**
   * Count this console toward the hub achievements. The page's own app
   * id is the console (nes, gba, …), so the hub entries are unlocked by
   * name rather than by the current page.
   * @param {string} consoleId
   */
  function noteConsolePlay(consoleId) {
    const api = window.heymingAchievements;
    return import('/play-progress.js').then(async function (progress) {
      progress.note(localStorage, 'emulator', consoleId);
      if (!api || typeof api.unlockForApp !== 'function') return;
      await api.unlockForApp('emulator', 'first-action');
      if (progress.count(localStorage, 'emulator') >= 3) {
        await api.unlockForApp('emulator', 'three-consoles');
      }
    });
  }

  /**
   * @param {Blob} romSource
   * @param {{ id: string, player?: string }} cfg
   * @param {{ romName: string, title: string, biosFile: File | null, onExit: () => void, resume?: boolean }} opts
   */
  async function play(romSource, cfg, opts) {
    if (typeof window.prependBaseTitle === 'function') window.prependBaseTitle(opts.title);

    const bootEl = document.getElementById('boot');
    const gameContainer = document.getElementById('game-container');
    if (bootEl) bootEl.classList.add('hidden');
    if (gameContainer) gameContainer.classList.add('visible');
    document.documentElement.dataset.gamepadNav = 'game';

    // Unlock once per console lander app id (derived from the registry).
    if (Object.keys(window.EMULATOR_CONSOLES || {}).includes(cfg.id)) {
      window.heymingAchievements?.unlockForCurrentApp('first-action');
      void noteConsolePlay(cfg.id);
    }

    mountPlayChrome(cfg, opts.onExit);
    mountKeyHelp(cfg);

    if (cfg.player === 'ruffle') {
      await mountRuffle(romSource);
      return;
    }

    const mountApi = window.emulatorEjsMount;
    // Claim F5 before the core finishes starting. Otherwise the browser
    // treats it as reload and throws the game away.
    if (mountApi && typeof mountApi.installSaveHotkeys === 'function') {
      mountApi.installSaveHotkeys();
    }
    if (!mountApi || typeof mountApi.mount !== 'function') {
      console.error('emulatorPlay: emulatorEjsMount missing after loading the play scripts.');
      return;
    }
    mountApi.mount({
      cfg,
      romSource,
      romName: opts.romName,
      title: opts.title,
      biosFile: opts.biosFile,
      onExit: opts.onExit,
      resume: !!opts.resume
    });
  }

  window.emulatorPlay = { play };
})();
