// The About dialog. Loaded on the first click of a [data-about] button by
// /shared/about.js; it reads the page's text from the module the button names.
//
// That module's default export is an AboutContent, or a function that
// returns one (so an emulator lander can describe its own console).
//
// Text is set with textContent and links are built as elements, so content
// never goes through innerHTML.

/**
 * @typedef {object} AboutItem
 * @property {string} [label] bold name, or the link text when href is set
 * @property {string} [text] what it is, shown after the label
 * @property {string} [href] an https:// URL or a site-absolute path
 */

/**
 * @typedef {object} AboutSection
 * @property {string} heading
 * @property {string} [text]
 * @property {AboutItem[]} [items]
 */

/**
 * @typedef {object} AboutContent
 * @property {string} title
 * @property {string} [lead]
 * @property {AboutSection[]} sections
 */

const TITLE_ID = 'about-dialog-title';

/** @type {HTMLDialogElement | null} */
let current = null;

/** @param {string} href */
function isSafeHref(href) {
  return /^https:\/\//.test(href) || /^\/(?!\/)/.test(href);
}

/**
 * @param {Document} doc
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 */
function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {Document} doc
 * @param {AboutItem} item
 */
function renderItem(doc, item) {
  const li = el(doc, 'li');
  const label = item.label || '';
  if (item.href && isSafeHref(item.href)) {
    const a = el(doc, 'a', '', label || item.href);
    a.setAttribute('href', item.href);
    if (item.href.startsWith('https://')) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    }
    li.append(a);
  } else if (label) {
    li.append(el(doc, 'strong', '', label));
  }
  if (item.text) li.append((label ? ' — ' : '') + item.text);
  return li;
}

/**
 * Build the dialog element for some content. Does not attach or open it.
 * @param {Document} doc
 * @param {AboutContent} content
 */
export function renderAbout(doc, content) {
  const dialog = /** @type {HTMLDialogElement} */ (el(doc, 'dialog', 'about-dialog'));
  dialog.setAttribute('aria-labelledby', TITLE_ID);

  const head = el(doc, 'div', 'about-dialog__head');
  const title = el(doc, 'h2', 'about-dialog__title', content.title);
  title.id = TITLE_ID;
  const close = el(doc, 'button', 'about-dialog__close', 'Close');
  close.setAttribute('type', 'button');
  close.setAttribute('data-about-close', '');
  head.append(title, close);

  const body = el(doc, 'div', 'about-dialog__body');
  if (content.lead) body.append(el(doc, 'p', 'about-dialog__lead', content.lead));
  for (const section of content.sections) {
    body.append(el(doc, 'h3', 'about-dialog__heading', section.heading));
    if (section.text) body.append(el(doc, 'p', 'about-dialog__text', section.text));
    if (section.items && section.items.length) {
      const list = el(doc, 'ul', 'about-dialog__list');
      for (const item of section.items) list.append(renderItem(doc, item));
      body.append(list);
    }
  }

  dialog.append(head, body);
  return dialog;
}

/**
 * Open the About dialog for a [data-about] button. Resolves once it is open;
 * rejects if the page's content module does not load or is malformed.
 * @param {HTMLElement} trigger
 * @param {{ load?: (src: string) => Promise<{ default: unknown }> }} [options]
 *   `load` replaces the dynamic import, for tests.
 */
export async function openAbout(trigger, options = {}) {
  if (current) return;
  const load = options.load || ((src) => import(src));
  const src = trigger.getAttribute('data-about');
  if (!src) throw new Error('data-about is empty');

  const mod = await load(src);
  const content = typeof mod.default === 'function' ? await mod.default(trigger) : mod.default;
  if (!content || typeof content.title !== 'string' || !Array.isArray(content.sections)) {
    throw new Error(`${src} did not export About content`);
  }
  if (current) return;

  const doc = trigger.ownerDocument;
  const dialog = renderAbout(doc, /** @type {AboutContent} */ (content));
  current = dialog;

  dialog.addEventListener('click', (event) => {
    const target = /** @type {HTMLElement} */ (event.target);
    if (target === dialog || target.closest('[data-about-close]')) dialog.close();
  });
  // The page behind may be a game that reads the keyboard from the document.
  for (const type of ['keydown', 'keyup', 'keypress']) {
    dialog.addEventListener(type, (event) => event.stopPropagation());
  }
  dialog.addEventListener('close', () => {
    dialog.remove();
    current = null;
    trigger.focus();
  });

  doc.body.append(dialog);
  try {
    dialog.showModal();
  } catch (error) {
    dialog.remove();
    current = null;
    throw error;
  }
}
