// Keys sheet for the /emulator/ play path. The Keys chip in the top-right
// cluster opens it. Each console button is a row with two cells: click its
// key and press a new one, or click its pad button and press a gamepad
// button. Both are written into EmulatorJS's own control map (the one its
// Control Settings menu edits, saved per game in this browser), so there is
// one set of bindings. Save, load, fast forward, and the Keys toggle are this
// site's shortcuts and live in ejs-mount.js.
(function () {
  'use strict';

  /** EmulatorJS's default keyboard map: key name to button index. */
  const DEFAULT_KEY_BUTTON = {
    X: 0,
    S: 1,
    V: 2,
    Enter: 3,
    Z: 8,
    A: 9,
    Q: 10,
    E: 11,
    Tab: 12,
    R: 13,
    H: 16,
    F: 17,
    G: 18,
    T: 19,
    L: 20,
    J: 21,
    K: 22,
    I: 23
  };

  /** Default key per button, for the sheet before the core has its map. */
  const DEFAULT_BUTTON_KEY = {
    0: 88,
    1: 83,
    2: 86,
    3: 13,
    4: 38,
    5: 40,
    6: 37,
    7: 39,
    8: 90,
    9: 65,
    10: 81,
    11: 69,
    12: 9,
    13: 82,
    16: 72,
    17: 70,
    18: 71,
    19: 84,
    20: 76,
    21: 74,
    22: 75,
    23: 73
  };

  /** Analog axes are split into one button per direction. */
  const AXIS_DIRECTION = {
    16: 'right',
    17: 'left',
    18: 'down',
    19: 'up',
    20: 'right',
    21: 'left',
    22: 'down',
    23: 'up'
  };

  /** EmulatorJS's gamepad button names, by standard Gamepad button index. */
  const PAD_BUTTON_NAMES = {
    0: 'BUTTON_1',
    1: 'BUTTON_2',
    2: 'BUTTON_3',
    3: 'BUTTON_4',
    4: 'LEFT_TOP_SHOULDER',
    5: 'RIGHT_TOP_SHOULDER',
    6: 'LEFT_BOTTOM_SHOULDER',
    7: 'RIGHT_BOTTOM_SHOULDER',
    8: 'SELECT',
    9: 'START',
    10: 'LEFT_STICK',
    11: 'RIGHT_STICK',
    12: 'DPAD_UP',
    13: 'DPAD_DOWN',
    14: 'DPAD_LEFT',
    15: 'DPAD_RIGHT'
  };

  const PAD_AXIS_NAMES = ['LEFT_STICK_X', 'LEFT_STICK_Y', 'RIGHT_STICK_X', 'RIGHT_STICK_Y'];

  /**
   * Same press point EmulatorJS uses for an axis. Passed to gamepad-core as
   * both the button threshold and the axis dead zone.
   */
  const PAD_AXIS_PRESS = 0.5;

  /**
   * gamepad-core.js is an ES module and this file is a classic script, so it
   * is imported on demand: when the Keys sheet opens, and again before a pad
   * capture starts. Until it resolves, pad inputs read as nothing.
   * @type {{ buttonDown: (button: unknown, threshold?: number) => boolean, axisDigital: (value: number, deadzone?: number) => number, readGamepads: (nav?: Navigator) => (Gamepad | null)[] } | null}
   */
  let padCore = null;
  /** @type {Promise<void> | null} */
  let padCoreLoad = null;

  /** @returns {Promise<void>} */
  function loadPadCore() {
    if (!padCoreLoad) {
      padCoreLoad = import('/gamepad-core.js').then(
        (mod) => {
          padCore = mod;
        },
        (err) => {
          padCoreLoad = null;
          throw err;
        }
      );
    }
    return padCoreLoad;
  }

  /** @param {number} index */
  function padButtonLabel(index) {
    return PAD_BUTTON_NAMES[index] || 'GAMEPAD_' + index;
  }

  /**
   * Every pad input held or pushed past the press point right now, keyed so a
   * press can be told apart from one that was already down when capture began.
   * @param {(Gamepad | null)[]} pads
   * @returns {{ key: string, label: string }[]}
   */
  function padInputs(pads) {
    const inputs = [];
    if (!padCore) return inputs;
    (pads || []).forEach((pad, slot) => {
      if (!pad) return;
      (pad.buttons || []).forEach((button, index) => {
        if (padCore.buttonDown(button, PAD_AXIS_PRESS)) {
          inputs.push({ key: slot + ':b' + index, label: padButtonLabel(index) });
        }
      });
      (pad.axes || []).forEach((value, index) => {
        const direction = padCore.axisDigital(value, PAD_AXIS_PRESS);
        if (direction) {
          const sign = direction > 0 ? '+1' : '-1';
          const name = PAD_AXIS_NAMES[index] || 'EXTRA_STICK_' + index;
          inputs.push({ key: slot + ':a' + index + sign, label: name + ':' + sign });
        }
      });
    });
    return inputs;
  }

  /**
   * The first pad input that was not already down in the baseline, or null.
   * @param {Set<string>} baseline keys from padInputs when capture began
   * @param {(Gamepad | null)[]} pads
   * @returns {string | null} EmulatorJS's label, such as BUTTON_2 or LEFT_STICK_X:+1
   */
  function padPress(baseline, pads) {
    for (const input of padInputs(pads)) {
      if (!baseline.has(input.key)) return input.label;
    }
    return null;
  }

  /**
   * @param {(Gamepad | null)[]} pads
   * @returns {Set<string>}
   */
  function padHeld(pads) {
    return new Set(padInputs(pads).map((input) => input.key));
  }

  /**
   * @param {string} value a saved label such as BUTTON_2, or ''
   * @returns {string} text for the sheet
   */
  function padLabelText(value) {
    if (!value) return 'None';
    const text = String(value).replace(/_/g, ' ').replace(':', ' ').toLowerCase();
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  /** Consoles whose left stick is how you walk. */
  const STICK_CORES = new Set(['n64', 'psx', 'psp', 'flycast']);

  /** The site shortcuts' keys before ejs-mount.js has loaded. */
  const SITE_DEFAULTS = { save: 116, load: 120, fastForward: 32, keysList: 192, blow: 77 };

  const SITE_ROWS = [
    { site: 'save', label: 'Save state' },
    { site: 'load', label: 'Load state' },
    { site: 'fastForward', label: 'Fast forward' },
    { site: 'keysList', label: 'Keys list' }
  ];

  /** EmulatorJS's own key names, for values saved before setupKeys runs. */
  const EJS_KEY_NAMES = {
    backspace: 8,
    tab: 9,
    enter: 13,
    shift: 16,
    ctrl: 17,
    alt: 18,
    escape: 27,
    space: 32,
    'page up': 33,
    'page down': 34,
    end: 35,
    home: 36,
    'left arrow': 37,
    'up arrow': 38,
    'right arrow': 39,
    'down arrow': 40,
    insert: 45,
    delete: 46,
    'semi-colon': 186,
    'equal sign': 187,
    comma: 188,
    dash: 189,
    period: 190,
    'forward slash': 191,
    'grave accent': 192,
    'open bracket': 219,
    backslash: 220,
    'close bracket': 221,
    'single quote': 222
  };

  const KEY_LABELS = {
    8: 'Backspace',
    9: 'Tab',
    13: 'Enter',
    16: 'Shift',
    17: 'Ctrl',
    18: 'Alt',
    27: 'Esc',
    32: 'Space',
    33: 'Page Up',
    34: 'Page Down',
    35: 'End',
    36: 'Home',
    37: '←',
    38: '↑',
    39: '→',
    40: '↓',
    45: 'Insert',
    46: 'Delete',
    186: ';',
    187: '=',
    188: ',',
    189: '-',
    190: '.',
    191: '/',
    192: '`',
    219: '[',
    220: '\\',
    221: ']',
    222: "'"
  };

  /**
   * @param {unknown} value a keyCode, or an EmulatorJS key name
   * @returns {number}
   */
  function toKeyCode(value) {
    if (typeof value === 'number') return Number.isInteger(value) && value > 0 ? value : 0;
    if (typeof value !== 'string' || !value) return 0;
    const word = value.toLowerCase();
    if (/^\d+$/.test(word)) return Number(word);
    if (EJS_KEY_NAMES[word]) return EJS_KEY_NAMES[word];
    if (/^[a-z0-9]$/.test(word)) return word.toUpperCase().charCodeAt(0);
    let match = /^f(\d{1,2})$/.exec(word);
    if (match) return 111 + Number(match[1]);
    match = /^numpad (\d)$/.exec(word);
    if (match) return 96 + Number(match[1]);
    return 0;
  }

  /**
   * @param {number} keyCode
   * @returns {string}
   */
  function keyLabel(keyCode) {
    if (!keyCode) return 'None';
    if (KEY_LABELS[keyCode]) return KEY_LABELS[keyCode];
    if ((keyCode >= 48 && keyCode <= 57) || (keyCode >= 65 && keyCode <= 90)) {
      return String.fromCharCode(keyCode);
    }
    if (keyCode >= 96 && keyCode <= 105) return 'Num ' + (keyCode - 96);
    if (keyCode >= 112 && keyCode <= 123) return 'F' + (keyCode - 111);
    return 'Key ' + keyCode;
  }

  /**
   * "L / R triggers" names two buttons that share the trailing word.
   * @param {string} label
   * @param {number} count
   * @returns {string[]}
   */
  function splitLabels(label, count) {
    const parts = label.split(/\s*\/\s*/);
    if (parts.length !== count) return [];
    const last = parts[parts.length - 1].split(' ');
    const first = parts[0].split(' ');
    if (last.length > first.length) {
      const tail = last.slice(first.length).join(' ');
      return parts.map((part, i) => (i === parts.length - 1 ? part : part + ' ' + tail));
    }
    return parts;
  }

  /**
   * Rows for the sheet, from the console's control table. A row that names
   * EmulatorJS default keys becomes one editable row per button. Prose
   * ("Mouse or touch") stays as a note. Save and load belong to the site
   * rows at the end.
   * @param {{ ejsCore?: string, controls?: { label: string, key: string }[] }} cfg
   * @returns {{ button?: number, site?: string, label: string, note?: string }[]}
   */
  function bindingRows(cfg) {
    const rows = [];
    const seen = new Set();
    const push = (button, label) => {
      if (seen.has(button)) return;
      seen.add(button);
      rows.push({ button, label });
    };
    const pushPad = (label) => {
      push(4, label + ' up');
      push(5, label + ' down');
      push(6, label + ' left');
      push(7, label + ' right');
    };
    const stick = cfg && STICK_CORES.has(cfg.ejsCore);
    if (cfg && cfg.ejsCore === 'n64') pushPad('D-Pad');
    for (const row of (cfg && cfg.controls) || []) {
      const keys = String(row.key || '').split(/\s*\/\s*/);
      if (keys.every((key) => /^F\d+$/.test(key))) continue;
      if (keys[0] === 'Arrow keys' && /d-pad/i.test(row.label)) {
        pushPad(row.label);
        continue;
      }
      const buttons = keys.map((key) => DEFAULT_KEY_BUTTON[key]);
      if (buttons.every((button) => button != null)) {
        const labels = splitLabels(row.label, keys.length);
        if (labels.length) {
          buttons.forEach((button, i) => push(button, labels[i]));
        } else if (keys.length === 1) {
          push(buttons[0], row.label);
        } else {
          buttons.forEach((button) =>
            push(button, row.label + ' ' + (AXIS_DIRECTION[button] || button))
          );
        }
        continue;
      }
      if (stick && /^Analog/.test(row.label)) {
        const prose = keys.filter((key) => key !== 'Arrow keys');
        if (prose.length) rows.push({ label: row.label, note: prose.join(' / ') });
        continue;
      }
      rows.push({ label: row.label, note: row.key });
    }
    if (stick) {
      push(19, 'Analog stick up');
      push(18, 'Analog stick down');
      push(17, 'Analog stick left');
      push(16, 'Analog stick right');
    }
    if (cfg && cfg.ejsCore) {
      for (const row of SITE_ROWS) rows.push({ site: row.site, label: row.label });
    }
    if (cfg && cfg.ejsCore === 'nds') rows.push({ site: 'blow', label: 'Blow into mic' });
    return rows;
  }

  function mountApi() {
    return window.emulatorEjsMount || null;
  }

  /** @returns {object | null} the running EmulatorJS instance, once its key map exists */
  function liveEmulator() {
    const emu = window.EJS_emulator;
    if (!emu || !emu.started || !emu.controls || !emu.controls[0]) return null;
    return emu;
  }

  /**
   * @param {{ button?: number, site?: string }} row
   * @returns {number}
   */
  function boundKey(row) {
    if (row.site) {
      const api = mountApi();
      const keys = api && typeof api.siteKeys === 'function' ? api.siteKeys() : SITE_DEFAULTS;
      return keys[row.site] || 0;
    }
    const emu = liveEmulator();
    if (!emu) return DEFAULT_BUTTON_KEY[row.button] || 0;
    const control = emu.controls[0][row.button];
    return control ? toKeyCode(control.value) : 0;
  }

  function siteShortcutsOn() {
    try {
      return window.localStorage.getItem('emu-site-shortcuts') !== 'off';
    } catch (err) {
      return true;
    }
  }

  /**
   * @param {number} button
   * @returns {string} the pad button's name in the sheet, or a dash before the game runs
   */
  function padText(button) {
    const emu = liveEmulator();
    if (!emu) return '—';
    const control = emu.controls[0][button];
    return padLabelText(control && control.value2 ? String(control.value2) : '');
  }

  function escapeHtml(value) {
    return String(value).replace(
      /[&<>"']/g,
      (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])
    );
  }

  function rowId(row) {
    return row.site ? 'site:' + row.site : 'button:' + row.button;
  }

  function editableTarget(target) {
    const tag = target && target.tagName;
    return (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      !!(target && target.isContentEditable)
    );
  }

  /** @type {{ cfg: object, rows: object[], root: HTMLElement, chip: HTMLElement, sheet: HTMLElement, listening: string | null, hint: string, swallowUp: number, padTimer: number, padBaseline: Set<string> | null } | null} */
  let state = null;

  function findRow(id) {
    return state ? state.rows.find((row) => rowId(row) === id) || null : null;
  }

  /** @param {string | null} id */
  function isPadId(id) {
    return typeof id === 'string' && id.indexOf('pad:') === 0;
  }

  /**
   * The row a sheet id belongs to. A pad id (pad:N) names the same button row
   * as its keyboard id (button:N).
   * @param {string} id
   */
  function rowForId(id) {
    return findRow(isPadId(id) ? 'button:' + id.slice(4) : id);
  }

  /** @returns {(Gamepad | null)[]} */
  function readPads() {
    if (!padCore) return [];
    return Array.from(padCore.readGamepads(navigator));
  }

  /**
   * Bumped whenever a capture stops, so a module load that resolves after the
   * user has moved on does not start polling for a row that is no longer waiting.
   */
  let padSession = 0;

  function stopPadCapture() {
    padSession += 1;
    if (!state) return;
    if (state.padTimer) window.clearInterval(state.padTimer);
    state.padTimer = 0;
    state.padBaseline = null;
  }

  /**
   * Poll the pads until one input goes down that was not already held when
   * capture began. Called by the timer, and directly by tests.
   * @returns {boolean} true when a press was captured
   */
  function tickPadCapture() {
    if (!state || !state.padBaseline || !isPadId(state.listening)) return false;
    const label = padPress(state.padBaseline, readPads());
    if (!label) return false;
    const id = state.listening;
    assignPad(id, label);
    render();
    refocus(`[data-bind="${id}"]`);
    return true;
  }

  /**
   * Begin polling once gamepad-core has loaded. The baseline is whatever is
   * already held at that moment, so a button held down before this point is
   * never captured.
   */
  function startPadCapture() {
    stopPadCapture();
    if (!state) return;
    const session = padSession;
    loadPadCore().then(
      () => {
        if (!state || session !== padSession || !isPadId(state.listening)) return;
        state.padBaseline = padHeld(readPads());
        state.padTimer = window.setInterval(tickPadCapture, 25);
      },
      () => {
        if (!state || session !== padSession) return;
        state.hint = 'Gamepad support did not load. Try again.';
        state.listening = null;
        render();
      }
    );
  }

  /**
   * Switch which row is waiting for input, and stop any pad polling left over
   * from the previous one.
   * @param {string | null} id
   */
  function setListening(id) {
    stopPadCapture();
    if (!state) return;
    state.listening = id;
    if (isPadId(id)) startPadCapture();
  }

  /**
   * Write a pad label into EmulatorJS's control map, the same field its own
   * Control Settings writes. Takes the label from any other button first.
   * @param {string} id
   * @param {string} label a label such as BUTTON_2, or '' to clear
   */
  function assignPad(id, label) {
    const row = rowForId(id);
    if (!row || row.button == null) return;
    const emu = liveEmulator();
    stopPadCapture();
    state.listening = null;
    if (!emu) return;
    const moved = [];
    if (label) {
      for (let button = 0; button < 30; button += 1) {
        const control = emu.controls[0][button];
        if (!control || button === row.button || control.value2 !== label) continue;
        const other = state.rows.find((r) => r.button === button);
        if (other) moved.push(other.label);
        control.value2 = '';
      }
    }
    if (!emu.controls[0][row.button]) emu.controls[0][row.button] = {};
    emu.controls[0][row.button].value2 = label;
    persistEmulator();
    if (!label) state.hint = `${row.label} has no pad button now.`;
    else if (moved.length) {
      state.hint = `${row.label} is ${padLabelText(label)}. Took it from ${moved.join(', ')}.`;
    } else state.hint = `${row.label} is ${padLabelText(label)}.`;
  }

  /**
   * Take this key off every other row, so one key never drives two buttons.
   * @param {number} keyCode
   * @param {string} keepId
   * @returns {string[]} labels the key was moved from
   */
  function freeKey(keyCode, keepId) {
    const moved = [];
    const emu = liveEmulator();
    const api = mountApi();
    for (const row of state.rows) {
      if (row.note != null || rowId(row) === keepId || boundKey(row) !== keyCode) continue;
      moved.push(row.label);
      if (row.site) {
        if (api && typeof api.setSiteKey === 'function') api.setSiteKey(row.site, null);
      } else if (emu && emu.controls[0][row.button]) {
        delete emu.controls[0][row.button].value;
      }
    }
    if (emu) {
      for (let button = 0; button < 30; button += 1) {
        const control = emu.controls[0][button];
        if (!control || 'button:' + button === keepId || toKeyCode(control.value) !== keyCode) {
          continue;
        }
        delete control.value;
      }
    }
    return moved;
  }

  function persistEmulator() {
    const emu = liveEmulator();
    if (!emu) return;
    try {
      if (emu.frontend && typeof emu.frontend.checkGamepadInputs === 'function') {
        emu.frontend.checkGamepadInputs();
      }
    } catch (err) {
      // EmulatorJS's own menu is not built yet; it reads the map when opened.
    }
    if (typeof emu.saveSettings === 'function') emu.saveSettings();
  }

  /**
   * @param {string} id
   * @param {number} keyCode 0 clears the binding
   */
  function assign(id, keyCode) {
    const row = findRow(id);
    if (!row) return;
    const moved = keyCode ? freeKey(keyCode, id) : [];
    if (row.site) {
      const api = mountApi();
      if (api && typeof api.setSiteKey === 'function') api.setSiteKey(row.site, keyCode || null);
    } else {
      const emu = liveEmulator();
      if (!emu) return;
      if (!emu.controls[0][row.button]) emu.controls[0][row.button] = {};
      if (keyCode) emu.controls[0][row.button].value = keyCode;
      else delete emu.controls[0][row.button].value;
    }
    persistEmulator();
    if (!keyCode) state.hint = `${row.label} has no key now.`;
    else if (moved.length) {
      state.hint = `${row.label} is ${keyLabel(keyCode)}. Took it from ${moved.join(', ')}.`;
    } else state.hint = `${row.label} is ${keyLabel(keyCode)}.`;
  }

  function resetDefaults() {
    const emu = liveEmulator();
    if (emu && emu.defaultControllers) {
      if (typeof emu.stopAllAutofire === 'function') emu.stopAllAutofire();
      emu.controls = JSON.parse(JSON.stringify(emu.defaultControllers));
      if (typeof emu.setupKeys === 'function') emu.setupKeys();
      persistEmulator();
    }
    const api = mountApi();
    if (api && typeof api.resetSiteKeys === 'function') api.resetSiteKeys();
    setListening(null);
    state.hint = 'Default keys and pad buttons are back.';
  }

  function render() {
    if (!state) return;
    const editable = !!liveEmulator() || !state.cfg.ejsCore;
    const padDisabled = liveEmulator() ? '' : ' disabled';
    const list = state.rows
      .map((row) => {
        if (row.note != null) {
          return (
            `<li class="emu-keys__row emu-keys__row--note"><span>${escapeHtml(row.label)}</span>` +
            `<span class="emu-keys__prose">${escapeHtml(row.note)}</span></li>`
          );
        }
        const id = rowId(row);
        const listening = state.listening === id;
        const padId = row.button != null ? 'pad:' + row.button : '';
        const padListening = !!padId && state.listening === padId;
        const text = listening ? 'Press a key…' : keyLabel(boundKey(row));
        const disabled = editable ? '' : ' disabled';
        const keyButton =
          `<button type="button" class="emu-keys__key" data-bind="${escapeHtml(id)}"` +
          ` aria-label="Change ${escapeHtml(row.label)}"${disabled}>${escapeHtml(text)}</button>`;
        const padButton = padId
          ? `<button type="button" class="emu-keys__key emu-keys__pad" data-bind="${padId}"` +
            ` aria-label="Change ${escapeHtml(row.label)} pad button"${padDisabled}>${escapeHtml(
              padListening ? 'Press a pad button…' : padText(row.button)
            )}</button>`
          : '';
        return (
          `<li class="emu-keys__row${listening || padListening ? ' is-listening' : ''}">` +
          `<span>${escapeHtml(row.label)}</span>` +
          `<span class="emu-keys__cells">${keyButton}${padButton}</span></li>`
        );
      })
      .join('');
    const canEdit = state.cfg.ejsCore && editable;
    const hint =
      state.hint ||
      (state.cfg.ejsCore
        ? editable
          ? 'Click a key or a pad button, then press the new one. Esc cancels. Delete clears it.'
          : 'Keys can be changed once the game is running.'
        : 'Keys the game uses.');
    state.sheet.innerHTML =
      `<div class="emu-keys__dialog" role="dialog" aria-modal="true" aria-labelledby="emu-keys-title">` +
      `<h2 class="emu-keys__title" id="emu-keys-title">Keys</h2>` +
      `<p class="emu-keys__hint" role="status">${escapeHtml(hint)}</p>` +
      `<ul class="emu-keys__list">${list}</ul>` +
      (state.cfg.ejsCore
        ? '<label class="emu-keys__toggle"><input type="checkbox" id="emu-site-shortcuts"' +
          (siteShortcutsOn() ? ' checked' : '') +
          '> Extra shortcuts</label>' +
          '<p class="emu-keys__note">Save, load, fast forward, Keys list, and the arrow keys moving the analog stick. Turn them off to use only the emulator’s keys.</p>'
        : '') +
      '<div class="emu-keys__footer">' +
      (canEdit
        ? '<button type="button" class="emu-keys__btn" id="emu-keys-reset">Reset defaults</button>'
        : '<span></span>') +
      '<button type="button" class="emu-keys__btn emu-keys__btn--primary" id="emu-keys-done">Done</button>' +
      '</div></div>';
  }

  function refocus(selector) {
    if (!state || state.sheet.hidden) return;
    const target =
      (selector && state.sheet.querySelector(selector)) ||
      state.sheet.querySelector('#emu-keys-done');
    if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
  }

  function isOpen() {
    return !!state && !state.sheet.hidden;
  }

  function open() {
    if (!state) return;
    // Fetch the pad module while the sheet is open, so a pad row click does not wait on it.
    loadPadCore().catch(() => {});
    setListening(null);
    state.hint = '';
    state.sheet.hidden = false;
    state.chip.setAttribute('aria-expanded', 'true');
    render();
    refocus();
  }

  function close() {
    if (!state) return;
    setListening(null);
    state.sheet.hidden = true;
    state.chip.setAttribute('aria-expanded', 'false');
    const game = document.getElementById('game');
    if (game && typeof game.focus === 'function') game.focus({ preventScroll: true });
  }

  function toggle() {
    if (isOpen()) close();
    else open();
  }

  function onSheetClick(event) {
    if (!state) return;
    const target = event.target;
    if (target === state.sheet) {
      close();
      return;
    }
    const button = target && target.closest ? target.closest('button') : null;
    if (!button || button.disabled) return;
    if (button.id === 'emu-keys-done') {
      close();
      return;
    }
    if (button.id === 'emu-keys-reset') {
      resetDefaults();
      render();
      refocus('#emu-keys-reset');
      return;
    }
    const id = button.getAttribute('data-bind');
    if (!id) return;
    const row = rowForId(id);
    setListening(state.listening === id ? null : id);
    if (state.listening && row) {
      state.hint = isPadId(state.listening)
        ? `Press a pad button for ${row.label}.`
        : `Press a key for ${row.label}.`;
    } else state.hint = '';
    render();
    refocus(`[data-bind="${id}"]`);
  }

  function onSheetChange(event) {
    const box = event.target;
    if (!box || box.id !== 'emu-site-shortcuts') return;
    try {
      window.localStorage.setItem('emu-site-shortcuts', box.checked ? 'on' : 'off');
    } catch (err) {
      // Private mode can refuse the write. The keys keep their current behavior.
    }
  }

  /**
   * Runs in the window capture phase, ahead of the emulator and the site
   * shortcuts, so a key pressed to bind never also plays.
   * @param {KeyboardEvent} event
   */
  function onKey(event) {
    if (!state) return;
    const api = mountApi();
    const keyCode =
      api && typeof api.keyCodeOf === 'function'
        ? api.keyCodeOf(event)
        : event.keyCode || (event.key === '`' ? 192 : toKeyCode(event.key));
    if (event.type === 'keyup') {
      if (state.swallowUp && keyCode === state.swallowUp) {
        state.swallowUp = 0;
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      return;
    }
    if (state.listening) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      const id = state.listening;
      if (isPadId(id)) {
        // A pad row waits for a pad press. Keys only cancel it or clear it.
        if (event.key === 'Escape' || keyCode === 27) {
          setListening(null);
          state.hint = 'Kept the old pad button.';
        } else if (keyCode === 8 || keyCode === 46) {
          assignPad(id, '');
        } else {
          state.hint = 'Press a pad button, or Esc to cancel.';
        }
        render();
        refocus(`[data-bind="${id}"]`);
        return;
      }
      state.listening = null;
      if (event.key === 'Escape' || keyCode === 27) {
        state.hint = 'Kept the old key.';
      } else if (keyCode === 8 || keyCode === 46) {
        assign(id, 0);
      } else if (keyCode) {
        state.swallowUp = keyCode;
        assign(id, keyCode);
      } else {
        state.hint = 'That key cannot be used here.';
      }
      render();
      refocus(`[data-bind="${id}"]`);
      return;
    }
    if (isOpen() && (event.key === 'Escape' || keyCode === 27)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
      return;
    }
    if (!state.cfg.ejsCore || event.repeat || event.ctrlKey || event.metaKey || event.altKey)
      return;
    if (!siteShortcutsOn() || editableTarget(event.target)) return;
    const keys = api && typeof api.siteKeys === 'function' ? api.siteKeys() : SITE_DEFAULTS;
    if (!keys.keysList || keyCode !== keys.keysList) return;
    if (
      !isOpen() &&
      api &&
      typeof api.emulatorTakesKey === 'function' &&
      api.emulatorTakesKey(keyCode)
    ) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    toggle();
  }

  let keysInstalled = false;

  /**
   * @param {{ ejsCore?: string, controls?: { label: string, key: string }[] }} cfg
   * @param {Element} overlay the top-right cluster
   * @returns {HTMLElement | null} the Keys chip
   */
  function mount(cfg, overlay) {
    document.getElementById('emu-key-help')?.remove();
    document.getElementById('emu-key-help-panel')?.remove();
    state = null;
    const rows = bindingRows(cfg);
    if (!overlay || !rows.length) return null;

    const root = document.createElement('div');
    root.id = 'emu-key-help';
    root.className = 'emu-keys';
    root.innerHTML =
      '<button type="button" class="emu-keys__chip" aria-haspopup="dialog" aria-expanded="false" aria-controls="emu-key-help-panel">Keys</button>';
    const chip = root.querySelector('.emu-keys__chip');
    const sheet = document.createElement('div');
    sheet.id = 'emu-key-help-panel';
    sheet.className = 'emu-keys__sheet';
    sheet.hidden = true;
    document.body.appendChild(sheet);

    state = {
      cfg,
      rows,
      root,
      chip,
      sheet,
      listening: null,
      hint: '',
      swallowUp: 0,
      padTimer: 0,
      padBaseline: null
    };
    render();
    chip.addEventListener('click', toggle);
    sheet.addEventListener('click', onSheetClick);
    sheet.addEventListener('change', onSheetChange);
    if (!keysInstalled) {
      keysInstalled = true;
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('keyup', onKey, true);
    }

    const chat = overlay.querySelector('.live-chat');
    if (chat) overlay.insertBefore(root, chat);
    else overlay.prepend(root);
    return chip;
  }

  window.emulatorKeySheet = {
    mount,
    bindingRows,
    keyLabel,
    toKeyCode,
    open,
    close,
    isOpen,
    padInputs,
    padPress,
    padHeld,
    padLabelText,
    tickPadCapture,
    loadPadCore
  };
})();
