// Text for the (i) About dialog on /stepmania/. /shared/about-dialog.js
// imports this on the first click.

export default {
  title: 'About this game',
  lead: 'A dance rhythm game in your browser. Hit the arrows to the beat.',
  sections: [
    {
      heading: 'How it works',
      text: 'The game engine is written for this site and draws to a canvas. It reads .sm and .ssc simfiles, the chart formats StepMania uses, so the same song packs play here.'
    },
    {
      heading: 'Songs',
      text: 'The song library comes from Zenius -I- vanisher, a community archive of simfiles. The charts and audio belong to their step artists and musicians. Packs you build here are saved on this device.',
      items: [
        {
          label: 'Zenius -I- vanisher',
          href: 'https://zenius-i-vanisher.com/',
          text: 'Where the song library comes from.'
        }
      ]
    },
    {
      heading: 'Credits',
      items: [
        {
          label: 'StepMania',
          href: 'https://www.stepmania.com/',
          text: 'The open-source game this one is modeled on. This is not an official version and is not affiliated with it.'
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
