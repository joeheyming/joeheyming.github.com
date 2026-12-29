// Text for the (i) About dialog on /emulator/ and every console lander.
// /shared/about-dialog.js imports this on the first click and calls the
// default export, which reads the active console from consoles.js.
//
// A core name is credit, not configuration. Keep CORE_NAMES in step with the
// `// EmulatorJS core:` comments in consoles.js when a console is added.

/** @type {Record<string, string>} EmulatorJS core id -> the emulator it runs */
export const CORE_NAMES = {
  nes: 'FCEUmm',
  segaMD: 'Genesis Plus GX',
  segaGG: 'Genesis Plus GX',
  segaCD: 'Genesis Plus GX',
  sega32x: 'PicoDrive',
  segaSaturn: 'Yabause',
  flycast: 'Flycast',
  gb: 'Gambatte',
  gba: 'mGBA',
  nds: 'melonDS',
  arcade: 'FinalBurn Neo',
  ngp: 'Mednafen NGP',
  snes: 'Snes9x',
  n64: 'Mupen64Plus-Next',
  psx: 'PCSX ReARMed',
  psp: 'PPSSPP',
  atari2600: 'Stella',
  lynx: 'Handy',
  jaguar: 'Virtual Jaguar',
  vb: 'Beetle VB',
  pce: 'Mednafen PCE'
};

const EMULATORJS = { label: 'EmulatorJS', href: 'https://emulatorjs.org/' };
const LIBRETRO = { label: 'libretro and RetroArch', href: 'https://www.libretro.com/' };
const RUFFLE = { label: 'Ruffle', href: 'https://ruffle.rs/' };
const PPSSPP_CREDITS = [
  { label: 'PPSSPP', href: 'https://www.ppsspp.org/', text: 'The PSP emulator.' },
  {
    label: 'PlayAgain',
    href: 'https://playagain.app/licenses',
    text: 'Its single-thread WebAssembly build and JIT (GPL-3.0).'
  }
];
const ARCHIVE = { label: 'Internet Archive', href: 'https://archive.org/' };
const PHOTOS = {
  label: 'Console photos by Evan Amos',
  href: 'https://commons.wikimedia.org/wiki/User:Evan-Amos',
  text: 'Wikimedia Commons'
};
const MISSING = {
  label: 'Missing a credit?',
  href: 'https://github.com/joeheyming/joeheyming.github.com/issues',
  text: 'Open an issue and it gets added.'
};

/** @param {{ ejsCore?: string, player?: string }} cfg */
function coreName(cfg) {
  if (cfg.player === 'ruffle') return 'Ruffle';
  if (cfg.player === 'ppsspp') return 'PPSSPP';
  return (cfg.ejsCore && CORE_NAMES[cfg.ejsCore]) || '';
}

/** @param {Record<string, any>} cfg one entry of EMULATOR_CONSOLES */
function consoleAbout(cfg) {
  const title = `About the ${cfg.title} emulator`;

  if (cfg.desktopOnly) {
    return {
      title,
      lead: `${cfg.title} games do not run in a browser, so this page does not emulate anything.`,
      sections: [
        {
          heading: 'Where to play',
          text: `${cfg.desktopName} is a free desktop emulator for ${cfg.title}.`,
          items: [{ label: cfg.desktopName, href: cfg.desktopUrl }]
        },
        { heading: 'Credits', items: [PHOTOS, MISSING] }
      ]
    };
  }

  const core = coreName(cfg);
  const isFlash = cfg.player === 'ruffle';
  const isPpsspp = cfg.player === 'ppsspp';
  const how = isFlash
    ? 'This page is a front end for Ruffle, an open-source Flash Player emulator written in Rust and compiled to WebAssembly. Ruffle plays the .swf file; this page adds the game list and the loading.'
    : isPpsspp
    ? 'This page runs PPSSPP, compiled to WebAssembly by PlayAgain, in a background worker. Its JIT turns the PSP code a game runs most into WebAssembly as it plays. The emulator itself is not written here; this site adds the game list, saves, and controls.'
    : `This page is a front end for EmulatorJS, which runs the ${core} core as WebAssembly. The emulator itself is not written here; this site adds the console picker, the game list, saves, and controls.`;

  /** @type {{ label?: string, text?: string, href?: string }[]} */
  const games = [
    {
      label: 'Your own games',
      text: `Load a ${cfg.fileExtsLabel || 'game'} file you already own. It stays on your device.`
    }
  ];
  if (cfg.iaBaseUrl) {
    games.push({
      label: 'The collection',
      text: 'Browse games hosted by the Internet Archive and play them in the page.'
    });
  }
  if (cfg.biosRequired) {
    games.push({
      label: 'BIOS',
      text: `${cfg.title} needs a system BIOS. The page keeps it on this device after the first load.`
    });
  }
  if (!isFlash) {
    games.push({ label: 'Saves', text: 'Saves and save states stay on this device.' });
  }

  /** @type {{ label?: string, text?: string, href?: string }[]} */
  const credits = [];
  if (isFlash) credits.push(RUFFLE);
  else if (isPpsspp) credits.push(...PPSSPP_CREDITS);
  else credits.push({ ...EMULATORJS, text: 'The front end.' }, LIBRETRO);
  if (cfg.ejsCore === 'flycast') {
    credits.push(
      {
        label: 'Flycast',
        href: 'https://github.com/flyinghead/flycast',
        text: 'The Dreamcast emulator.'
      },
      {
        label: 'flycast-wasm',
        href: 'https://github.com/nasomers/flycast-wasm',
        text: 'Its WebAssembly port.'
      }
    );
  } else if (core && !isFlash && !isPpsspp) {
    credits.push({ label: core, text: `The ${cfg.title} emulator core.` });
  }
  if (cfg.iaBaseUrl) credits.push(ARCHIVE);
  if (cfg.logo) credits.push(PHOTOS);
  credits.push(MISSING);

  return {
    title,
    lead: `${cfg.title} runs entirely in your browser. No install, and no game is uploaded anywhere.`,
    sections: [
      { heading: 'How it works', text: how },
      { heading: 'Games', items: games },
      { heading: 'Credits', items: credits }
    ]
  };
}

/** @param {Record<string, any>} consoles */
function hubAbout(consoles) {
  const cores = Object.values(consoles)
    .filter((cfg) => coreName(cfg))
    .map((cfg) => ({ label: cfg.title, text: coreName(cfg) }));

  return {
    title: 'About this emulator',
    lead: 'A free retro game emulator that runs in your browser. Pick a console, then load your own game or browse the collection.',
    sections: [
      {
        heading: 'How it works',
        text: 'This page is a front end for EmulatorJS, which runs open-source emulator cores as WebAssembly. The emulators are not written here; this site adds the console picker, the game list, saves, and controls. Flash games run on Ruffle, and PSP runs PlayAgain’s WebAssembly build of PPSSPP.'
      },
      { heading: 'Which emulator runs each console', items: cores },
      {
        heading: 'Games',
        text: 'No games are included. Load a file you already own, or browse the Internet Archive collection where a console has one. Saves and save states stay on this device.'
      },
      {
        heading: 'Credits',
        items: [
          { ...EMULATORJS, text: 'The front end.' },
          LIBRETRO,
          RUFFLE,
          ...PPSSPP_CREDITS,
          ARCHIVE,
          PHOTOS,
          MISSING
        ]
      }
    ]
  };
}

export default function emulatorAbout() {
  const cfg = typeof window.getEmulatorConsole === 'function' ? window.getEmulatorConsole() : null;
  return cfg ? consoleAbout(cfg) : hubAbout(window.EMULATOR_CONSOLES || {});
}
