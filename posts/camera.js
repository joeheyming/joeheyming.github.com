/**
 * Board camera — pan, zoom, and pinch.
 * Factory takes injected deps so index stays the orchestrator.
 */

/** Below this zoom a note is too small to read, so it collapses to a headline. */
export const FAR_ZOOM = 0.7;

/**
 * @typedef {{ id?: string, ts?: number, x: number, y: number }} FramedPost
 * @typedef {{ left: number, top: number, right: number, bottom: number }} ScreenRect
 */

/**
 * True when `rect` covers enough of `viewport` to count as on screen.
 * A thin sliver does not.
 * @param {ScreenRect} viewport
 * @param {ScreenRect} rect
 * @param {number} [minOverlap]
 */
export function viewportShowsRect(viewport, rect, minOverlap = 80) {
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  if (width < 1 || height < 1) return false;
  const overlapX = Math.min(viewport.right, rect.right) - Math.max(viewport.left, rect.left);
  const overlapY = Math.min(viewport.bottom, rect.bottom) - Math.max(viewport.top, rect.top);
  if (overlapX <= 0 || overlapY <= 0) return false;
  return (
    overlapX >= Math.min(minOverlap, width * 0.5) && overlapY >= Math.min(minOverlap, height * 0.5)
  );
}

/**
 * Newest posts that still sit together. Farther notes are skipped so the
 * opening view stays on the recent cluster instead of the whole cork.
 * @param {FramedPost[]} posts
 * @param {{ span?: number, limit?: number }} [opts]
 * @returns {FramedPost[]}
 */
export function recentPostsInFrame(posts, opts = {}) {
  const span = opts.span ?? 0.28;
  const limit = opts.limit ?? 8;
  const sorted = posts
    .filter((post) => Number.isFinite(Number(post.x)) && Number.isFinite(Number(post.y)))
    .map((post) => ({
      ...post,
      x: Number(post.x),
      y: Number(post.y),
      ts: Number(post.ts) || 0
    }))
    .sort((a, b) => b.ts - a.ts || String(a.id).localeCompare(String(b.id)));
  if (!sorted.length || limit < 1) return [];

  const chosen = [sorted[0]];
  let minX = sorted[0].x;
  let maxX = sorted[0].x;
  let minY = sorted[0].y;
  let maxY = sorted[0].y;
  for (const post of sorted.slice(1)) {
    if (chosen.length >= limit) break;
    const nextMinX = Math.min(minX, post.x);
    const nextMaxX = Math.max(maxX, post.x);
    const nextMinY = Math.min(minY, post.y);
    const nextMaxY = Math.max(maxY, post.y);
    if (nextMaxX - nextMinX > span || nextMaxY - nextMinY > span) continue;
    chosen.push(post);
    minX = nextMinX;
    maxX = nextMaxX;
    minY = nextMinY;
    maxY = nextMaxY;
  }
  return chosen;
}

/**
 * Camera that fits a world-space rectangle in the board viewport.
 * Does not zoom in past `maxZoom` (default 1).
 * @param {ScreenRect} worldRect
 * @param {{ width: number, height: number }} viewport
 * @param {{ minZoom?: number, maxZoom?: number, padding?: number }} [opts]
 * @returns {{ x: number, y: number, zoom: number }}
 */
export function cameraFramingRect(worldRect, viewport, opts = {}) {
  const minZoom = opts.minZoom ?? FAR_ZOOM;
  const maxZoom = opts.maxZoom ?? 1;
  const padding = opts.padding ?? 48;
  const contentW = Math.max(1, worldRect.right - worldRect.left);
  const contentH = Math.max(1, worldRect.bottom - worldRect.top);
  const availW = Math.max(1, viewport.width - padding * 2);
  const availH = Math.max(1, viewport.height - padding * 2);
  const fit = Math.min(availW / contentW, availH / contentH);
  const zoom = Math.min(maxZoom, Math.max(minZoom, fit));
  const cx = (worldRect.left + worldRect.right) / 2;
  const cy = (worldRect.top + worldRect.bottom) / 2;
  return {
    x: viewport.width / 2 - cx * zoom,
    y: viewport.height / 2 - cy * zoom,
    zoom
  };
}

/**
 * @typedef {{
 *   getBoard: () => HTMLElement|null,
 *   camera: { x: number, y: number, zoom: number },
 *   getBoardSurface: () => HTMLElement|null,
 *   getArchiveOpen: () => boolean,
 *   sizeBoardSurface: () => void,
 *   clampCoordinate: (value: unknown, fallback: number) => number,
 *   CONFIG: { minZoom?: number, maxZoom?: number },
 *   setStatus: (msg: string, isError?: boolean) => void
 * }} BoardCameraDeps
 */

/**
 * @param {BoardCameraDeps} deps
 */
export function createBoardCamera(deps) {
  let cameraReady = false;
  let userAdjustedView = false;

  /**
   * @type {{
   *   pointerId: number,
   *   startX: number,
   *   startY: number,
   *   originPanX: number,
   *   originPanY: number
   * }|null}
   */
  let boardGesture = null;
  /** @type {Map<number, { x: number, y: number }>} */
  const activePointers = new Map();
  /**
   * @type {{
   *   distance: number,
   *   zoom: number,
   *   worldX: number,
   *   worldY: number
   * }|null}
   */
  let pinchState = null;

  function isCameraReady() {
    return cameraReady;
  }

  function hasUserAdjustedView() {
    return userAdjustedView;
  }

  /**
   * Pan and zoom so these notes sit together. Stays at or below zoom 1.
   * @param {HTMLElement[]} elements
   * @param {{ minZoom?: number, padding?: number }} [opts]
   * @returns {boolean}
   */
  function frameElements(elements, opts = {}) {
    const board = deps.getBoard();
    if (!board || elements.length === 0) return false;
    const boardRect = board.getBoundingClientRect();
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const el of elements) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    }
    if (!Number.isFinite(left)) return false;

    const z = deps.camera.zoom || 1;
    const framed = cameraFramingRect(
      {
        left: (left - boardRect.left - deps.camera.x) / z,
        top: (top - boardRect.top - deps.camera.y) / z,
        right: (right - boardRect.left - deps.camera.x) / z,
        bottom: (bottom - boardRect.top - deps.camera.y) / z
      },
      { width: board.clientWidth, height: board.clientHeight },
      {
        minZoom: opts.minZoom ?? FAR_ZOOM,
        maxZoom: Math.min(1, deps.CONFIG.maxZoom || 1),
        padding: opts.padding ?? 48
      }
    );
    deps.camera.zoom = clampZoom(framed.zoom);
    deps.camera.x = framed.x;
    deps.camera.y = framed.y;
    applyCamera();
    return true;
  }

  function clampZoom(value) {
    const min = deps.CONFIG.minZoom || 0.4;
    const max = deps.CONFIG.maxZoom || 2.75;
    return Math.min(max, Math.max(min, value));
  }

  function applyCamera() {
    const surface = deps.getBoardSurface();
    if (!surface) return;
    const { camera } = deps;
    surface.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`;
    const board = deps.getBoard();
    if (!board) return;
    board.style.setProperty('--cam-x', `${camera.x}px`);
    board.style.setProperty('--cam-y', `${camera.y}px`);
    board.style.setProperty('--cam-z', String(camera.zoom));
    board.classList.toggle('is-far', camera.zoom < FAR_ZOOM);
  }

  function boardPointFromClient(clientX, clientY) {
    const surface = deps.getBoardSurface();
    if (!surface) return null;
    const rect = surface.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    return {
      x: deps.clampCoordinate((clientX - rect.left) / rect.width, 0.5),
      y: deps.clampCoordinate((clientY - rect.top) / rect.height, 0.5)
    };
  }

  /** Center of the current viewport, in board coordinates. */
  function pointInView() {
    const board = deps.getBoard();
    if (!board) return null;
    const rect = board.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    return boardPointFromClient(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  function centerCameraOnWorld(wx, wy, { zoom = deps.camera.zoom } = {}) {
    const board = deps.getBoard();
    if (!board) return;
    deps.camera.zoom = clampZoom(zoom);
    deps.camera.x = board.clientWidth / 2 - wx * deps.camera.zoom;
    deps.camera.y = board.clientHeight / 2 - wy * deps.camera.zoom;
    applyCamera();
  }

  function panCameraToNormalized(x, y) {
    const surface = deps.getBoardSurface();
    if (!surface) return;
    centerCameraOnWorld(x * surface.offsetWidth, y * surface.offsetHeight);
  }

  /** Put the note's visible box in the middle of the screen. */
  function centerElement(el) {
    const board = deps.getBoard();
    if (!board || !(el instanceof HTMLElement)) return;
    const boardRect = board.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    deps.camera.x += boardRect.left + boardRect.width / 2 - (rect.left + rect.width / 2);
    deps.camera.y += boardRect.top + boardRect.height / 2 - (rect.top + rect.height / 2);
    applyCamera();
  }

  function resetCamera({ announce = false } = {}) {
    deps.sizeBoardSurface();
    const board = deps.getBoard();
    const surface = deps.getBoardSurface();
    if (!board || !surface) return;
    deps.camera.zoom = 1;
    deps.camera.x = (board.clientWidth - surface.offsetWidth) / 2;
    deps.camera.y = (board.clientHeight - surface.offsetHeight) / 2;
    applyCamera();
    cameraReady = true;
    if (announce) deps.setStatus('View reset');
  }

  function zoomAtClient(clientX, clientY, nextZoom) {
    const board = deps.getBoard();
    if (!board) return;
    const zoom = clampZoom(nextZoom);
    const boardRect = board.getBoundingClientRect();
    const vx = clientX - boardRect.left;
    const vy = clientY - boardRect.top;
    const wx = (vx - deps.camera.x) / deps.camera.zoom;
    const wy = (vy - deps.camera.y) / deps.camera.zoom;
    deps.camera.zoom = zoom;
    deps.camera.x = vx - wx * deps.camera.zoom;
    deps.camera.y = vy - wy * deps.camera.zoom;
    applyCamera();
  }

  function capturePinchLive() {
    if (activePointers.size < 2) return null;
    const points = [...activePointers.values()];
    const [a, b] = points;
    return {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2
    };
  }

  function capturePinchState() {
    const board = deps.getBoard();
    if (!board || activePointers.size < 2) return null;
    const live = capturePinchLive();
    if (!live) return null;
    const boardRect = board.getBoundingClientRect();
    return {
      distance: live.distance,
      zoom: deps.camera.zoom,
      worldX: (live.midX - boardRect.left - deps.camera.x) / deps.camera.zoom,
      worldY: (live.midY - boardRect.top - deps.camera.y) / deps.camera.zoom
    };
  }

  function setupBoardCamera() {
    const board = deps.getBoard();
    if (!board) return;

    board.addEventListener(
      'wheel',
      (event) => {
        if (deps.getArchiveOpen()) return;
        userAdjustedView = true;
        event.preventDefault();
        const factor = Math.exp(-event.deltaY * 0.0011);
        zoomAtClient(event.clientX, event.clientY, deps.camera.zoom * factor);
      },
      { passive: false }
    );

    board.addEventListener('pointerdown', (event) => {
      if (!(event.target instanceof Element)) return;
      const controls = 'button, a, input, textarea, audio, video, dialog';
      if (event.target.closest(`.post, ${controls}`)) return;
      if (event.button !== 0 && event.button !== 1) return;

      event.preventDefault();
      activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (activePointers.size >= 2) {
        boardGesture = null;
        pinchState = capturePinchState();
        board.classList.add('is-panning');
        return;
      }

      boardGesture = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originPanX: deps.camera.x,
        originPanY: deps.camera.y
      };
      pinchState = null;
      board.classList.add('is-panning');
      try {
        board.setPointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    });

    board.addEventListener('pointermove', (event) => {
      if (activePointers.has(event.pointerId)) {
        activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      }

      if (activePointers.size >= 2) {
        if (!pinchState) pinchState = capturePinchState();
        const next = capturePinchLive();
        if (!pinchState || !next || !deps.getBoard()) return;
        event.preventDefault();
        const ratio = next.distance / Math.max(1, pinchState.distance);
        const zoom = clampZoom(pinchState.zoom * ratio);
        const boardRect = board.getBoundingClientRect();
        userAdjustedView = true;
        deps.camera.zoom = zoom;
        deps.camera.x = next.midX - boardRect.left - pinchState.worldX * zoom;
        deps.camera.y = next.midY - boardRect.top - pinchState.worldY * zoom;
        applyCamera();
        return;
      }

      if (!boardGesture || event.pointerId !== boardGesture.pointerId) return;
      event.preventDefault();
      const dx = event.clientX - boardGesture.startX;
      const dy = event.clientY - boardGesture.startY;
      if (Math.hypot(dx, dy) >= 8) userAdjustedView = true;
      deps.camera.x = boardGesture.originPanX + dx;
      deps.camera.y = boardGesture.originPanY + dy;
      applyCamera();
    });

    const endPointer = (event) => {
      activePointers.delete(event.pointerId);

      if (activePointers.size >= 2) {
        pinchState = capturePinchState();
        return;
      }

      if (activePointers.size === 1) {
        // Drop from pinch to one-finger pan from the remaining contact.
        pinchState = null;
        const [pointerId, point] = [...activePointers.entries()][0];
        boardGesture = {
          pointerId,
          startX: point.x,
          startY: point.y,
          originPanX: deps.camera.x,
          originPanY: deps.camera.y
        };
        return;
      }

      pinchState = null;
      if (boardGesture && event.pointerId === boardGesture.pointerId) {
        boardGesture = null;
        if (board.hasPointerCapture(event.pointerId)) {
          board.releasePointerCapture(event.pointerId);
        }
      }
      if (activePointers.size === 0) {
        boardGesture = null;
        board.classList.remove('is-panning');
      }
    };

    board.addEventListener('pointerup', endPointer);
    board.addEventListener('pointercancel', endPointer);
    board.addEventListener('lostpointercapture', () => {
      if (activePointers.size === 0) {
        boardGesture = null;
        pinchState = null;
        board.classList.remove('is-panning');
      }
    });

    deps.sizeBoardSurface();
    resetCamera();
  }

  return {
    setupBoardCamera,
    applyCamera,
    resetCamera,
    panCameraToNormalized,
    centerElement,
    centerCameraOnWorld,
    frameElements,
    pointInView,
    boardPointFromClient,
    clampZoom,
    isCameraReady,
    hasUserAdjustedView
  };
}
