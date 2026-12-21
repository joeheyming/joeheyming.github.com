// Tells a tab that stayed open through a deploy to reload. GitHub Pages sends
// an ETag that changes whenever the page file changes, so a HEAD request to
// this page's URL with the cache bypassed is enough. No build step, no
// version file. It watches the page HTML only, so an edit that touches just a
// script may not trigger the banner.
(function () {
  'use strict';

  // Inside the Heyming OS window the top page owns the chrome.
  if (window.top !== window) return;

  var CHECK_MS = 10 * 60 * 1000;
  var baseline = null;
  var lastCheck = 0;
  var shown = false;

  function fetchTag() {
    return fetch(window.location.pathname, { method: 'HEAD', cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) return null;
        return res.headers.get('etag') || res.headers.get('last-modified');
      })
      .catch(function () {
        return null;
      });
  }

  function showBanner() {
    shown = true;
    var bar = document.createElement('div');
    bar.setAttribute('role', 'status');
    bar.style.cssText =
      'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483000;' +
      'display:flex;gap:12px;align-items:center;padding:10px 14px;border-radius:8px;' +
      'background:#111;color:#fff;font:14px/1.3 system-ui,sans-serif;' +
      'box-shadow:0 4px 16px rgba(0,0,0,.3)';
    var text = document.createElement('span');
    text.textContent = 'This page was updated.';
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Reload';
    button.style.cssText =
      'font:inherit;padding:4px 10px;border-radius:6px;border:0;cursor:pointer;' +
      'background:#fff;color:#111';
    button.addEventListener('click', function () {
      window.location.reload();
    });
    bar.appendChild(text);
    bar.appendChild(button);
    (document.body || document.documentElement).appendChild(bar);
  }

  function check() {
    if (shown || document.hidden) return;
    lastCheck = Date.now();
    fetchTag().then(function (tag) {
      if (!tag || shown) return;
      if (baseline === null) {
        baseline = tag;
      } else if (tag !== baseline) {
        showBanner();
      }
    });
  }

  fetchTag().then(function (tag) {
    baseline = tag;
  });
  window.setInterval(check, CHECK_MS);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && Date.now() - lastCheck >= CHECK_MS) check();
  });
})();
