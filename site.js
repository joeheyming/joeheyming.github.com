// Shared page chrome: the nav drawer, feedback button, related-projects
// share panel, and achievements. Every page loads this one tag, placed after
// /analytics.js; `npm run sync:site-boot` writes it.
//
//   <script src="/site.js" data-nav-size="compact" data-share-fab="off"
//           data-skip="achievements"></script>
//
// data-nav-size and data-share-fab are passed through to nav.js and share.js,
// which read them from their own tag. data-skip names scripts this page does
// without. The scripts are inserted with async=false: they download at once
// without blocking the parser and run in the order below.
(function () {
  'use strict';

  // Fallback definitions when /analytics.js is blocked by content blockers so
  // interactive apps never throw on window.afterNextPaint / window.debounceTask.
  if (typeof window.afterNextPaint !== 'function') {
    window.afterNextPaint = function afterNextPaint() {
      return new Promise(function (resolve) {
        var done = false;
        function finish() {
          if (done) return;
          done = true;
          setTimeout(resolve, 0);
        }
        (window.requestAnimationFrame || setTimeout)(finish);
        setTimeout(finish, 250);
      });
    };
  }
  if (typeof window.debounceTask !== 'function') {
    window.debounceTask = function debounceTask(fn, ms) {
      var timer = 0;
      var pending = null;
      function run() {
        timer = 0;
        var args = pending || [];
        pending = null;
        fn.apply(null, args);
      }
      return {
        schedule: function () {
          pending = Array.prototype.slice.call(arguments);
          if (timer) clearTimeout(timer);
          timer = setTimeout(run, ms);
        },
        flush: function () {
          if (!timer) return;
          clearTimeout(timer);
          run();
        },
        cancel: function () {
          if (timer) clearTimeout(timer);
          timer = 0;
          pending = null;
        }
      };
    };
  }
  // Polyfill ParentNode.prototype.replaceChildren for older browsers/webviews.
  var replaceChildrenPolyfill = function replaceChildren() {
    while (this.firstChild) this.removeChild(this.firstChild);
    for (var i = 0; i < arguments.length; i++) {
      var node = arguments[i];
      this.appendChild(typeof node === 'string' ? document.createTextNode(node) : node);
    }
  };
  if (typeof Element !== 'undefined' && !Element.prototype.replaceChildren) {
    Element.prototype.replaceChildren = replaceChildrenPolyfill;
  }
  if (typeof DocumentFragment !== 'undefined' && !DocumentFragment.prototype.replaceChildren) {
    DocumentFragment.prototype.replaceChildren = replaceChildrenPolyfill;
  }

  var self = document.currentScript;
  if (!self) return;

  var SCRIPTS = [
    { name: 'nav', src: '/nav.js', pass: ['data-nav-size'] },
    { name: 'feedback', src: '/feedback.js', pass: [] },
    { name: 'share', src: '/share.js', pass: ['data-share-fab'] },
    { name: 'achievements', src: '/achievements.js', pass: [] },
    { name: 'update', src: '/update-check.js', pass: [] }
  ];
  // The registry client has to run before any chrome that reads it. Feedback
  // does not, so a feedback-only page does not download the registry.
  var REGISTRY_CONSUMERS = ['nav', 'share', 'achievements'];

  var skip = (self.getAttribute('data-skip') || '').split(/\s+/);
  var needsRegistry = SCRIPTS.some(function (entry) {
    return REGISTRY_CONSUMERS.indexOf(entry.name) !== -1 && skip.indexOf(entry.name) === -1;
  });
  var queue = needsRegistry
    ? [
        { name: 'registry-path', src: '/shared/registry-path.js', pass: [] },
        { name: 'registry', src: '/shared/app-registry.js', pass: [] }
      ].concat(SCRIPTS)
    : SCRIPTS;
  // Pages whose own code reads the profile at parse time load it with a
  // plain tag first; everyone else gets it here, ahead of nav.js.
  if (!window.deviceProfile) {
    queue = [{ name: 'device-profile', src: '/shared/device-profile.js', pass: [] }].concat(queue);
  }
  var anchor = self;
  queue.forEach(function (entry) {
    if (skip.indexOf(entry.name) !== -1) return;
    var s = document.createElement('script');
    s.src = entry.src;
    s.async = false;
    entry.pass.forEach(function (attr) {
      var value = self.getAttribute(attr);
      if (value !== null) s.setAttribute(attr, value);
    });
    anchor.after(s);
    anchor = s;
  });
})();
