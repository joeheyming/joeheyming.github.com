/**
 * Shared Posts feed helpers (gviz read path).
 * Used by the board and the home-page latest-note teaser.
 */

import { CONFIG, isConfigured } from './config.js';
import {
  isReactionEmoji,
  isReactId,
  MAX_DISTINCT_REACTIONS,
  reactionsFromMetadata,
  recentReactIdsFromMetadata
} from './reactions.js';

/**
 * @typedef {{
 *   id: string,
 *   ts: number,
 *   text: string,
 *   email: string,
 *   hasAttachment: boolean
 * }} FeedPost
 */

/**
 * Board Post shape (visible remote rows after chunk reassembly).
 * @typedef {{
 *   id: string,
 *   ts: number,
 *   text: string,
 *   attachments: string[],
 *   email: string,
 *   x: number,
 *   y: number,
 *   pending: boolean,
 *   reactions: Record<string, number>
 * }} BoardPost
 */

/**
 * @param {string} [tab]
 * @returns {Promise<{ cols: string[], rows: unknown[][] }>}
 */
export async function fetchTab(tab = CONFIG.responsesTab) {
  const url = `https://docs.google.com/spreadsheets/d/${
    CONFIG.sheetId
  }/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(tab)}`;
  const text = await fetch(url, { cache: 'no-store' }).then((r) => r.text());
  const m = text.match(/setResponse\(([\s\S]*)\);?\s*$/);
  if (!m) throw new Error('gviz parse failed');
  const json = JSON.parse(m[1]);
  if (!json.table || !json.table.rows) return { cols: [], rows: [] };
  const cols = (json.table.cols || []).map((c) => (c && c.label) || '');
  const rows = json.table.rows.map((r) => (r.c || []).map((c) => (c == null ? null : c.v)));
  return { cols, rows };
}

/**
 * @param {unknown} v
 * @returns {number}
 */
export function parseTs(v) {
  if (v == null) return 0;
  if (typeof v === 'number') return v;
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'string') {
    const m = v.match(/^Date\((\d+),(\d+),(\d+)(?:,(\d+),(\d+),(\d+))?\)$/);
    if (m) {
      return new Date(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
    }
    const t = Date.parse(v);
    return Number.isNaN(t) ? 0 : t;
  }
  return 0;
}

/**
 * @param {string[]} cols
 * @param {string[]} names
 */
export function colIndex(cols, names) {
  const lower = cols.map((c) => String(c).toLowerCase());
  for (const name of names) {
    const i = lower.findIndex((c) => c.includes(name));
    if (i >= 0) return i;
  }
  return -1;
}

/**
 * @param {unknown} raw
 * @returns {Record<string, unknown>|null}
 */
export function parseMetadata(raw) {
  if (raw == null || raw === '') return null;
  try {
    const value = JSON.parse(String(raw));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * @param {unknown} raw
 * @returns {{ id: string, index: number, total: number, data: string }|null}
 */
export function parseAttachmentChunk(raw) {
  if (raw == null) return null;
  const match = String(raw).match(/^posts-attachment-chunk-v1\|([^|]+)\|(\d+)\|(\d+)\|([\s\S]*)$/);
  if (!match) return null;
  const index = Number(match[2]);
  const total = Number(match[3]);
  if (!Number.isInteger(index) || !Number.isInteger(total) || total < 1 || index >= total) {
    return null;
  }
  return { id: match[1], index, total, data: match[4] };
}

/**
 * @param {unknown} raw
 * @returns {string[]}
 */
export function parseAttachments(raw) {
  if (raw == null || raw === '') return [];
  const s = String(raw).trim();
  if (!s) return [];
  if (s.startsWith('[')) {
    try {
      const arr = JSON.parse(s);
      if (Array.isArray(arr)) {
        return arr
          .map(String)
          .map((u) => u.trim())
          .filter((u) => /^https?:\/\//i.test(u) || u.startsWith('data:'));
      }
    } catch {
      /* fall through */
    }
  }
  return s
    .split(/\n+/)
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u) || u.startsWith('data:'));
}

/**
 * @param {string} s
 */
export function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * @param {unknown} value
 * @param {number} fallback
 */
export function clampCoordinate(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(0.94, Math.max(0.06, n)) : fallback;
}

/**
 * @param {string} id
 * @param {{ x?: unknown, y?: unknown }|null|undefined} metadata
 */
export function positionFor(id, metadata) {
  const fallbackX = (parseInt(hashStr(`${id}:x`), 36) % 6400) / 10000 + 0.18;
  const fallbackY = (parseInt(hashStr(`${id}:y`), 36) % 6400) / 10000 + 0.18;
  return {
    x: clampCoordinate(metadata?.x, fallbackX),
    y: clampCoordinate(metadata?.y, fallbackY)
  };
}

/**
 * Strip light markdown noise for a one-line teaser.
 * @param {string} text
 */
export function previewText(text) {
  return String(text || '')
    .replace(/[#>*_`~\-[\]]/g, ' ')
    .replace(/[()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {number} ts
 */
export function formatWhen(ts) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

/**
 * Resolve gviz column indices used by both the board and the home teaser.
 * @param {string[]} cols
 */
function resolveColumnIndices(cols) {
  const iTs = colIndex(cols, ['timestamp', 'time']);
  const iText = colIndex(cols, ['text', 'post', 'body', 'message']);
  const iAttach = colIndex(cols, [
    'attachment',
    'attachments',
    'images',
    'image',
    'media',
    'photos'
  ]);
  const iEmail = colIndex(cols, ['email', 'e-mail']);
  const iName = colIndex(cols, ['name', 'author']);
  const iMetadata = colIndex(cols, ['metadata']);
  const iHoney = colIndex(cols, ['honeypot', 'comments', 'website', 'spam']);

  return {
    tIdx: iTs >= 0 ? iTs : 0,
    textIdx: iText >= 0 ? iText : 1,
    attachIdx: iAttach >= 0 ? iAttach : 2,
    emailIdx: iName >= 0 ? iName : iEmail >= 0 ? iEmail : 3,
    metadataIdx: iMetadata >= 0 ? iMetadata : -1,
    honeyIdx: iHoney >= 0 ? iHoney : 5
  };
}

/**
 * The live form's metadata and honeypot question titles are swapped, so the
 * header row says metadata then honeypot while responses land the other way.
 * When the column labeled honeypot is post JSON and the one labeled metadata
 * is not, read them the other way around.
 * @param {unknown[][]} rows
 * @param {number} metadataIdx
 * @param {number} honeyIdx
 */
function alignTrapColumns(rows, metadataIdx, honeyIdx) {
  if (metadataIdx < 0 || honeyIdx < 0 || metadataIdx === honeyIdx) {
    return { metadataIdx, honeyIdx };
  }
  const labeledMeta = postMetadataHits(rows, metadataIdx);
  const labeledHoney = postMetadataHits(rows, honeyIdx);
  if (
    labeledHoney.hits > 0 &&
    labeledHoney.hits * 2 >= labeledHoney.seen &&
    labeledMeta.hits === 0
  ) {
    return { metadataIdx: honeyIdx, honeyIdx: metadataIdx };
  }
  return { metadataIdx, honeyIdx };
}

/**
 * @param {unknown[][]} rows
 * @param {number} col
 */
function postMetadataHits(rows, col) {
  let hits = 0;
  let seen = 0;
  for (const row of rows) {
    if (seen >= 30) break;
    if (!row || col >= row.length) continue;
    const cell = row[col];
    if (cell == null || String(cell).trim() === '') continue;
    seen += 1;
    if (isPostMetadataCell(cell)) hits += 1;
  }
  return { hits, seen };
}

/**
 * @param {unknown} raw
 */
function isPostMetadataCell(raw) {
  const meta = parseMetadata(raw);
  if (!meta) return false;
  if (typeof meta.id === 'string' && meta.id) return true;
  if (
    (meta.action === 'remove' || meta.action === 'move' || meta.action === 'react') &&
    typeof meta.targetId === 'string' &&
    meta.targetId
  ) {
    return true;
  }
  return false;
}

/**
 * @param {string[]} cols
 * @param {unknown[][]} rows
 */
function columnsFor(cols, rows) {
  const resolved = resolveColumnIndices(cols);
  const aligned = alignTrapColumns(rows, resolved.metadataIdx, resolved.honeyIdx);
  return { ...resolved, metadataIdx: aligned.metadataIdx, honeyIdx: aligned.honeyIdx };
}

/**
 * Build visible remote board posts from a gviz table (moves, removes, chunks).
 * @param {string[]} cols
 * @param {unknown[][]} rows
 * @returns {{ posts: BoardPost[], removedIds: Set<string>, seenReactIds: Set<string> }}
 */
export function parseBoardPosts(cols, rows) {
  const { tIdx, textIdx, attachIdx, emailIdx, metadataIdx, honeyIdx } = columnsFor(cols, rows);

  /** @type {BoardPost[]} */
  const remote = [];
  /** @type {Map<string, { id: string, total: number, chunks: (string|undefined)[], text: string, email: string, metadata: Record<string, unknown>|null, ts: number }>} */
  const chunkGroups = new Map();
  const removedIds = new Set();
  /** @type {Map<string, { x: number, y: number }>} */
  const movedPositions = new Map();
  /** @type {Array<{ targetId: string, emoji: string, delta: unknown, reactId: string }>} */
  const reactEvents = [];
  /** @type {Set<string>} */
  const seenReactIds = new Set();
  /** @type {Map<string, Set<string>>} */
  const recentById = new Map();

  for (const row of rows) {
    const honey = honeyIdx < row.length ? row[honeyIdx] : '';
    if (honey != null && String(honey).trim() !== '') continue;

    const text = textIdx < row.length && row[textIdx] != null ? String(row[textIdx]) : '';
    const rawAttachment = attachIdx < row.length ? row[attachIdx] : '';
    const email = emailIdx < row.length && row[emailIdx] != null ? String(row[emailIdx]) : '';
    const ts = parseTs(tIdx < row.length ? row[tIdx] : null);
    const metadata = parseMetadata(
      metadataIdx >= 0 && metadataIdx < row.length ? row[metadataIdx] : ''
    );
    if (metadata?.action === 'remove' && typeof metadata.targetId === 'string') {
      removedIds.add(metadata.targetId);
      continue;
    }
    if (metadata?.action === 'move' && typeof metadata.targetId === 'string') {
      movedPositions.set(metadata.targetId, positionFor(metadata.targetId, metadata));
      continue;
    }
    if (metadata?.action === 'react' && typeof metadata.targetId === 'string') {
      const reactId = typeof metadata.reactId === 'string' ? metadata.reactId : '';
      if (reactId) seenReactIds.add(reactId);
      reactEvents.push({
        targetId: metadata.targetId,
        emoji: typeof metadata.emoji === 'string' ? metadata.emoji : '',
        delta: metadata.delta,
        reactId
      });
      continue;
    }
    const chunk = parseAttachmentChunk(rawAttachment);
    if (chunk) {
      let group = chunkGroups.get(chunk.id);
      if (!group) {
        group = {
          id: chunk.id,
          total: chunk.total,
          chunks: new Array(chunk.total),
          text: '',
          email: '',
          metadata: null,
          ts: ts || Date.now()
        };
        chunkGroups.set(chunk.id, group);
      }
      if (group.total === chunk.total) group.chunks[chunk.index] = chunk.data;
      if (text) group.text = text;
      if (email) group.email = email;
      if (metadata) group.metadata = metadata;
      if (ts && (!group.ts || ts < group.ts)) group.ts = ts;
      continue;
    }

    if (!text) continue;

    const fallbackId = `sheet-${ts}-${hashStr(text)}`;
    const id = typeof metadata?.id === 'string' && metadata.id ? metadata.id : fallbackId;
    const position = positionFor(id, metadata);
    rememberReactionState(id, metadata, recentById, seenReactIds);
    remote.push({
      id,
      ts: ts || Date.now(),
      text,
      attachments: [],
      email,
      ...position,
      pending: false,
      reactions: reactionsFromMetadata(metadata)
    });
  }

  for (const group of chunkGroups.values()) {
    if (group.chunks.filter((chunk) => typeof chunk === 'string').length !== group.total) continue;
    if (!group.text) continue;
    const fallbackId = `sheet-chunk-${group.id}`;
    const id =
      typeof group.metadata?.id === 'string' && group.metadata.id ? group.metadata.id : fallbackId;
    const position = positionFor(id, group.metadata);
    rememberReactionState(id, group.metadata, recentById, seenReactIds);
    remote.push({
      id,
      ts: group.ts || Date.now(),
      text: group.text,
      attachments: [],
      email: group.email,
      ...position,
      pending: false,
      reactions: reactionsFromMetadata(group.metadata)
    });
  }

  for (const post of remote) {
    const moved = movedPositions.get(post.id);
    if (moved) {
      post.x = moved.x;
      post.y = moved.y;
    }
  }

  applyUnfoldedReactions(remote, reactEvents, recentById);

  const posts = remote.filter((post) => !removedIds.has(post.id));
  posts.sort((a, b) => b.ts - a.ts);
  return { posts, removedIds, seenReactIds };
}

/**
 * @param {string} id
 * @param {Record<string, unknown>|null} metadata
 * @param {Map<string, Set<string>>} recentById
 * @param {Set<string>} seenReactIds
 */
function rememberReactionState(id, metadata, recentById, seenReactIds) {
  const recent = new Set(recentReactIdsFromMetadata(metadata));
  for (const reactId of recent) seenReactIds.add(reactId);
  recentById.set(id, recent);
}

/**
 * Add react rows compaction has not folded yet. A reactId already stored on
 * the post, or repeated in this table, does not change the count.
 * @param {BoardPost[]} remote
 * @param {Array<{ targetId: string, emoji: string, delta: unknown, reactId: string }>} events
 * @param {Map<string, Set<string>>} recentById
 */
function applyUnfoldedReactions(remote, events, recentById) {
  /** @type {Map<string, BoardPost>} */
  const byId = new Map(remote.map((post) => [post.id, post]));
  for (const event of events) {
    const post = byId.get(event.targetId);
    if (!post) continue;
    const seen = recentById.get(post.id) || new Set();
    if (!isReactId(event.reactId) || seen.has(event.reactId)) continue;
    if (!isReactionEmoji(event.emoji)) continue;
    if (event.delta !== 1 && event.delta !== -1) continue;
    const emoji = event.emoji.trim();
    const count = post.reactions[emoji] || 0;
    if (
      event.delta > 0 &&
      count <= 0 &&
      Object.keys(post.reactions).length >= MAX_DISTINCT_REACTIONS
    ) {
      if (event.reactId) seen.add(event.reactId);
      recentById.set(post.id, seen);
      continue;
    }
    const next = count + event.delta;
    if (next <= 0) delete post.reactions[emoji];
    else post.reactions[emoji] = next;
    if (event.reactId) seen.add(event.reactId);
    recentById.set(post.id, seen);
  }
}

/**
 * @param {Array<{ id: string, text: string, attachments: unknown[], ts: number }>} remote
 * @param {{ id: string, text: string, attachments: unknown[], ts: number }} local
 */
export function remoteSomeMatch(remote, local) {
  return remote.some(
    (r) =>
      r.id === local.id ||
      (r.text === local.text &&
        r.attachments.join('\n') === local.attachments.join('\n') &&
        Math.abs(r.ts - local.ts) < 10 * 60 * 1000)
  );
}

/**
 * Keep local drafts + unmatched pending pins, then append visible remote posts.
 * @template {{ id: string, text: string, attachments: unknown[], ts: number, draft?: boolean, pending?: boolean }} T
 * @param {T[]} localPosts
 * @param {T[]} visibleRemote
 * @returns {T[]}
 */
export function mergeLocalWithRemote(localPosts, visibleRemote) {
  const drafts = localPosts.filter((p) => p.draft);
  const pending = localPosts.filter(
    (p) => p.pending && !p.draft && !remoteSomeMatch(visibleRemote, p)
  );
  return [...drafts, ...pending, ...visibleRemote];
}

/**
 * Newest visible post from the public Sheet (skips honeypot / remove / move).
 * Chunked uploads contribute text from the first chunk row without reassembling media.
 * @returns {Promise<FeedPost|null>}
 */
export async function fetchLatestPost() {
  if (!isConfigured()) return null;
  const { cols, rows } = await fetchTab(CONFIG.responsesTab);
  const { tIdx, textIdx, attachIdx, emailIdx, metadataIdx, honeyIdx } = columnsFor(cols, rows);

  /** @type {FeedPost[]} */
  const remote = [];
  /** @type {Map<string, { id: string, total: number, text: string, email: string, metadata: Record<string, unknown>|null, ts: number, seen: number }>} */
  const chunkGroups = new Map();
  const removedIds = new Set();

  for (const row of rows) {
    const honey = honeyIdx < row.length ? row[honeyIdx] : '';
    if (honey != null && String(honey).trim() !== '') continue;

    const text = textIdx < row.length && row[textIdx] != null ? String(row[textIdx]) : '';
    const rawAttachment = attachIdx < row.length ? row[attachIdx] : '';
    const email = emailIdx < row.length && row[emailIdx] != null ? String(row[emailIdx]) : '';
    const ts = parseTs(tIdx < row.length ? row[tIdx] : null);
    const metadata = parseMetadata(
      metadataIdx >= 0 && metadataIdx < row.length ? row[metadataIdx] : ''
    );
    if (metadata?.action === 'remove' && typeof metadata.targetId === 'string') {
      removedIds.add(metadata.targetId);
      continue;
    }
    if (metadata?.action === 'move' || metadata?.action === 'react') continue;

    const chunk = parseAttachmentChunk(rawAttachment);
    if (chunk) {
      let group = chunkGroups.get(chunk.id);
      if (!group) {
        group = {
          id: chunk.id,
          total: chunk.total,
          text: '',
          email: '',
          metadata: null,
          ts: ts || Date.now(),
          seen: 0
        };
        chunkGroups.set(chunk.id, group);
      }
      group.seen += 1;
      if (text) group.text = text;
      if (email) group.email = email;
      if (metadata) group.metadata = metadata;
      if (ts && (!group.ts || ts < group.ts)) group.ts = ts;
      continue;
    }

    if (!text) continue;

    const fallbackId = `sheet-${ts}-${hashStr(text)}`;
    const id = typeof metadata?.id === 'string' && metadata.id ? metadata.id : fallbackId;
    remote.push({
      id,
      ts: ts || Date.now(),
      text,
      email,
      hasAttachment: false
    });
  }

  for (const group of chunkGroups.values()) {
    if (!group.text) continue;
    const fallbackId = `sheet-chunk-${group.id}`;
    const id =
      typeof group.metadata?.id === 'string' && group.metadata.id
        ? String(group.metadata.id)
        : fallbackId;
    remote.push({
      id,
      ts: group.ts || Date.now(),
      text: group.text,
      email: group.email,
      hasAttachment: false
    });
  }

  const visible = remote.filter((post) => !removedIds.has(post.id));
  visible.sort((a, b) => b.ts - a.ts);
  return visible[0] || null;
}
