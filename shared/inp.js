// Slowest-interaction attribution for INP. analytics.js loads this with a
// dynamic import after page start, so it stays out of the synchronous <head>.
//
// Event Timing is buffered, so an observer created a little late still sees
// interactions that happened before it. Only the click-target capture misses
// events from before this module loads; those fall back to the Event Timing
// entry's own target, which is null if a handler already removed the node.
//
// Nothing here reads input values or text. Labels contain the event type and
// a short structural selector such as "click button#submit".

export const INP_VALUE_CAP_MS = 10000;
const INP_RECENT_TARGET_LIMIT = 32;

/**
 * @param {number} ms
 * @returns {number} rounded and capped so one bad sample cannot own the sum
 */
function capMs(ms) {
  return Math.min(Math.round(ms), INP_VALUE_CAP_MS);
}

/**
 * Splits an interaction using the same Event Timing timestamps INP is built
 * from. Returns null when a timestamp is missing (older browsers, fixtures).
 * @param {PerformanceEventTiming} entry
 */
export function breakdownFor(entry) {
  const { startTime, processingStart, processingEnd, duration } = entry;
  if (![startTime, processingStart, processingEnd, duration].every(Number.isFinite)) {
    return null;
  }
  return {
    inputDelay: Math.max(0, processingStart - startTime),
    processingTime: Math.max(0, processingEnd - processingStart),
    presentationDelay: Math.max(0, startTime + duration - processingEnd)
  };
}

/**
 * Start recording the slowest interaction on this page. It is reported on
 * visibility hidden and on pagehide, and only when it beats the last report.
 *
 * @param {object} options
 * @param {Window} [options.win] window to observe (defaults to the global one)
 * @param {(report: { label: string, value: number, breakdown: { inputDelay: number, processingTime: number, presentationDelay: number } | null }) => void} options.onReport
 * @returns {boolean} false when Event Timing is unavailable
 */
export function startInpTracking({ win = globalThis.window, onReport }) {
  const doc = win.document;
  if (typeof win.PerformanceObserver === 'undefined') return false;

  let worstInteraction = null;
  let lastReportedDuration = 0;
  let observer = null;
  // Event Timing's target is null once a handler removes the node, and a
  // shadow host hides the control inside the root. The capture listener
  // records the selector while the node is still connected.
  const recentTargets = [];

  function describeTarget(target) {
    if (!(target instanceof win.Element)) return 'unknown';
    let label = target.tagName.toLowerCase();
    if (target.id) {
      label += `#${target.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}`;
    } else if (target.classList.length) {
      const classes = Array.from(target.classList)
        .slice(0, 2)
        .map((name) => name.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24))
        .filter(Boolean);
      if (classes.length) label += `.${classes.join('.')}`;
    }
    return label.slice(0, 70);
  }

  function rememberEventTarget(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    let inner = null;
    for (const node of path) {
      if (node instanceof win.Element) {
        inner = node;
        break;
      }
    }
    if (!inner && event.target instanceof win.Element) inner = event.target;
    const host = event.target instanceof win.Element ? event.target : null;
    const label =
      inner && host && inner !== host
        ? `${describeTarget(host)} ${describeTarget(inner)}`
        : describeTarget(inner || host);
    recentTargets.push({ name: event.type, timeStamp: event.timeStamp, label });
    if (recentTargets.length > INP_RECENT_TARGET_LIMIT) recentTargets.shift();
  }

  function labelForEntry(entry) {
    const startTime = entry.startTime;
    if (typeof startTime === 'number') {
      for (let i = recentTargets.length - 1; i >= 0; i--) {
        const recent = recentTargets[i];
        if (recent.name !== entry.name) continue;
        if (Math.abs(recent.timeStamp - startTime) < 1) return recent.label;
      }
    }
    return describeTarget(entry.target);
  }

  function considerEntries(entries) {
    for (const entry of entries) {
      if (!entry.interactionId) continue;
      if (!worstInteraction || entry.duration > worstInteraction.duration) {
        worstInteraction = {
          duration: entry.duration,
          name: entry.name,
          targetLabel: labelForEntry(entry),
          breakdown: breakdownFor(entry)
        };
      }
    }
  }

  function reportWorstInteraction() {
    if (observer) considerEntries(observer.takeRecords());
    if (!worstInteraction || worstInteraction.duration <= lastReportedDuration) return;
    lastReportedDuration = worstInteraction.duration;
    const breakdown = worstInteraction.breakdown;
    onReport({
      label: `${worstInteraction.name} ${worstInteraction.targetLabel}`.slice(0, 100),
      value: capMs(worstInteraction.duration),
      breakdown: breakdown
        ? {
            inputDelay: capMs(breakdown.inputDelay),
            processingTime: capMs(breakdown.processingTime),
            presentationDelay: capMs(breakdown.presentationDelay)
          }
        : null
    });
  }

  try {
    observer = new win.PerformanceObserver((list) => {
      considerEntries(list.getEntries());
    });
    observer.observe({ type: 'event', buffered: true, durationThreshold: 40 });
  } catch (_) {
    // Event Timing is not available in this browser.
    return false;
  }

  ['pointerdown', 'pointerup', 'click', 'keydown', 'keyup'].forEach((type) => {
    doc.addEventListener(type, rememberEventTarget, true);
  });

  doc.addEventListener('visibilitychange', function () {
    if (doc.hidden) reportWorstInteraction();
  });
  win.addEventListener('pagehide', reportWorstInteraction);
  return true;
}
