// Per-console help copy: romHelp, howto, controls, biosHelp, biosManualHint.
// Only a console page reads these (its boot card, key sheet, and play path), so
// consoles.js stays small enough for the hub picker. Console pages load this file
// right after consoles.js; the hub does not.
(function () {
  'use strict';

  const COPY = {
    nes: {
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
      romHelp:
        'Bring your own .32x / .bin dump, or browse the collection and choose Play in browser. If that is slow, use Download instead and load the saved file here.',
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
    neogeo: {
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
      howto: [
        'Tap a game, then Play in browser. Games up to 64 MB load in the page; a 30 MB game takes about a minute.',
        'Bigger games show Download from Internet Archive. Save the .cso, then load it here.',
        'The emulator is PPSSPP with a WebAssembly JIT. It compiles the code a game runs most while it plays, so the first moments can be slower.',
        'Arrow keys move the analog stick too. A gamepad works. On a touchscreen there is an on-screen pad; dragging on the game screen moves the stick, and a quick tap presses ×. Double-click the game for fullscreen.'
      ],
      romHelp:
        'Play in browser works for games up to 64 MB and can take a minute or more. Bigger games download from Internet Archive; load the saved .cso here. Lighter 2D and early 3D games run best.',
      controls: [
        { label: 'D-Pad', key: 'Arrow keys' },
        { label: '× Cross', key: 'X' },
        { label: '○ Circle', key: 'Z' },
        { label: '□ Square', key: 'S' },
        { label: '△ Triangle', key: 'A' },
        { label: 'L / R', key: 'Q / E' },
        { label: 'Analog', key: 'Arrow keys / T F G H / Drag' },
        { label: 'Tap screen', key: 'Presses ×' },
        { label: 'Select', key: 'V' },
        { label: 'Start', key: 'Enter' },
        { label: 'Save state', key: 'F5' },
        { label: 'Load state', key: 'F9' }
      ]
    },
    atari2600: {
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
      romHelp:
        'Browse the collection and choose Play in browser, or load your own .swf or a .zip that contains one. Games stay on this page.',
      controls: [
        { label: 'Play', key: 'Click or tap' },
        { label: 'Keyboard', key: 'Arrow keys and Space, when the game uses them' }
      ]
    }
  };

  const CONSOLES = window.EMULATOR_CONSOLES;
  if (!CONSOLES) return;
  Object.keys(COPY).forEach(function (id) {
    if (CONSOLES[id]) Object.assign(CONSOLES[id], COPY[id]);
  });
})();
