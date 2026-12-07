// Text for the (i) About dialog on /doom/. /shared/about-dialog.js imports
// this on the first click. The mod credits repeat the page's own FAQ copy,
// so change them together.

export default {
  title: 'About this DOOM',
  lead: 'DOOM running in your browser. Pick a flavor, press launch, and it plays in the page.',
  sections: [
    {
      heading: 'How it works',
      text: 'The engine is UZDoom, from the GZDoom family, compiled to WebAssembly. This page loads it, fetches the game files you pick, and adds the menus, touch controls, and saves. The engine is not written here.'
    },
    {
      heading: 'Engine',
      items: [
        { label: 'UZDoom', href: 'https://github.com/UZDoom/UZDoom', text: 'The engine.' },
        {
          label: 'uzdoom-wasm',
          href: 'https://github.com/abootnet/uzdoom-wasm',
          text: 'The WebAssembly port.'
        },
        {
          label: 'Freedoom',
          href: 'https://freedoom.github.io/',
          text: 'Free, open-source game data. Most flavors run on it.'
        }
      ]
    },
    {
      heading: 'Mods and maps',
      items: [
        { label: 'Legend of DOOM', text: 'A fan-made Zelda-themed conversion.' },
        { label: 'Mario DOOM', text: 'By Valigarmander.' },
        { label: 'Super MAYhem 17', text: 'A Mario map campaign.' },
        { label: 'Metroid DOOM', text: "Spram's Metroidvania conversion." },
        { label: 'Castlevania: Simon’s Destiny', text: 'By Batandy.' },
        { label: 'Sonic DOOM', text: 'By AeriaVelocity.' },
        { label: 'Batman DOOM', text: 'By ACE Team.' },
        { label: 'Zombies', text: 'By T.C.H.G.' },
        { label: 'Sigil and Sigil II', text: 'By John Romero.' },
        { label: 'Pokémon DOOM', text: 'By John Dizon.' },
        { label: 'Simpsons DOOM', text: 'By Blauwkamp and Fuoco.' },
        { label: 'Pirate DOOM', text: 'By Arch.' }
      ]
    },
    {
      heading: 'Your files',
      text: 'DOOM’s own game file and most mods are not bundled with the page. They download when you launch a flavor, and they and your saves stay in your browser. DOOM is a trademark of id Software.'
    },
    {
      heading: 'Credits',
      items: [
        {
          label: 'Internet Archive',
          href: 'https://archive.org/details/pokemon-doom-wad',
          text: 'Hosts the Pokémon DOOM file.'
        },
        {
          label: 'idgames archive',
          text: 'The Batman, Sigil, Super MAYhem and other idgames maps download from its mirror.'
        },
        {
          label: 'Missing a credit?',
          href: 'https://github.com/joeheyming/joeheyming.github.com/issues',
          text: 'Open an issue and it gets added.'
        }
      ]
    }
  ]
};
