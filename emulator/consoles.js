// Registry of every console the unified /emulator/ shell supports.
//
// Adding a console:
//   1. Drop a record here (id, title, ejsCore, accents, iaBaseUrl, …).
//   2. npm run sync:emulator  — regenerates hub picker tiles + creates a
//      missing emulator/<id>/index.html lander (never overwrites existing).
//   3. Add an apps-registry.json entry for the lander.
//   4. npm run sync:catalog   — sitemap / PAGES / manifest shortcuts.
//
// Shared shell files (rom-browser, launch, internet-archive) read from this
// object and reconfigure themselves automatically.
// `requiresThreads` marks a core with no single-thread build (PSP): without
// cross-origin isolation the console shows an unavailable card instead of booting.
// `desktopOnly` is a picker tile with no core. The page explains that and
// links to `desktopUrl` (3DS → Azahar). It must not grow a ROM browser.
// Consoles that need a system BIOS (Neo Geo, Sega CD, Saturn, PS1) set `biosRequired` +
// `biosFileName`; launch.js persists the upload in IndexedDB.
// Optional `biosIaBaseUrl` fetches BIOS from a different IA item than
// the game library (PS1: games are local-only, BIOS still auto-loads).
//
// EmulatorJS core IDs come from https://emulatorjs.org/docs/Options#ejs_core.
// Dreamcast is the exception: EmulatorJS does not ship Flycast. The page
// loads the GPLv2 core pinned in emulator/dreamcast/ (flycast-wasm v1.0).
// The ROM browser lists games from the Google Sheet in games-sheet.js.
// `iaBaseUrl` is the download client plus the input to
// scripts/dump-emulator-games.mjs.
// Leave `iaBaseUrl` `null` and the ROM browser hides itself so the user
// is steered to the local-file picker instead.
// `iaThumbnailSystems` lists libretro thumbnail playlists tried in order.
// The lookup key is the ROM filename without its extension, so No-Intro and
// Redump names hit and short names simply show no image.
//
// A result plays in the page: the shell fetches the bytes and hands EmulatorJS
// a File. `iaExternalDownload` marks a disc-sized collection. Those stay on
// the download-then-load handoff unless `iaAllowInBrowser` is also set (Sega CD,
// Saturn, Dreamcast, PS1, PSP),
// in which case Play in browser is best-effort and Download instead remains.
// `iaInBrowserMaxMB` sends a game bigger than that straight to the download
// handoff, because the CORS proxies cannot carry it.
(function () {
  'use strict';

  // Hardware photos live on Wikimedia Commons (Evan Amos). The page points
  // at them; it does not vendor the files. Flash has no free console photo.
  const commonsPhoto = (file) =>
    'https://commons.wikimedia.org/wiki/Special:FilePath/' + file + '?width=320';

  const CONSOLES = {
    nes: {
      id: 'nes',
      title: 'NES',
      subtitle: 'Nintendo Entertainment System',
      emoji: '🕹️',
      logo: commonsPhoto('NES-Console-Set.png'),
      // EmulatorJS core (libretro: FCEUmm) — fast WASM 6502 with full mapper coverage.
      ejsCore: 'nes',
      fileAccept: '.nes,.zip,.7z',
      fileExtsLabel: '.nes',
      // Identity accent — Famicom red. Used by both the boot card and
      // the EJS chrome (EJS_color). Sega / GB get their own hue below.
      accentHex: '#dc2626',
      accentGoldHex: '#7c2d12',
      // Flat per-game .zip set (A–Z, including Zelda) plus a Translations/
      // folder. `NintendoEntertainmentSystem` is a Hyperspin pack whose game
      // zips stop in the A's, so that item can never list the rest.
      iaBaseUrl: 'https://archive.org/download/nes-collection',
      iaThumbnailSystems: ['Nintendo - Nintendo Entertainment System'],
      iaFileExtensions: ['.zip'],
      iaDescriptionPrefix: 'Classic NES game',
      romHelp:
        'Bring your own .nes dump, or browse the collection and choose Play in browser. If that is slow, use Download instead and load the saved file here.',
      // Keyboard help — EmulatorJS's built-in key map. Space toggles fast forward.
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'Z' },
        { label: 'B button', key: 'X' },
        { label: 'Select', key: 'V' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    sega: {
      id: 'sega',
      title: 'Sega Genesis',
      subtitle: 'Mega Drive Emulator',
      emoji: '🎮',
      logo: commonsPhoto('Sega-Genesis-Mk2-6button.png'),
      // EmulatorJS core: genesis_plus_gx.
      ejsCore: 'segaMD',
      fileAccept: '.md,.bin,.gen,.smd,.zip,.7z',
      fileExtsLabel: '.md / .bin / .gen',
      accentHex: '#e94560',
      accentGoldHex: '#c2410c',
      iaBaseUrl: 'https://archive.org/download/sega-genesis-romset-ultra-usa',
      iaThumbnailSystems: ['Sega - Mega Drive - Genesis'],
      iaDescriptionPrefix: 'Classic Sega Genesis game',
      romHelp:
        'Bring your own .md / .bin / .gen dump, or browse the collection and choose Play in browser. If that is slow, use Download instead and load the saved file here.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'S' },
        { label: 'B button', key: 'X' },
        { label: 'C button', key: 'Z' },
        { label: 'X button', key: 'Q' },
        { label: 'Y button', key: 'A' },
        { label: 'Z button', key: 'E' },
        { label: 'Mode', key: 'V' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    gg: {
      id: 'gg',
      title: 'Game Gear',
      subtitle: 'Sega handheld',
      emoji: '📟',
      logo: commonsPhoto('Sega-Game-Gear-WB.png'),
      // EmulatorJS core: genesis_plus_gx (same family as Genesis).
      ejsCore: 'segaGG',
      fileAccept: '.gg,.zip,.7z',
      fileExtsLabel: '.gg',
      // Handheld teal — distinct from Genesis pink and GB violet.
      accentHex: '#0d9488',
      accentGoldHex: '#0f766e',
      // No-Intro flat per-game .7z set.
      iaBaseUrl: 'https://archive.org/download/nointro.gg',
      iaThumbnailSystems: ['Sega - Game Gear'],
      iaDescriptionPrefix: 'Classic Game Gear game',
      iaFileExtensions: ['.7z'],
      iaPreferMetadata: true,
      iaExcludeNames: ['[BIOS] Sega Game Gear (USA)'],
      romHelp:
        'Bring your own .gg dump, or browse the collection and choose Play in browser. If that is slow, use Download instead and load the saved file here.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'Button 1', key: 'X' },
        { label: 'Button 2', key: 'Z' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    sega32x: {
      id: 'sega32x',
      title: 'Sega 32X',
      subtitle: 'Genesis add-on',
      emoji: '🚀',
      logo: commonsPhoto('Sega-Genesis-32X-01.jpg'),
      // EmulatorJS core: picodrive.
      ejsCore: 'sega32x',
      fileAccept: '.32x,.bin,.zip,.7z',
      fileExtsLabel: '.32x / .bin',
      // Mars orange — adjacent to Genesis without colliding.
      accentHex: '#ea580c',
      accentGoldHex: '#c2410c',
      iaBaseUrl: 'https://archive.org/download/nointro.32x',
      iaThumbnailSystems: ['Sega - 32X'],
      iaDescriptionPrefix: 'Classic Sega 32X game',
      iaFileExtensions: ['.7z'],
      iaPreferMetadata: true,
      // BIOS dumps + SDK carts aren't playable titles.
      audioUnlock: true,
      audioNote:
        'Click the game once if it is silent. 32X music is often missing in the browser; sound effects may still play.',
      romHelp:
        'Bring your own .32x / .bin dump, or browse the collection and choose Play in browser. If that is slow, use Download instead and load the saved file here.',
      iaExcludeNames: [
        '[BIOS] 32X M68000 (USA)',
        '[BIOS] 32X SH-2 Master (USA)',
        '[BIOS] 32X SH-2 Slave (USA)',
        '32X Sample Program - PWM Sound Demo (Unknown) (SDK Build)',
        'Mars Check Program Version 1.0 (Unknown) (SDK Build) (Set 1)',
        'Mars Check Program Version 1.0 (Unknown) (SDK Build) (Set 2)',
        'Mars Sample Program - Gnu Sierra (Unknown) (SDK Build)',
        'Mars Sample Program - Pharaoh (Unknown) (SDK Build)',
        'Mars Sample Program - Runlength Mode Test (Unknown) (SDK Build)',
        'Mars Sample Program - Texture Test (Unknown) (SDK Build)',
        'Time Warner 32X CMD Download Cartridge (USA) (Program)'
      ],
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'S' },
        { label: 'B button', key: 'X' },
        { label: 'C button', key: 'Z' },
        { label: 'X button', key: 'Q' },
        { label: 'Y button', key: 'A' },
        { label: 'Z button', key: 'E' },
        { label: 'Mode', key: 'V' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    segacd: {
      id: 'segacd',
      title: 'Sega CD',
      subtitle: 'Mega CD',
      emoji: '📀',
      logo: commonsPhoto('Sega-CD-Model2-Set.png'),
      ejsCore: 'segaCD',
      fileAccept: '.chd,.iso,.bin,.cue,.zip,.7z',
      fileExtsLabel: '.zip / .chd / .iso',
      accentHex: '#0ea5e9',
      accentGoldHex: '#0369a1',
      // Redump set, flat per-game .zip (each ~250-400 MB). `chd_segacd`
      // is `is_dark: true` and 404s through every proxy.
      iaBaseUrl: 'https://archive.org/download/sega_mega-cd_sega-cd',
      iaThumbnailSystems: ['Sega - Mega-CD - Sega CD'],
      iaDescriptionPrefix: 'Sega CD game',
      iaPreferMetadata: true,
      iaExternalDownload: true,
      iaAllowInBrowser: true,
      iaInBrowserMaxMB: 64,
      biosRequired: true,
      biosFileName: 'bios_CD_U.bin',
      biosStorageKey: 'segacd',
      // US Model 1 v1.10 dump is a fixed 128 KiB.
      biosMinBytes: 128 * 1024,
      biosIaBaseUrl: 'https://archive.org/download/SEGACDBIOS/Sega%20Mega%20CD%20BIOS.zip',
      biosIaFileName: 'Sega Mega CD BIOS/Sega CD (U) - Model 1 v1.10 (1992).bin',
      biosOptions: [
        {
          id: 'us',
          label: 'US (bios_CD_U.bin)',
          fileName: 'bios_CD_U.bin',
          iaFileName: 'Sega Mega CD BIOS/Sega CD (U) - Model 1 v1.10 (1992).bin'
        },
        {
          id: 'eu',
          label: 'EU (bios_CD_E.bin)',
          fileName: 'bios_CD_E.bin',
          iaFileName: 'Sega Mega CD BIOS/Mega-CD (E) - Model 1 v1.00 (1992).bin'
        },
        {
          id: 'jp',
          label: 'JP (bios_CD_J.bin)',
          fileName: 'bios_CD_J.bin',
          iaFileName: 'Sega Mega CD BIOS/Mega-CD (J) - Model 1 v1.00p (1991).bin'
        }
      ],
      biosHelp:
        'Pick US, EU, or JP BIOS above, or clear and load your own bios_CD_U.bin / bios_CD_E.bin / bios_CD_J.bin. Saved in this browser.',
      howto: [
        'Wait until BIOS says ready.',
        'Browse the disc collection and choose Play in browser, or download the .zip from Internet Archive, then Load local disc.',
        'Chromebooks with little disk space may not have room for a full CD image.'
      ],
      romHelp:
        'Browse the disc collection and choose Play in browser. Only discs up to 64 MB load in the page; most are bigger, so use Download instead and load the saved file here. School Chromebooks with tiny disks may fail.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'S' },
        { label: 'B button', key: 'X' },
        { label: 'C button', key: 'Z' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    saturn: {
      id: 'saturn',
      title: 'Sega Saturn',
      subtitle: 'Sega 32-bit disc console',
      emoji: '🪐',
      logo: commonsPhoto('Sega-Saturn-Console-Set-Mk1.png'),
      // EmulatorJS core: yabause. Software-rendered (no WebGL dependency),
      // but two SH-2s plus VDP1/VDP2 in WASM make this the slowest console
      // in the shell — see the howto warning.
      ejsCore: 'segaSaturn',
      fileAccept: '.chd,.iso,.cue,.bin,.ccd,.mds,.zip',
      fileExtsLabel: '.chd / .iso',
      seoDescription:
        'Browser Sega Saturn emulator. Search the 1G1R disc collection on Internet Archive, download a game, then load the saved .chd here — the BIOS auto-loads once and stays on this device. Powered by EmulatorJS and Yabause.',
      // Emerald — the last hue the other consoles had not claimed.
      accentHex: '#059669',
      accentGoldHex: '#065f46',
      // 1G1R CHD set: flat, single-file discs, no regional duplicates.
      // Same shape as the PS1 CHD item, so the disc handoff flow applies.
      iaBaseUrl: 'https://archive.org/download/sega-saturn-1g1r-chd-perfect-collection_202306',
      iaThumbnailSystems: ['Sega - Saturn'],
      iaDescriptionPrefix: 'Sega Saturn game',
      iaFileExtensions: ['.chd'],
      iaPreferMetadata: true,
      iaExternalDownload: true,
      iaAllowInBrowser: true,
      iaInBrowserMaxMB: 64,
      biosRequired: true,
      // Canonical name yabause looks for; the IA dump is renamed on fetch.
      biosFileName: 'saturn_bios.bin',
      biosStorageKey: 'saturn',
      // Every Saturn BIOS dump is exactly 512 KiB.
      biosMinBytes: 512 * 1024,
      // JP v1.00 — the one dump yabause_libretro.info blesses by md5
      // (af5828fdff51384f99b3c4926be27762). Yabause does not enforce the
      // region lock, so it boots the US/EU discs in the collection too.
      biosIaBaseUrl:
        'https://archive.org/download/saturnbios/Sega%20Saturn%20Bios%20%28All%20Regions%29.zip',
      biosIaFileName: 'Sega Saturn Bios (All Regions)/Sega Saturn BIOS v1.00 (JAP).bin',
      biosHelp:
        'BIOS auto-loads once from Internet Archive, then stays in this browser. Without it yabause falls back to an HLE BIOS that breaks many games.',
      howto: [
        'Wait until BIOS says ready.',
        'Browse the disc collection and choose Play in browser, or download the .chd from Internet Archive, then Load local disc.',
        'Saturn is the heaviest console here — expect slowdown on Chromebooks and low-end laptops.',
        'Gamepad recommended.'
      ],
      romHelp:
        'Browse the disc collection and choose Play in browser. Only games up to 64 MB load in the page; most are bigger, so use Download instead and load the saved .chd here. A Chromebook with a tiny disk may not have room.',
      showSaveStates: true,
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'S' },
        { label: 'B button', key: 'X' },
        { label: 'C button', key: 'Z' },
        { label: 'X button', key: 'A' },
        { label: 'Y button', key: 'Q' },
        { label: 'Z button', key: 'E' },
        { label: 'L / R', key: 'Tab / R' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    dreamcast: {
      id: 'dreamcast',
      title: 'Dreamcast',
      subtitle: '128-bit Sega console',
      emoji: '🌀',
      logo: commonsPhoto('Dreamcast-Console-Set.png'),
      // Not an EmulatorJS CDN core. ejs-mount.js redirects the flycast
      // core download to the vendored zip in this folder.
      ejsCore: 'flycast',
      // The vendored build renders with WebGL2 and has no software fallback.
      requiresWebGL2: true,
      fileAccept: '.chd,.cdi,.gdi,.cue,.iso,.zip,.7z',
      fileExtsLabel: '.chd / .cdi / .gdi',
      seoDescription:
        'Browser Sega Dreamcast emulator. Search the US CHD collection on Internet Archive, download a game, then load the saved .chd here — the BIOS auto-loads once and stays on this device. Needs WebGL2. Powered by Flycast.',
      // Indigo — the swirl, kept clear of 32X orange and Saturn emerald.
      accentHex: '#4f46e5',
      accentGoldHex: '#312e81',
      // US CHD set, split A–O and P–Z. Flat single-file discs. GD-ROMs are
      // too big to stream, so the browser only hands off a download.
      iaBaseUrl: [
        'https://archive.org/download/DreamcastCHD2020_0-O',
        'https://archive.org/download/DreamcastCHD2020_P-Z'
      ],
      iaThumbnailSystems: ['Sega - Dreamcast'],
      iaDescriptionPrefix: 'Dreamcast game',
      iaFileExtensions: ['.chd'],
      iaPreferMetadata: true,
      iaExternalDownload: true,
      iaAllowInBrowser: true,
      iaInBrowserMaxMB: 64,
      biosRequired: true,
      biosFileName: 'dc.zip',
      biosStorageKey: 'dreamcast',
      // Flycast reads these from the system directory. The mount points that
      // directory at /, so the zip paths are the paths the core opens.
      // archive.org/download/dc_boot has both dumps at the retail sizes.
      biosIaBaseUrl: 'https://archive.org/download/dc_boot',
      biosIaFiles: [
        { remote: 'dc_boot.bin', path: 'dc/dc_boot.bin', size: 2097152 },
        { remote: 'dc_flash.bin', path: 'dc/dc_flash.bin', size: 131072 }
      ],
      biosEntries: ['dc/dc_boot.bin', 'dc/dc_flash.bin'],
      biosEntrySizes: {
        'dc/dc_boot.bin': 2097152,
        'dc/dc_flash.bin': 131072
      },
      // Some dumps name the 2 MB boot ROM dc_bios.bin. Flycast still opens dc_boot.bin.
      biosEntryAliases: {
        'dc/dc_boot.bin': ['dc_bios.bin']
      },
      biosManualHint:
        'Name them dc_boot.bin and dc_flash.bin (dc_bios.bin counts as the boot file). They can sit at the top of the zip or inside a dc folder. The zip name does not matter.',
      biosHelp:
        'BIOS auto-loads once from Internet Archive (dc_boot.bin and dc_flash.bin), then stays in this browser. A manual zip just needs those two files inside it.',
      howto: [
        'Wait until BIOS says ready. To load it yourself, zip dc_boot.bin (2 MB) and dc_flash.bin (128 KB). The zip can have any name. Put the files at the top, or inside a dc folder. dc_bios.bin counts as the boot file.',
        'Browse the disc collection and choose Play in browser, or download the .chd from Internet Archive, then Load local disc.',
        'Most games are 200–900 MB, so Play in browser only works for the small ones. A .gdi is a file list and will not boot on its own.',
        'Dreamcast needs WebGL2. Arrow keys or a trackpad slide move the analog stick. Windows CE games such as Sega Rally 2 will not boot on this core.'
      ],
      romHelp:
        'Browse the disc collection and choose Play in browser. Only games up to 64 MB load in the page; most are 200–900 MB, so use Download instead and load the saved .chd here. BIOS auto-loads once. This core does not run Windows CE games.',
      showSaveStates: true,
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'X' },
        { label: 'B button', key: 'Z' },
        { label: 'X button', key: 'S' },
        { label: 'Y button', key: 'A' },
        { label: 'L / R triggers', key: 'Tab / R' },
        { label: 'Analog stick', key: 'Arrow keys / Trackpad' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    gb: {
      id: 'gb',
      title: 'Game Boy',
      subtitle: 'Game Boy & Game Boy Color',
      emoji: '👾',
      logo: commonsPhoto('Game-Boy-FL.png'),
      // EmulatorJS core: gambatte (handles both DMG and GBC).
      ejsCore: 'gb',
      fileAccept: '.gb,.gbc,.zip,.7z',
      fileExtsLabel: '.gb / .gbc',
      accentHex: '#8b5cf6',
      accentGoldHex: '#6d28d9',
      // Pull from two complementary IA items so the library spans both eras
      // gambatte handles. First source wins on dedupe — DMG titles get the
      // pristine no-intro builds, GBC-only games come from the curated
      // gameboycolorsystemcollection. Combined: Pokémon Red/Blue/Yellow,
      // Crystal/Gold/Silver, Metroid II, original Tetris, Super Mario Land
      // 1+2, Wario Land 1/2/3, Kirby's Dream Land 1+2, FF Adventure /
      // Legend, Castlevania I+II, Mega Man I-V, Zelda Link's Awakening +
      // Oracle of Ages / Seasons, etc.
      iaBaseUrl: [
        'https://archive.org/download/theentiregameboycollection',
        'https://archive.org/download/gameboycolorsystemcollection'
      ],
      // DMG names are tried first; a miss falls through to the Color pack.
      iaThumbnailSystems: ['Nintendo - Game Boy', 'Nintendo - Game Boy Color'],
      iaDescriptionPrefix: 'Classic Game Boy / Color game',
      romHelp:
        'Bring your own .gb / .gbc dump, or browse the collection and choose Play in browser. If that is slow, use Download instead and load the saved file here.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'Z' },
        { label: 'B button', key: 'X' },
        { label: 'Select', key: 'V' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    gba: {
      id: 'gba',
      title: 'GBA',
      subtitle: 'Game Boy Advance',
      emoji: '🟪',
      logo: commonsPhoto('Nintendo-Game-Boy-Advance-Purple-FL.png'),
      ejsCore: 'gba',
      fileAccept: '.gba,.zip,.7z',
      fileExtsLabel: '.gba',
      accentHex: '#7c3aed',
      accentGoldHex: '#6d28d9',
      // Sibling upload to the Game Boy item above: flat per-game .zip.
      // `nointro.gba` looks live but is `is_dark: true`, so every proxy
      // 404s on the directory listing.
      iaBaseUrl: 'https://archive.org/download/theentiregameboyadvancecollection',
      iaThumbnailSystems: ['Nintendo - Game Boy Advance'],
      iaDescriptionPrefix: 'Game Boy Advance game',
      iaPreferMetadata: true,
      howto: [
        'Tap a game, then Play in browser, or load your own .gba file.',
        'Game Boy and Game Boy Color carts belong on the Game Boy page.'
      ],
      romHelp:
        'This is GBA, not Game Boy. Carts usually Play in browser. For GB/GBC use the Game Boy page.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'Z' },
        { label: 'B button', key: 'X' },
        { label: 'L / R', key: 'Q / E' },
        { label: 'Select', key: 'V' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    nds: {
      id: 'nds',
      title: 'Nintendo DS',
      subtitle: 'Dual-screen handheld',
      emoji: '🖊️',
      logo: commonsPhoto('Nintendo-DS-Fat-Blue.jpg'),
      // EmulatorJS resolves `nds` to melonDS. No BIOS panel here on purpose:
      // bios7/bios9/firmware are optional for all three DS cores, and melonDS
      // logs "Missing bios/firmware in system directory. Using FreeBIOS."
      // rather than failing, so gating launch on an upload would be a lie.
      // DeSmuME / DeSmuME 2015 are reachable from the in-player Core setting.
      ejsCore: 'nds',
      fileAccept: '.nds,.zip,.7z',
      fileExtsLabel: '.nds',
      seoDescription:
        'Browser Nintendo DS emulator. Both screens stack in one window and a mouse or touchscreen doubles as the stylus, with no BIOS upload to hunt down. Load your own .nds dump; saves and save states stay on this device. Powered by EmulatorJS and melonDS.',
      // Coral rose — the one family the other twelve consoles left alone.
      accentHex: '#e11d48',
      accentGoldHex: '#9f1239',
      // Flat per-game .zip from the same uploader as the N64 pack, so the
      // metadata listing works without the nested-directory special case.
      iaBaseUrl: 'https://archive.org/download/pack-roms-nintendo-ds-eu-usa-jap-rabbits-games',
      iaThumbnailSystems: ['Nintendo - Nintendo DS'],
      iaDescriptionPrefix: 'Nintendo DS game',
      iaPreferMetadata: true,
      iaBinaryTimeout: 180000,
      howto: [
        'Both screens stack inside the one window. The lower screen is the touch screen.',
        'Click, tap, or drag on the lower screen to use the stylus.',
        'Tap a game, then Play in browser. If it stalls, use Download instead and load the saved file.',
        'If a game refuses to boot, switch from melonDS to DeSmuME under the settings gear.'
      ],
      romHelp:
        'Bring your own .nds dump, or choose Play in browser from the collection. Most games are 10–60 MB. Click or tap the lower screen to use the stylus.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'Z' },
        { label: 'B button', key: 'X' },
        { label: 'X button', key: 'A' },
        { label: 'Y button', key: 'S' },
        { label: 'L / R', key: 'Q / E' },
        { label: 'Touch screen', key: 'Mouse or touch' },
        { label: 'Select', key: 'V' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    // No browser core. The tile exists so the request has somewhere to land:
    // this page, which points at the desktop emulator.
    '3ds': {
      id: '3ds',
      title: 'Nintendo 3DS',
      subtitle: 'Not in the browser',
      emoji: '🎮',
      logo: commonsPhoto('Nintendo-3DS-AquaOpen.png'),
      pageTitle: 'Nintendo 3DS — Not in the Browser 🎮',
      desktopOnly: true,
      desktopName: 'Azahar',
      desktopUrl: 'https://azahar-emu.org/pages/download/',
      seoDescription:
        'Nintendo 3DS games do not run in a web browser. Download Azahar, a free Nintendo 3DS emulator for Windows, macOS, Linux, and Android, and play on your own computer.',
      // Aqua, the open 3DS in the photo. Clear of Game Gear teal.
      accentHex: '#0284c7',
      accentGoldHex: '#075985'
    },

    // No browser core yet. EmulatorJS has no GameCube core; the request is
    // tracked at linuxserver/emulatorjs#165 (PS2 or GameCube support). The page
    // links there and to Dolphin, the desktop emulator.
    gamecube: {
      id: 'gamecube',
      title: 'GameCube',
      subtitle: 'Not in the browser',
      emoji: '🎮',
      logo: commonsPhoto('Nintendo-GameCube-Console-FL.jpg'),
      pageTitle: 'GameCube — Not in the Browser 🎮',
      desktopOnly: true,
      desktopName: 'Dolphin',
      desktopUrl: 'https://dolphin-emu.org/download/',
      seoDescription:
        'GameCube games do not run in a web browser yet. Download Dolphin, a free GameCube and Wii emulator for Windows, macOS, Linux, and Android, and play on your own computer.',
      // Indigo, close to the GameCube's violet body without the PlayStation blue.
      accentHex: '#4f46e5',
      accentGoldHex: '#312e81'
    },

    neogeo: {
      id: 'neogeo',
      title: 'Neo Geo',
      subtitle: 'AES / MVS Arcade',
      emoji: '🥊',
      logo: commonsPhoto('Neo-Geo-AES-Console-Set.png'),
      // EmulatorJS arcade core → FinalBurn Neo (handles Neo Geo AES/MVS).
      ejsCore: 'arcade',
      fileAccept: '.zip,.7z',
      fileExtsLabel: '.zip (FBNeo set)',
      // SNK yellow-on-black identity.
      accentHex: '#eab308',
      accentGoldHex: '#a16207',
      // Flat per-game FBNeo zips (includes neogeo.zip BIOS in the same item).
      iaBaseUrl: 'https://archive.org/download/Neo-geoRomCollectionByGhostware',
      iaThumbnailSystems: ['SNK - Neo Geo', 'FBNeo - Arcade Games'],
      iaDescriptionPrefix: 'Neo Geo game',
      // BIOS / system zips live in the collection but aren't playable titles.
      iaExcludeNames: ['neogeo', 'gg-bios'],
      // FBNeo looks up the BIOS by filename; keep this exact.
      biosRequired: true,
      biosFileName: 'neogeo.zip',
      biosStorageKey: 'neogeo',
      biosHelp: 'BIOS auto-loads once from Internet Archive, then stays in this browser.',
      // Short steps on the boot card — keep it terse.
      howto: [
        'Wait for BIOS “ready”.',
        'Browse Collection, then Play in browser, or load a saved .zip.',
        'Skip random ROM sites — .bin dumps usually fail.'
      ],
      romHelp:
        'Neo Geo needs a matching FBNeo arcade .zip. Choose Play in browser from the collection, or load a saved .zip.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'X' },
        { label: 'B button', key: 'Z' },
        { label: 'C button', key: 'S' },
        { label: 'D button', key: 'A' },
        { label: 'Coin / Select', key: 'V' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    ngp: {
      id: 'ngp',
      title: 'Neo Geo Pocket',
      subtitle: 'NGP & Color',
      emoji: '🟠',
      logo: commonsPhoto('Neo-Geo-Pocket-Color-Blue-Left.png'),
      // EmulatorJS core → mednafen_ngp (original + Color carts).
      ejsCore: 'ngp',
      fileAccept: '.ngp,.ngc,.zip,.7z',
      fileExtsLabel: '.ngp / .ngc',
      // SNK orange — distinct from arcade yellow so the hub tiles don't collide.
      accentHex: '#f97316',
      accentGoldHex: '#c2410c',
      // Flat per-game zips (same Ghostware shape as the arcade Neo Geo item).
      iaBaseUrl: 'https://archive.org/download/Neo-GeoPocketColorRomCollectionByGhostware',
      iaThumbnailSystems: ['SNK - Neo Geo Pocket Color', 'SNK - Neo Geo Pocket'],
      iaDescriptionPrefix: 'Neo Geo Pocket Color game',
      howto: [
        'Tap a game, then Play in browser, or load your own .ngp / .ngc file.',
        'AES and MVS arcade sets belong on the Neo Geo page.'
      ],
      romHelp:
        'This is the handheld, not the arcade AES/MVS. Carts usually Play in browser. For arcade titles use the Neo Geo page.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'X' },
        { label: 'B button', key: 'Z' },
        { label: 'Option', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    snes: {
      id: 'snes',
      title: 'SNES',
      subtitle: 'Super Nintendo',
      emoji: '🟣',
      logo: commonsPhoto('SNES-Mod1-Console-Set.png'),
      // EmulatorJS core: snes9x.
      ejsCore: 'snes',
      fileAccept: '.sfc,.smc,.zip,.7z',
      fileExtsLabel: '.sfc / .smc',
      accentHex: '#7c3aed',
      accentGoldHex: '#5b21b6',
      // GoodSNES-style USA set, one zip per game. `snes-collection_202406`
      // was removed from Internet Archive, so every old download URL 404s.
      iaBaseUrl: 'https://archive.org/download/snesromsetcompleate',
      iaFileExtensions: ['.zip'],
      iaPreferMetadata: true,
      iaThumbnailSystems: ['Nintendo - Super Nintendo Entertainment System'],
      iaDescriptionPrefix: 'Classic SNES game',
      romHelp:
        'Bring your own .sfc / .smc dump, or browse the collection and choose Play in browser. If that is slow, use Download instead and load the saved file here.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'Z' },
        { label: 'B button', key: 'X' },
        { label: 'X button', key: 'A' },
        { label: 'Y button', key: 'S' },
        { label: 'L / R', key: 'Q / E' },
        { label: 'Select', key: 'V' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    n64: {
      id: 'n64',
      title: 'N64',
      subtitle: 'Nintendo 64',
      emoji: '🎲',
      logo: commonsPhoto('Nintendo-64-Console-FL.png'),
      // EmulatorJS resolves `n64` to mupen64plus_next (parallel-n64 on iOS).
      ejsCore: 'n64',
      fileAccept: '.z64,.n64,.v64,.zip,.7z',
      fileExtsLabel: '.z64 / .n64 / .v64',
      // Nintendo 64 logo red and deep blue.
      accentHex: '#e60012',
      accentGoldHex: '#1d4ed8',
      // Flat, per-game BigEndian ROMs. Files are usually 8–64 MB, so try
      // the proxy first but always offer the direct Archive download too.
      iaBaseUrl: 'https://archive.org/download/pack-roms-nintendo-64-eu-us-jap',
      iaThumbnailSystems: ['Nintendo - Nintendo 64'],
      iaDescriptionPrefix: 'Nintendo 64 game',
      iaFileExtensions: ['.z64'],
      iaBinaryTimeout: 180000,
      howto: [
        'Tap a game, then Play in browser.',
        'If it hangs, tap Download instead, wait for the file, then Load saved ROM.',
        'Arrow keys move the analog stick. Click and drag on the picture does too.'
      ],
      romHelp:
        'These games are big (often 8–64 MB). If Play in browser times out, use Download instead, then Load saved ROM.',
      controls: [
        { label: 'Analog stick', key: 'Arrow keys / Click and drag' },
        { label: 'A / B', key: 'X / S' },
        { label: 'C buttons', key: 'I / J / K / L' },
        { label: 'L / R', key: 'Q / E' },
        { label: 'Z trigger', key: 'Tab' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    ps1: {
      id: 'ps1',
      title: 'PS1',
      subtitle: 'PlayStation',
      emoji: '💿',
      logo: commonsPhoto('PSX-Console-wController.png'),
      // EmulatorJS core: pcsx_rearmed.
      ejsCore: 'psx',
      // Prefer single-file disc images; .bin+.cue needs companions and is awkward.
      fileAccept: '.chd,.pbp,.iso,.bin,.cue,.zip,.7z',
      fileExtsLabel: '.chd / .pbp / .iso',
      // PlayStation brand blue (not purple — site bias avoid).
      accentHex: '#0070d1',
      accentGoldHex: '#003791',
      // Curated Redump → CHD set (single-file discs EmulatorJS can load).
      // Raw .iso dumps are rare as flat IA listings; CHD is the searchable stand-in.
      // Disc images are 100–500+ MB. Direct play is best-effort; downloading
      // locally remains available when browser proxies cannot ferry the file.
      iaBaseUrl: 'https://archive.org/download/CuratedPSXRedumpCHDs',
      iaThumbnailSystems: ['Sony - PlayStation'],
      iaDescriptionPrefix: 'PlayStation game',
      iaFileExtensions: ['.chd'],
      iaPreferMetadata: true,
      iaExternalDownload: true,
      iaAllowInBrowser: true,
      iaBinaryTimeout: 300000,
      iaMaxRetries: 1,
      biosRequired: true,
      // Canonical name for pcsx_rearmed; IA source file is renamed on fetch.
      biosFileName: 'scph5501.bin',
      biosStorageKey: 'ps1',
      // PlayStationBIOSFilesNAEUJP returns 401; nested zip path works.
      biosIaBaseUrl: 'https://archive.org/download/PlayStationBios/PlayStation%20Bios.zip',
      biosIaFileName: 'SCPH-7001.bin',
      biosHelp:
        'US BIOS auto-loads once, then stays in this browser. EU/JP: load scph5502.bin / scph5500.bin manually.',
      howto: [
        'Wait for BIOS “ready”.',
        'Browse Collection → Play in browser, or Download instead then Load local disc.',
        'Use Save (F5) / Load (F9) on the bar — that is a quick save, not the in-game memory card menu.',
        'Gamepad recommended.'
      ],
      romHelp:
        'PS1 discs are large. If Play in browser times out, Download instead, then Load local disc. F5 quick-saves; F9 loads it. That is not the in-game memory card menu.',
      showSaveStates: true,
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: '× Cross', key: 'X' },
        { label: '○ Circle', key: 'Z' },
        { label: '□ Square', key: 'S' },
        { label: '△ Triangle', key: 'A' },
        { label: 'L1 / R1', key: 'Q / E' },
        { label: 'L2 / R2', key: 'Tab / R' },
        { label: 'Analog stick', key: 'Arrow keys' },
        { label: 'Select', key: 'V' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    psp: {
      id: 'psp',
      title: 'PSP',
      subtitle: 'PlayStation Portable',
      emoji: '🎮',
      logo: commonsPhoto('PSP-1000.png'),
      // EmulatorJS core: ppsspp. The only core in the shell with no
      // single-thread build (`requireThreads` in the EmulatorJS cores list),
      // so launch.js refuses to boot it without cross-origin isolation.
      ejsCore: 'psp',
      requiresThreads: true,
      // UMD dumps. EmulatorJS lists .elf / .prx too; those are homebrew.
      fileAccept: '.iso,.cso,.pbp',
      fileExtsLabel: '.iso / .cso / .pbp',
      seoDescription:
        'Browser PSP emulator. Pick a game from the PSP preservation collection on Internet Archive and play it in the page, or download a .cso and load it here. No BIOS to hunt down; saves and save states stay on this device. Needs a desktop browser with SharedArrayBuffer. Powered by EmulatorJS and PPSSPP.',
      // Slate — the PSP's piano-black case, clear of PS1 blue and Neo Geo yellow.
      accentHex: '#475569',
      accentGoldHex: '#1e293b',
      // Public flat .cso set. The Redump US item (PSP_US_Arquivista) is
      // access-restricted: its download links 401 unless you are logged in.
      iaBaseUrl: 'https://archive.org/download/psp-preservation-collection',
      iaThumbnailSystems: ['Sony - PlayStation Portable'],
      // libretro has art only for retail UMDs; the Minis and PSN titles in
      // this set (about two-thirds) get a drawn stand-in instead.
      artPlaceholder: true,
      iaDescriptionPrefix: 'PSP game',
      iaFileExtensions: ['.cso'],
      iaPreferMetadata: true,
      // Median game is about 30 MB, but a fifth run 200 MB to 1.6 GB. The
      // free CORS proxies cap or stall on big bodies (measured: 3 MB is
      // instant, 32 MB takes about a minute, and anything past 6 MB only
      // gets through one slow proxy), so games over iaInBrowserMaxMB go
      // straight to the download handoff instead of hanging on the loader.
      iaExternalDownload: true,
      iaAllowInBrowser: true,
      iaInBrowserMaxMB: 64,
      iaBinaryTimeout: 300000,
      iaMaxRetries: 1,
      howto: [
        'Tap a game, then Play in browser. Games up to 64 MB load in the page; a 30 MB game takes about a minute.',
        'Bigger games show Download from Internet Archive. Save the .cso, then load it here.',
        'PSP needs threads: use desktop Chrome, Edge, or Firefox. It will not start on a plain localhost server.',
        'Arrow keys move the analog stick. On a touchscreen, dragging on the game screen does too, and a quick tap presses ×. A gamepad works too.'
      ],
      romHelp:
        'Play in browser works for games up to 64 MB and can take a minute or more. Bigger games download from Internet Archive; load the saved .cso here. Lighter 2D and early 3D games run best.',
      showSaveStates: true,
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: '× Cross', key: 'X' },
        { label: '○ Circle', key: 'Z' },
        { label: '□ Square', key: 'S' },
        { label: '△ Triangle', key: 'A' },
        { label: 'L / R', key: 'Q / E' },
        { label: 'Analog', key: 'Arrow keys / Drag' },
        { label: 'Tap screen', key: 'Presses ×' },
        { label: 'Select', key: 'V' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    atari2600: {
      id: 'atari2600',
      title: 'Atari 2600',
      subtitle: 'Video Computer System',
      emoji: '🛸',
      logo: commonsPhoto('Atari-2600-Wood-4Sw-Set.png'),
      // EmulatorJS core: stella2014 (Stella).
      ejsCore: 'atari2600',
      fileAccept: '.a26,.bin,.zip,.7z',
      fileExtsLabel: '.a26 / .bin',
      seoDescription:
        'Browser Atari 2600 emulator. Browse the No-Intro collection on Internet Archive or load your own .a26 / .bin ROM; save states and gamepads stay on this device. Powered by EmulatorJS and Stella.',
      // Woodgrain brown — the console's case, kept clear of the orange and red hues.
      accentHex: '#b45309',
      accentGoldHex: '#78350f',
      // Flat per-game .zip set from No-Intro, grouped in one Atari 2600/ folder.
      // The item holds only 2600 titles, so no folder filter is needed.
      iaBaseUrl: 'https://archive.org/download/atari-2600-no-intro-romset-2026-05-29',
      iaThumbnailSystems: ['Atari - 2600'],
      iaDescriptionPrefix: 'Atari 2600 game',
      iaFileExtensions: ['.zip'],
      iaPreferMetadata: true,
      howto: ['Tap a game, then Play in browser, or load your own .a26 file.'],
      romHelp:
        'Bring your own .a26 / .bin dump, or browse the collection and choose Play in browser. If that is slow, use Download instead and load the saved file here.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'Fire button', key: 'Z' },
        { label: 'Select', key: 'V' },
        { label: 'Reset', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    lynx: {
      id: 'lynx',
      title: 'Atari Lynx',
      subtitle: 'Atari handheld',
      emoji: '🐱',
      logo: commonsPhoto('Atari-Lynx-I-Handheld.png'),
      // EmulatorJS core: handy.
      ejsCore: 'lynx',
      fileAccept: '.lnx,.lyx,.zip,.7z',
      fileExtsLabel: '.lnx',
      seoDescription:
        'Browser Atari Lynx emulator. Browse the Lynx collection on Internet Archive or load your own .lnx ROM. The boot image auto-loads once and stays on this device. Powered by EmulatorJS and Handy.',
      // Purple bezel of the original Lynx, clear of Game Boy violet.
      accentHex: '#6b21a8',
      accentGoldHex: '#4c1d95',
      // Flat per-game .lnx set, including the 512-byte boot image.
      iaBaseUrl: 'https://archive.org/download/AtariLynxRomCollectionByGhostware',
      iaThumbnailSystems: ['Atari - Lynx'],
      iaDescriptionPrefix: 'Atari Lynx game',
      iaFileExtensions: ['.lnx'],
      iaPreferMetadata: true,
      iaExcludeNames: ['[BIOS] Atari Lynx (USA, Europe)'],
      biosRequired: true,
      biosFileName: 'lynxboot.img',
      biosStorageKey: 'lynx',
      biosMinBytes: 512,
      biosIaFileName: '%5BBIOS%5D%20Atari%20Lynx%20%28USA%2C%20Europe%29.lnx',
      biosHelp:
        'Boot image (lynxboot.img) auto-loads once from the Lynx collection, then stays in this browser.',
      howto: [
        'Wait until BIOS says ready.',
        'Tap a game, then Play in browser, or load your own .lnx file.'
      ],
      romHelp:
        'Bring your own .lnx dump, or browse the collection and choose Play in browser. If that is slow, use Download instead and load the saved file here.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'Z' },
        { label: 'B button', key: 'X' },
        { label: 'Option 1', key: 'Q' },
        { label: 'Option 2', key: 'E' },
        { label: 'Pause', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    jaguar: {
      id: 'jaguar',
      title: 'Atari Jaguar',
      subtitle: 'Atari 64-bit console',
      emoji: '🐆',
      logo: commonsPhoto('Atari-Jaguar-Console-Set.jpg'),
      // EmulatorJS core: virtualjaguar. Compatibility is uneven.
      ejsCore: 'jaguar',
      fileAccept: '.j64,.jag,.zip,.7z',
      fileExtsLabel: '.j64 / .zip',
      seoDescription:
        'Browser Atari Jaguar emulator. Browse the No-Intro Jaguar set on Internet Archive or load your own .j64 or .zip. Some games do not boot. Powered by EmulatorJS and Virtual Jaguar.',
      // Dark red of the Jaguar case, kept off the NES and N64 reds.
      accentHex: '#9f1239',
      accentGoldHex: '#881337',
      // Flat per-game .zip set, each a few megabytes.
      iaBaseUrl: 'https://archive.org/download/atari-jaguar-no-intro_unzipped',
      iaThumbnailSystems: ['Atari - Jaguar'],
      iaDescriptionPrefix: 'Atari Jaguar game',
      iaFileExtensions: ['.zip'],
      iaPreferMetadata: true,
      howto: ['Tap a game, then Play in browser, or load your own .j64 or .zip file.'],
      romHelp:
        'Bring your own .j64 or .zip, or browse the collection and choose Play in browser. Some Jaguar games still fail to boot in this core.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'Z' },
        { label: 'B button', key: 'X' },
        { label: 'C button', key: 'S' },
        { label: 'Option', key: 'Enter' },
        { label: 'Pause', key: 'V' },
        { label: 'Keypad', key: 'Number keys' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    virtualboy: {
      id: 'virtualboy',
      title: 'Virtual Boy',
      subtitle: 'Nintendo tabletop console',
      emoji: '🔴',
      logo: commonsPhoto('Virtual-Boy-Set.png'),
      // EmulatorJS core: beetle_vb.
      ejsCore: 'vb',
      fileAccept: '.vb,.zip,.7z',
      fileExtsLabel: '.vb',
      seoDescription:
        'Browser Virtual Boy emulator. Browse the Virtual Boy collection on Internet Archive or load your own .vb ROM; save states and gamepads stay on this device. Powered by EmulatorJS and beetle_vb.',
      // Visor red, darker than the NES and N64 reds already on the hub.
      accentHex: '#7f1d1d',
      accentGoldHex: '#450a0a',
      // Flat per-game .vb set. The whole library is a few dozen titles.
      iaBaseUrl: 'https://archive.org/download/CentralArquivista-NintendoVirtualBoy',
      iaThumbnailSystems: ['Nintendo - Virtual Boy'],
      iaDescriptionPrefix: 'Virtual Boy game',
      iaFileExtensions: ['.vb'],
      iaPreferMetadata: true,
      howto: ['Tap a game, then Play in browser, or load your own .vb file.'],
      romHelp:
        'Bring your own .vb dump, or browse the collection and choose Play in browser. If that is slow, use Download instead and load the saved file here.',
      controls: [
        { label: 'Left D-Pad', key: 'Arrow keys' },
        { label: 'A button', key: 'Z' },
        { label: 'B button', key: 'X' },
        { label: 'L', key: 'Q' },
        { label: 'R', key: 'E' },
        { label: 'Select', key: 'V' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    turbografx16: {
      id: 'turbografx16',
      title: 'TurboGrafx-16',
      subtitle: 'PC Engine, NEC 16-bit',
      emoji: '🎴',
      logo: commonsPhoto('NEC-TurboGrafx-16-Console-FL.jpg'),
      // EmulatorJS core: mednafen_pce (PC Engine / TurboGrafx-16 HuCards).
      ejsCore: 'pce',
      fileAccept: '.pce,.zip,.7z',
      fileExtsLabel: '.pce / .7z',
      seoDescription:
        'Browser TurboGrafx-16 emulator. Browse the No-Intro PC Engine and TurboGrafx-16 collection on Internet Archive or load your own .pce ROM; save states and gamepads stay on this device. Powered by EmulatorJS and Mednafen.',
      // Lime, clear of Game Gear teal, Saturn emerald and Neo Geo Pocket orange.
      accentHex: '#65a30d',
      accentGoldHex: '#3f6212',
      // Flat per-game .7z set from No-Intro (NEC - PC Engine - TurboGrafx 16), HuCards only.
      iaBaseUrl: 'https://archive.org/download/nointro.tg-16',
      iaThumbnailSystems: ['NEC - PC Engine - TurboGrafx 16'],
      iaDescriptionPrefix: 'TurboGrafx-16 game',
      iaFileExtensions: ['.7z'],
      iaPreferMetadata: true,
      // CD System Cards and the Games Express card are BIOS, not playable titles.
      iaExcludeNames: [
        '[BIOS] CD-ROM System (Japan) (En) (v1.0)',
        '[BIOS] CD-ROM System (Japan) (En) (v2.0)',
        '[BIOS] CD-ROM System (Japan) (En) (v2.1)',
        '[BIOS] Games Express CD Card (Japan) (En) (Blue Version) (Unl)',
        '[BIOS] Games Express CD Card (Japan) (En) (Green Version) (Unl)',
        '[BIOS] Super CD-ROM System (Japan) (En) (v3.0)',
        '[BIOS] TurboGrafx CD Super System Card (USA) (v3.0)',
        '[BIOS] TurboGrafx CD System Card (USA) (v2.0)'
      ],
      howto: [
        'Tap a game, then Play in browser, or load your own .pce file.',
        'PC Engine CD and Super CD-ROM² discs are not in this collection yet.'
      ],
      romHelp:
        'Bring your own .pce dump, or browse the collection and choose Play in browser. If that is slow, use Download instead and load the saved file here.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: 'I button', key: 'Z' },
        { label: 'II button', key: 'X' },
        { label: 'Select', key: 'V' },
        { label: 'Run', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },

    flash: {
      id: 'flash',
      title: 'Flash',
      subtitle: 'Classic .swf games',
      emoji: '⚡',
      // Ruffle, not an EmulatorJS core. launch.js mounts the player itself.
      player: 'ruffle',
      // The sheet rows and captured thumbnails are maintained by hand.
      // A full emulator dump must not replace them with a bare Archive listing.
      preserveCatalog: true,
      // Extensions only. iPad Safari maps accept to system file types, and it
      // has none for .swf or application/x-shockwave-flash, so that MIME type
      // greys out every file in the picker — a loose .swf and a .zip alike.
      // launch.js drops accept on that picker. A .zip is unpacked before play.
      fileAccept: '.swf,.zip',
      fileExtsLabel: '.swf / .zip',
      accentHex: '#dc2626',
      accentGoldHex: '#7f1d1d',
      iaBaseUrl: 'https://archive.org/download/banned-from-equestria-daily-1.5',
      iaFileExtensions: ['.swf'],
      iaDescriptionPrefix: 'Classic Flash game',
      iaPreferMetadata: true,
      seoDescription:
        'Play classic Flash games in the browser with Ruffle. Browse the collection or load your own .swf. The game stays on this page, and the keyboard and mouse go to the game.',
      romHelp:
        'Browse the collection and choose Play in browser, or load your own .swf or a .zip that contains one. Games stay on this page.',
      controls: [
        { label: 'Play', key: 'Click or tap' },
        { label: 'Keyboard', key: 'Arrow keys and Space, when the game uses them' }
      ]
    }
  };

  /**
   * Path landers: /emulator/nes/, /emulator/sega/, …
   * Legacy query: /emulator/?console=nes (rewritten to the path form).
   */
  function getConsoleIdFromPathname(pathname) {
    const parts = String(pathname || '')
      .replace(/\/+$/, '')
      .split('/')
      .filter(Boolean);
    if (parts[0] !== 'emulator' || !parts[1]) return null;
    const id = parts[1].toLowerCase();
    return CONSOLES[id] ? id : null;
  }

  function getConsoleIdFromSearch(search) {
    const params = new URLSearchParams(search || '');
    const requested = (params.get('console') || '').toLowerCase();
    return CONSOLES[requested] ? requested : null;
  }

  // Prefer path landers; fall back to ?console= for old bookmarks / embeds.
  function getConsoleId() {
    return (
      getConsoleIdFromPathname(window.location.pathname) ||
      getConsoleIdFromSearch(window.location.search)
    );
  }

  /** Canonical deep-link path for a console id (`nes` → `/emulator/nes/`). */
  function emulatorConsolePath(id) {
    return `/emulator/${id}/`;
  }

  /**
   * On the hub (`/emulator/`) with `?console=<id>`, replace with the
   * path lander so sitemap/canonical and the live URL match. Preserves
   * other query params (`rom`, `tv`, …) and the hash.
   * @returns {boolean} true if a navigation was started
   */
  function canonicalizeEmulatorConsoleUrl() {
    if (getConsoleIdFromPathname(window.location.pathname)) return false;
    const id = getConsoleIdFromSearch(window.location.search);
    if (!id) return false;
    const norm = String(window.location.pathname || '/')
      .replace(/\/+$/, '')
      .replace(/\/index\.html$/i, '');
    if (norm !== '/emulator') return false;

    const params = new URLSearchParams(window.location.search);
    params.delete('console');
    const qs = params.toString();
    const dest = emulatorConsolePath(id) + (qs ? `?${qs}` : '') + (window.location.hash || '');
    window.location.replace(dest);
    return true;
  }

  window.EMULATOR_CONSOLES = CONSOLES;
  window.getEmulatorConsole = function getEmulatorConsole() {
    const id = getConsoleId();
    return id ? CONSOLES[id] : null;
  };
  window.getEmulatorConsoleId = getConsoleId;
  window.getEmulatorConsoleIdFromPathname = getConsoleIdFromPathname;
  window.emulatorConsolePath = emulatorConsolePath;
  window.canonicalizeEmulatorConsoleUrl = canonicalizeEmulatorConsoleUrl;
})();
