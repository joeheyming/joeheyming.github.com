// Configuration for Posts.
//
// Writes — POST to a Google Form `formResponse` endpoint (CORS-blind).
// Reads  — fetch the linked Sheet via the public gviz JSON endpoint.
// Text-only notes. The Form still has an attachment field; clients leave it
// empty and Apps Script quarantines any media that arrives anyway.
//
// Replace placeholders after one-time Google Form / Sheet wiring.

export const CONFIG = {
  pollIntervalMs: 12000,

  // Newest published notes stay on the corkboard. A few older notes with
  // the most reactions keep a slot too. Browse still lists every post.
  boardNewestSlots: 16,
  boardFeaturedSlots: 8,
  // Fraction of the world. Small so notes can sit together as a cluster.
  noteClearance: 0.02,
  // How far a new note may wander from the spot it was dropped.
  clusterSpread: 0.06,

  // Figma-style canvas camera. minZoom pulls back past the whole world so the
  // cork shows around it. maxZoom is close enough to read a note on a phone.
  minZoom: 0.18,
  maxZoom: 4,
  // World size as a multiple of the viewport. A bit larger than the screen so a
  // second cluster can sit off to the side. Saved positions are fractions of
  // this world, so a bigger number pushes every note farther apart.
  worldScale: 2.5,

  // Google Form `formResponse` URL.
  // https://docs.google.com/forms/d/e/<FORM_ID>/formResponse
  formActionUrl:
    'https://docs.google.com/forms/d/e/1FAIpQLSeNg3wkQ5sgF51BsHIIyLrLazyCkLLQEQPgGG8I3SAsd5fblg/formResponse',

  // entry.NNNNNNNN field IDs from the form's prefilled / viewform URL.
  entryIds: {
    text: 'entry.947783301',
    attachment: 'entry.103900252',
    email: 'entry.1401609934',
    // Physical columns are honeypot then metadata. Form question titles are
    // swapped, so the header row reads metadata then honeypot. These entry
    // ids follow where responses land, not the title text.
    metadata: 'entry.53437001',
    honeypot: 'entry.2101642131'
  },

  // Spreadsheet ID (between /spreadsheets/d/ and /edit).
  sheetId: '12Jwsh6AMSOuozwjGAGinuSpfqJK02oYV0uorUNAZdRQ',
  responsesTab: 'Form Responses 1',

  // Whole URL-encoded form body must stay under Google Forms' 413 limit.
  maxFormBodyBytes: 16000,

  // sessionStorage / IndexedDB draft key used by share-client.js
  draftKey: 'posts-draft-v1'
};

export function isConfigured(c = CONFIG) {
  return (
    !c.formActionUrl.includes('YOUR_FORM_ID') &&
    !c.sheetId.includes('YOUR_SHEET_ID') &&
    !c.entryIds.text.includes('1111111111')
  );
}
