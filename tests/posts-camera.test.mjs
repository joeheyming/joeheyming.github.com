import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraFramingRect, recentPostsInFrame, viewportShowsRect } from '../posts/camera.js';

test('viewportShowsRect ignores a sliver and a miss', () => {
  const viewport = { left: 0, top: 0, right: 800, bottom: 600 };
  assert.equal(viewportShowsRect(viewport, { left: 100, top: 100, right: 340, bottom: 280 }), true);
  assert.equal(
    viewportShowsRect(viewport, { left: 780, top: 10, right: 1000, bottom: 200 }),
    false
  );
  assert.equal(
    viewportShowsRect(viewport, { left: 900, top: 900, right: 1100, bottom: 1100 }),
    false
  );
});

test('recentPostsInFrame keeps the newest cluster and skips far notes', () => {
  const shown = recentPostsInFrame([
    { id: 'new', ts: 30, x: 0.1, y: 0.2 },
    { id: 'far', ts: 20, x: 0.9, y: 0.85 },
    { id: 'near', ts: 10, x: 0.22, y: 0.28 },
    { id: 'bad', ts: 40, x: Number.NaN, y: 0.2 }
  ]);
  assert.deepEqual(
    shown.map((post) => post.id),
    ['new', 'near']
  );
});

test('recentPostsInFrame prefers newer notes when the cluster is full', () => {
  const posts = Array.from({ length: 6 }, (_, index) => ({
    id: `p${index}`,
    ts: index,
    x: 0.4,
    y: 0.4
  }));
  const shown = recentPostsInFrame(posts, { limit: 3 });
  assert.deepEqual(
    shown.map((post) => post.id),
    ['p5', 'p4', 'p3']
  );
});

test('cameraFramingRect centers a small cluster at zoom 1', () => {
  const camera = cameraFramingRect(
    { left: 100, top: 100, right: 300, bottom: 200 },
    { width: 1000, height: 800 },
    { padding: 50 }
  );
  assert.equal(camera.zoom, 1);
  assert.equal(camera.x, 300);
  assert.equal(camera.y, 250);
});

test('cameraFramingRect zooms out to fit, and no further than the floor', () => {
  const fitted = cameraFramingRect(
    { left: 0, top: 0, right: 1000, bottom: 400 },
    { width: 800, height: 400 },
    { padding: 0, minZoom: 0.4, maxZoom: 1 }
  );
  assert.ok(Math.abs(fitted.zoom - 0.8) < 1e-9);
  assert.equal(fitted.x, 0);
  assert.equal(fitted.y, 40);

  const floored = cameraFramingRect(
    { left: 0, top: 0, right: 2000, bottom: 400 },
    { width: 1000, height: 800 },
    { padding: 50, minZoom: 0.7, maxZoom: 1 }
  );
  assert.equal(floored.zoom, 0.7);
  assert.equal(floored.x, -200);
  assert.equal(floored.y, 260);
});
