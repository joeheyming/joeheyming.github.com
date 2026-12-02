import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ARCHIVE_ROWS,
  MAX_LIVE_POSTS,
  MAX_RESPONSE_ROWS,
  attachmentChunkCount,
  pickArchiveTargets
} from '../posts/retention.js';
import {
  capRatesByRecency,
  oldestCountToDrop,
  pruneIdleRates,
  RATE_IDLE_MS
} from '../live-chat/retention.js';
import {
  ANSWERS_KEEP_ROUNDS,
  MAX_SHEET_ROWS,
  keepRoundIdSet,
  oldestPrefixToDrop,
  shouldKeepAnswerOrTallyRow,
  shouldKeepQuarantineRow
} from '../trivia/retention.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDLE_MS, MAX_GAME_ROWS, MAX_ROWS, rowIndexesToDrop } from '../chess/retention.js';

describe('posts retention', () => {
  it('archives oldest posts once live count exceeds the cap', () => {
    const posts = [
      { id: 'a', ts: 1, rows: 1 },
      { id: 'b', ts: 2, rows: 1 },
      { id: 'c', ts: 3, rows: 1 }
    ];
    const { archivePostIds } = pickArchiveTargets({
      posts,
      maxLivePosts: 2,
      maxRows: 100
    });
    assert.deepEqual(archivePostIds, ['a']);
  });

  it('archives oldest posts to fit the row budget, keeping the newest', () => {
    const posts = [
      { id: 'old', ts: 1, rows: 20 },
      { id: 'mid', ts: 2, rows: 20 },
      { id: 'new', ts: 3, rows: 20 }
    ];
    const { archivePostIds } = pickArchiveTargets({
      posts,
      maxLivePosts: 150,
      maxRows: 25
    });
    assert.deepEqual(archivePostIds.sort(), ['mid', 'old']);
  });

  it('does not archive the last remaining post even when it exceeds the row cap', () => {
    const { archivePostIds, dropIncompleteIds } = pickArchiveTargets({
      posts: [{ id: 'huge', ts: 1, rows: 600 }],
      maxLivePosts: 150,
      maxRows: 500
    });
    assert.deepEqual(archivePostIds, []);
    assert.deepEqual(dropIncompleteIds, []);
  });

  it('drops stale incomplete chunk groups only after posts cannot shrink further', () => {
    const { archivePostIds, dropIncompleteIds } = pickArchiveTargets({
      posts: [{ id: 'keep', ts: 9, rows: 490 }],
      incomplete: [
        { id: 'fresh', ts: 10, rows: 20, ageMs: 1000 },
        { id: 'stale', ts: 1, rows: 20, ageMs: 20 * 60 * 1000 }
      ],
      maxLivePosts: 150,
      maxRows: 500,
      incompleteMinAgeMs: 15 * 60 * 1000
    });
    assert.deepEqual(archivePostIds, []);
    assert.deepEqual(dropIncompleteIds, ['stale']);
  });

  it('counts data-URL attachments as one or more form chunks', () => {
    assert.equal(attachmentChunkCount('https://example.com/x.png', 10000), 1);
    assert.equal(attachmentChunkCount('data:image/png;base64,xx', 10000), 1);
    assert.equal(attachmentChunkCount(`data:image/png;base64,${'x'.repeat(25000)}`, 10000), 3);
  });

  it('keeps default caps in the recommended range', () => {
    assert.equal(MAX_LIVE_POSTS, 150);
    assert.equal(MAX_RESPONSE_ROWS, 500);
    assert.equal(MAX_ARCHIVE_ROWS, 500);
  });
});

describe('live chat retention', () => {
  it('drops rate-limit rows idle longer than two weeks', () => {
    const now = RATE_IDLE_MS + 50;
    const kept = pruneIdleRates(
      {
        old: { lastMsgAt: 0, lastNickAt: 0, windowStart: 0 },
        fresh: { lastMsgAt: now - 1000, lastNickAt: 0, windowStart: 0 }
      },
      now
    );
    assert.deepEqual(Object.keys(kept), ['fresh']);
  });

  it('counts oldest quarantine rows to drop', () => {
    assert.equal(oldestCountToDrop(500, 500), 0);
    assert.equal(oldestCountToDrop(720, 500), 220);
  });

  it('keeps the most recently active rate rows', () => {
    const map = {
      old: { lastMsgAt: 1, lastNickAt: 0, windowStart: 0 },
      mid: { lastMsgAt: 50, lastNickAt: 0, windowStart: 0 },
      fresh: { lastMsgAt: 0, lastNickAt: 80, windowStart: 0 }
    };
    assert.deepEqual(Object.keys(capRatesByRecency(map, 2)).sort(), ['fresh', 'mid']);
  });
});

describe('trivia retention', () => {
  it('keeps the current round plus the newest history window', () => {
    const history = Array.from({ length: 80 }, (_, i) => `r-${i}`);
    const keep = keepRoundIdSet('r-now', history, ANSWERS_KEEP_ROUNDS);
    assert.equal(keep.has('r-now'), true);
    assert.equal(keep.has('r-8'), true);
    assert.equal(keep.has('r-7'), false);
    assert.equal(keep.size, ANSWERS_KEEP_ROUNDS + 1);
  });

  it('keeps quarantines with no round id so a later row cap can trim them', () => {
    const keep = new Set(['r-1']);
    assert.equal(shouldKeepAnswerOrTallyRow('r-1', keep), true);
    assert.equal(shouldKeepAnswerOrTallyRow('r-old', keep), false);
    assert.equal(shouldKeepQuarantineRow('', keep), true);
    assert.equal(shouldKeepQuarantineRow('r-old', keep), false);
  });

  it('trims oldest log rows without eating the open round', () => {
    const ids = ['old-a', 'old-b', 'open', 'open'];
    assert.equal(oldestPrefixToDrop(ids, MAX_SHEET_ROWS, 'open'), 0);
    assert.equal(oldestPrefixToDrop(ids, 3, 'open'), 1);
    assert.equal(oldestPrefixToDrop(['open', 'open', 'open'], 1, 'open'), 0);
    assert.equal(MAX_SHEET_ROWS, 500);
  });
});

describe('chess retention', () => {
  const now = Date.parse('2026-11-25T00:00:00Z');
  const fresh = now - 2 * 24 * 60 * 60 * 1000;
  const stale = now - IDLE_MS - 1000;

  it('keeps a game that still has a recent row, including its older moves', () => {
    const rows = [
      { gameId: 'LIVE1', at: stale },
      { gameId: 'LIVE1', at: fresh },
      { gameId: 'GONE1', at: stale }
    ];
    assert.deepEqual(rowIndexesToDrop(rows, now), [2]);
  });

  it('drops a blank game id and a game longer than the page can replay', () => {
    const rows = [
      { gameId: '', at: fresh },
      ...Array.from({ length: MAX_GAME_ROWS + 1 }, () => ({ gameId: 'LONG1', at: fresh }))
    ];
    assert.equal(rowIndexesToDrop(rows, now).length, rows.length);
  });

  it('drops the stalest remaining games until the sheet cap holds', () => {
    const rows = [
      { gameId: 'OLD', at: fresh - 5000 },
      { gameId: 'MID', at: fresh - 1000 },
      { gameId: 'NEW', at: fresh }
    ];
    assert.deepEqual(rowIndexesToDrop(rows, now, { maxRows: 1 }), [0, 1]);
    assert.equal(MAX_ROWS, 2000);
  });

  it('uses the same limits as the spreadsheet script', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const script = readFileSync(path.join(root, 'chess/apps-script.local.gs'), 'utf8');
    assert.match(script, /var IDLE_MS = 30 \* 24 \* 60 \* 60 \* 1000/);
    assert.match(script, /var MAX_ROWS = 2000/);
    assert.match(script, /var MAX_GAME_ROWS = 300/);
  });
});

describe('form response store', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  function fn(src, name) {
    const start = src.indexOf('function ' + name);
    assert.notEqual(start, -1, name);
    const next = src.indexOf('\nfunction ', start + 1);
    return src.slice(start, next === -1 ? undefined : next);
  }

  it('clears the Form list from the maintenance path, not only a manual reset', () => {
    const connect = readFileSync(path.join(root, 'connect/cleanup.local.gs'), 'utf8');
    const checkboxes = readFileSync(path.join(root, 'checkboxes/apps-script.local.gs'), 'utf8');
    const posts = readFileSync(path.join(root, 'posts/apps-script.local.gs'), 'utf8');

    assert.match(fn(connect, 'cleanupOldResponses'), /clearFormStore_\(\)/);
    assert.match(fn(connect, 'clearFormStore_'), /deleteAllResponses\(\)/);

    assert.match(fn(checkboxes, 'compactIfNeeded'), /clearFormStore_\(ss\)/);
    assert.match(fn(checkboxes, 'clearFormStore_'), /deleteAllResponses\(\)/);
    assert.match(fn(checkboxes, 'compactResponseLog_'), /dataRows < COMPACT_THRESHOLD_ROWS/);

    assert.match(fn(posts, 'onFormSubmitMaintenance'), /clearFormStore_\(\)/);
    assert.match(fn(posts, 'runMaintenance'), /clearFormStore_\(\)/);
    assert.match(fn(posts, 'clearFormStore_'), /deleteAllResponses\(\)/);
    assert.match(fn(posts, 'publishPublicPosts_'), /PUBLIC_SHEET_ID/);
    assert.match(fn(posts, 'publishPublicPosts_'), /this workbook is the public sheet/);
    assert.doesNotMatch(fn(posts, 'publishPublicPosts_'), /Set PUBLIC_SPREADSHEET_ID/);
  });
});
