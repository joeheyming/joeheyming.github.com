// Developer aid loaded only when ?inp-debug is in the page URL. Logs every
// INP update to the console with the pinned web-vitals attribution build.
// Nothing here reaches GA.
import { loadScript } from '/shared/lazy.js';

const WEB_VITALS_ATTRIBUTION_URL =
  'https://cdn.jsdelivr.net/npm/web-vitals@6.2.3/dist/web-vitals.attribution.iife.js';

loadScript(WEB_VITALS_ATTRIBUTION_URL)
  .then(() => {
    window.webVitals.onINP(
      (metric) => {
        const attribution = metric.attribution || {};
        console.log('[inp-debug]', Math.round(metric.value), metric.rating, {
          target: attribution.interactionTarget,
          type: attribution.interactionType,
          inputDelay: Math.round(attribution.inputDelay || 0),
          processingDuration: Math.round(attribution.processingDuration || 0),
          presentationDelay: Math.round(attribution.presentationDelay || 0),
          loadState: attribution.loadState,
          longAnimationFrames: (attribution.longAnimationFrameEntries || []).length
        });
      },
      { reportAllChanges: true }
    );
  })
  .catch((error) => {
    console.warn('[inp-debug] web-vitals did not load. Reload to try again.', error);
  });
