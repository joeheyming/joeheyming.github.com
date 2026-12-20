// Gamepad snapshots shaped like the browser's Gamepad objects: id, index,
// mapping, connected, buttons[{ pressed, value }], and axes[].
//
// Every makePad call returns fresh objects, so tests cannot leak state into
// each other. Use these profiles for any pure mapping code (gamepad-core.js,
// key-sheet.js, and the rest) instead of hand-building pads in each test file.
//
// Provenance: these profiles are written from the W3C Gamepad spec and from
// driver behavior described in browser bug reports. They have NOT been
// captured from hardware. When a real dump arrives (the snippet on the
// emulator Keys sheet help, or /diag/), replace that profile's numbers and
// set `captured: true`.

export const DEFAULT_STICK_DEADZONE = 0.28;

/** @type {Readonly<Record<string, {
 *   id: string,
 *   mapping: string,
 *   buttonCount: number,
 *   restAxes: number[],
 *   captured: boolean,
 *   note: string
 * }>>} */
export const PROFILES = Object.freeze({
  xboxStandard: {
    id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
    mapping: 'standard',
    buttonCount: 17,
    restAxes: [0, 0, 0, 0],
    captured: false,
    note: 'Standard layout. Triggers are buttons 6 and 7 with analog value.'
  },
  dualshockStandard: {
    id: 'DUALSHOCK 4 Wireless Controller (STANDARD GAMEPAD)',
    mapping: 'standard',
    buttonCount: 17,
    restAxes: [0, 0, 0, 0],
    captured: false,
    note: 'Standard layout. Chrome often parks this pad in slot 1.'
  },
  switchProStandard: {
    id: 'Nintendo Switch Pro Controller (STANDARD GAMEPAD)',
    mapping: 'standard',
    buttonCount: 17,
    restAxes: [0, 0, 0, 0],
    captured: false,
    note: 'Standard layout. A and B are swapped against the Xbox face buttons.'
  },
  driftingXbox: {
    id: 'Xbox Wireless Controller (STANDARD GAMEPAD, worn sticks)',
    mapping: 'standard',
    buttonCount: 17,
    restAxes: [0.08, -0.14, 0.03, 0.02],
    captured: false,
    note: 'Standard layout with resting stick drift inside the deadzone.'
  },
  xboxDirectInput: {
    id: 'Xbox 360 Controller (DirectInput)',
    mapping: '',
    buttonCount: 11,
    restAxes: [0, 0, 0, 0, -1, -1],
    captured: false,
    note: 'No standard mapping. Triggers arrive as axes 4 and 5 resting at -1.'
  },
  eightBitdoHat: {
    id: '8BitDo SN30 Pro (DInput)',
    mapping: '',
    buttonCount: 13,
    restAxes: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1.2857],
    captured: false,
    note: 'No standard mapping. The D-pad is one hat axis at index 9, resting at about 1.29.'
  }
});

/** Profiles whose buttons follow the W3C standard layout. */
export const STANDARD_PROFILE_NAMES = Object.freeze(
  Object.keys(PROFILES).filter((name) => PROFILES[name].mapping === 'standard')
);

/**
 * Build one pad from a profile.
 * @param {keyof typeof PROFILES | string} name
 * @param {{
 *   pressed?: number[],
 *   values?: Record<number, number>,
 *   axes?: number[],
 *   index?: number,
 *   connected?: boolean
 * }} [options]
 *   pressed: button indexes held down (value 1)
 *   values: analog button values by index, for example triggers at 0.6
 *   axes: full axes array; defaults to the profile's resting axes
 */
export function makePad(name, options = {}) {
  const profile = PROFILES[name];
  if (!profile) throw new Error(`Unknown gamepad profile: ${name}`);
  const { pressed = [], values = {}, axes, index = 0, connected = true } = options;
  const buttons = Array.from({ length: profile.buttonCount }, (_, i) => {
    const value = i in values ? values[i] : pressed.includes(i) ? 1 : 0;
    return { pressed: pressed.includes(i) || value > 0, value };
  });
  return {
    id: profile.id,
    index,
    connected,
    mapping: profile.mapping,
    timestamp: 0,
    buttons,
    axes: (axes ?? profile.restAxes).slice()
  };
}

/**
 * Every profile at rest, keyed by name. Fresh objects on each call.
 * @returns {Record<string, ReturnType<typeof makePad>>}
 */
export function restingPads() {
  return Object.fromEntries(Object.keys(PROFILES).map((name) => [name, makePad(name)]));
}
