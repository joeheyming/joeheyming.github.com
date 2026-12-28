// Keyboard access shared by every page.
//
// Arrow keys move focus between controls in any browser and at any window
// size. A button, link, or closed select does not keep the arrow. A
// role="button" that is not a real <button> follows the same rule. Space
// and Enter activate a select or autocomplete; arrows never do.
// Up and Down leave a number, a slider, or a one-line field (unless the
// field's own handler prevents them, as terminal history does). Left and Right
// leave a one-line field when the caret is already at that end. A game
// surface keeps its arrows. Play and Pause hit the play control.
(function () {
  'use strict';

  if (window.heymingRemote) return;

  var MEDIA_KEYS = {
    MediaPlay: 'play',
    MediaPlayPause: 'toggle',
    MediaPause: 'pause'
  };

  // Vendor keyCodes that do not overlap a letter. 19 is both Pause and ArrowUp.
  var MEDIA_CODES = { 179: 'toggle', 415: 'play', 10252: 'toggle' };

  function mediaAction(event) {
    if (MEDIA_KEYS[event.key]) return MEDIA_KEYS[event.key];
    if (event.key && event.key !== 'Unidentified') return '';
    return MEDIA_CODES[event.keyCode] || '';
  }

  function typing(target) {
    if (!target || !target.tagName) return false;
    var tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return !!target.isContentEditable;
  }

  function hidden(el) {
    if (!el || el.hidden || el.disabled) return true;
    if (el.closest && el.closest('[hidden]')) return true;
    var style = getComputedStyle(el);
    return style.display === 'none' || style.visibility === 'hidden';
  }

  function playLabel(el) {
    var idClass = (el.id || '') + ' ' + (el.className || '');
    if (
      /(?:^|[\s_-])(btn-play|play-btn|playbtn|btnplay|play-pause|playpause|pause-btn|btn-pause|pausebtn)(?:$|[\s_-])/i.test(
        idClass
      )
    ) {
      return true;
    }
    var label = (
      (el.getAttribute('aria-label') || '') +
      ' ' +
      (el.getAttribute('title') || '')
    ).trim();
    if (/^(?:play|pause)(?:\s*\/\s*(?:play|pause))?$/i.test(label)) return true;
    var text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length > 48) return false;
    return /^(?:[\s▶►⏸⏯⏩⏪🎵]*)(play|pause)(?:\s*\/\s*(play|pause))?\s*$/i.test(text);
  }

  function collectControls(root, out) {
    var nodes = root.querySelectorAll('button, a[href], [role="button"]');
    for (var i = 0; i < nodes.length; i += 1) out.push(nodes[i]);
    var all = root.querySelectorAll('*');
    for (var j = 0; j < all.length; j += 1) {
      if (all[j].shadowRoot) collectControls(all[j].shadowRoot, out);
    }
  }

  function findPlayControl() {
    var controls = [];
    collectControls(document, controls);
    var focused = document.activeElement;
    if (focused && controls.indexOf(focused) !== -1 && playLabel(focused) && !hidden(focused)) {
      return focused;
    }
    for (var i = 0; i < controls.length; i += 1) {
      if (playLabel(controls[i]) && !hidden(controls[i])) return controls[i];
    }
    return null;
  }

  function onKeyDown(event) {
    if (event.defaultPrevented || typing(event.target)) return;
    var action = mediaAction(event);
    if (!action) return;
    var play = findPlayControl();
    if (!play) return;
    event.preventDefault();
    play.click();
  }

  function onActivate(event) {
    if (event.defaultPrevented || event.repeat) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    // A key that starts inside a shadow input retargets to the host.
    // Space and Enter still belong to that input. On the host itself
    // they activate the widget. The controller dispatches on the host
    // while focus sits on the inner control, so follow focus inward.
    var inner = eventTargetElement(event);
    if (!inner) return;
    var tag = inner.tagName;
    if (
      tag === 'BUTTON' ||
      tag === 'A' ||
      tag === 'SUMMARY' ||
      (tag === 'INPUT' && /^(?:button|submit|checkbox|radio)$/i.test(inner.type || ''))
    ) {
      // A real key activates these on its own. The controller sends
      // Enter, which is untrusted, so the browser will not click.
      if (!event.isTrusted && event.key === 'Enter') {
        event.preventDefault();
        inner.click();
      }
      return;
    }
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
      return;
    }
    if (inner.isContentEditable) return;
    var tabindex = inner.getAttribute('tabindex');
    if (tabindex === null || tabindex.trim() === '' || Number(tabindex) < 0) return;
    event.preventDefault();
    inner.click();
  }

  /**
   * True when a page shortcut should leave this arrow alone.
   * A button, link, field, or widget qualifies. The page background does not:
   * a game or a player still receives arrows from there.
   *
   * @param {KeyboardEvent} event
   * @returns {boolean}
   */
  function arrowsMoveFocus(event) {
    if (!/^arrow/i.test(event.key || '')) return false;
    var el = eventTargetElement(event);
    if (!el || !el.tagName) return false;
    var tag = el.tagName;
    if (tag === 'BODY' || tag === 'HTML') return false;
    if (
      tag === 'BUTTON' ||
      tag === 'A' ||
      tag === 'INPUT' ||
      tag === 'SELECT' ||
      tag === 'TEXTAREA' ||
      tag === 'SUMMARY' ||
      el.isContentEditable
    ) {
      return true;
    }
    var tabindex = el.getAttribute && el.getAttribute('tabindex');
    return tabindex !== null && tabindex !== '' && Number(tabindex) >= 0;
  }

  // Focus inside <rom-browser> reports the host as the event target.
  // The button in its shadow is the control arrows and Enter should use.
  function focusedInside(el) {
    var node = el;
    var guard = 0;
    while (node && node.shadowRoot && node.shadowRoot.activeElement && guard < 8) {
      node = node.shadowRoot.activeElement;
      guard += 1;
    }
    return node;
  }

  function eventTargetElement(event) {
    var path = typeof event.composedPath === 'function' ? event.composedPath() : null;
    var el = path && path.length ? path[0] : event.target;
    if (!el || el.nodeType !== 1) return null;
    return focusedInside(el);
  }

  // closest() stops at a shadow root, so a closed menu's buttons would
  // still look focusable. Walk out through each host.
  // When a per-pass cache is provided, each ancestor's hidden/inert and
  // computed-style state is resolved at most once across all candidates.
  function hiddenOrInert(el, cache) {
    var node = el;
    var chain = cache ? [] : null;
    while (node && node.nodeType === 1) {
      if (cache && cache.has(node)) {
        var cached = cache.get(node);
        for (var c = 0; c < chain.length; c += 1) cache.set(chain[c], cached);
        return cached;
      }
      if (node.hidden || node.getAttribute('inert') !== null) {
        if (cache) {
          cache.set(node, true);
          for (var h = 0; h < chain.length; h += 1) cache.set(chain[h], true);
        }
        return true;
      }
      if (chain) chain.push(node);
      if (node.parentElement) {
        node = node.parentElement;
        continue;
      }
      var root = typeof node.getRootNode === 'function' ? node.getRootNode() : null;
      node = root && root.host ? root.host : null;
    }
    if (cache) {
      for (var v = 0; v < chain.length; v += 1) cache.set(chain[v], false);
    }
    return false;
  }

  function concealed(el, hiddenCache, styleCache) {
    if (hiddenOrInert(el, hiddenCache)) return true;
    // Modern browsers resolve display:none and visibility:hidden across all
    // ancestors (including shadow hosts) in one native check.
    if (typeof el.checkVisibility === 'function') {
      return !el.checkVisibility({ checkVisibilityCSS: true });
    }
    var node = el;
    var chain = styleCache ? [] : null;
    while (node && node.nodeType === 1) {
      if (styleCache && styleCache.has(node)) {
        var cached = styleCache.get(node);
        for (var c = 0; c < chain.length; c += 1) styleCache.set(chain[c], cached);
        return cached;
      }
      var style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') {
        if (styleCache) {
          styleCache.set(node, true);
          for (var h = 0; h < chain.length; h += 1) styleCache.set(chain[h], true);
        }
        return true;
      }
      if (chain) chain.push(node);
      if (node.parentElement) {
        node = node.parentElement;
        continue;
      }
      var root = typeof node.getRootNode === 'function' ? node.getRootNode() : null;
      node = root && root.host ? root.host : null;
    }
    if (styleCache) {
      for (var v = 0; v < chain.length; v += 1) styleCache.set(chain[v], false);
    }
    return false;
  }

  function isFocusable(el, hiddenCache, styleCache) {
    if (!el || el.disabled) return false;
    var tag = el.tagName;
    if (tag === 'INPUT' && el.type === 'hidden') return false;
    var tabindex = el.getAttribute('tabindex');
    if (tabindex !== null && Number(tabindex) < 0) return false;
    var native =
      tag === 'BUTTON' ||
      tag === 'A' ||
      tag === 'INPUT' ||
      tag === 'SELECT' ||
      tag === 'TEXTAREA' ||
      tag === 'SUMMARY';
    if (!native && (tabindex === null || tabindex === '')) return false;
    return !concealed(el, hiddenCache, styleCache);
  }

  var FOCUSABLE_SELECTOR = 'button, a[href], input, select, textarea, summary, [tabindex]';

  // Shadow hosts, so an arrow does not query every element on the page.
  // attachShadow is wrapped for hosts created after this file loads. Hosts
  // that already exist are collected once, on the first arrow.
  var shadowHosts = [];
  var shadowHostsSeeded = false;

  function trackShadowHosts() {
    var ElementRef = window.Element;
    if (
      !ElementRef ||
      !ElementRef.prototype ||
      typeof ElementRef.prototype.attachShadow !== 'function'
    ) {
      return;
    }
    var proto = ElementRef.prototype;
    if (proto.attachShadow.__heymingTracked) return;
    var orig = proto.attachShadow;
    function trackedAttachShadow(init) {
      var root = orig.call(this, init);
      if (shadowHosts.indexOf(this) < 0) shadowHosts.push(this);
      return root;
    }
    trackedAttachShadow.__heymingTracked = true;
    proto.attachShadow = trackedAttachShadow;
  }

  function ensureShadowHosts() {
    trackShadowHosts();
    if (shadowHostsSeeded) return;
    shadowHostsSeeded = true;
    var stack = [document];
    while (stack.length) {
      var root = stack.pop();
      if (!root || !root.querySelectorAll) continue;
      var all = root.querySelectorAll('*');
      for (var i = 0; i < all.length; i += 1) {
        if (!all[i].shadowRoot) continue;
        if (shadowHosts.indexOf(all[i]) < 0) shadowHosts.push(all[i]);
        stack.push(all[i].shadowRoot);
      }
    }
  }

  function hostsIn(root) {
    ensureShadowHosts();
    var out = [];
    for (var i = 0; i < shadowHosts.length; i += 1) {
      var host = shadowHosts[i];
      if (!host.shadowRoot || !host.isConnected) continue;
      if (host.getRootNode && host.getRootNode() === root) out.push(host);
    }
    return out;
  }

  function collectFocusable(root, out, hiddenCache, styleCache) {
    if (!root || !root.querySelectorAll) return;
    if (!hiddenCache && typeof Map === 'function') hiddenCache = new Map();
    if (!styleCache && typeof Map === 'function') styleCache = new Map();
    var nodes = root.querySelectorAll(FOCUSABLE_SELECTOR);
    for (var i = 0; i < nodes.length; i += 1) {
      if (isFocusable(nodes[i], hiddenCache, styleCache)) out.push(nodes[i]);
    }
    // A focusable host is one tab stop. Enter and Space activate it
    // (see onActivate); arrows do not walk into its shadow. An open
    // dialog is its own root.
    var hosts = hostsIn(root);
    for (var j = 0; j < hosts.length; j += 1) {
      if (!isFocusable(hosts[j], hiddenCache, styleCache)) {
        collectFocusable(hosts[j].shadowRoot, out, hiddenCache, styleCache);
      }
    }
  }

  // An open modal lives in a shadow root, so a page-level query misses it.
  // While one is open, arrows stay inside it instead of landing on the
  // page underneath.
  function openDialog(root) {
    if (!root || !root.querySelectorAll) return null;
    var nodes = root.querySelectorAll('[role="dialog"][aria-modal="true"]');
    for (var i = 0; i < nodes.length; i += 1) {
      if (!concealed(nodes[i])) return nodes[i];
    }
    var hosts = hostsIn(root);
    for (var j = 0; j < hosts.length; j += 1) {
      var found = openDialog(hosts[j].shadowRoot);
      if (found) return found;
    }
    return null;
  }

  // One dialog lookup per key. pullIntoDialog and moveFocus share it.
  var arrowRootByEvent = typeof WeakMap === 'function' ? new WeakMap() : null;

  function arrowRoot(event) {
    if (event && arrowRootByEvent && arrowRootByEvent.has(event)) {
      return arrowRootByEvent.get(event);
    }
    var root = openDialog(document) || document;
    if (event && arrowRootByEvent) arrowRootByEvent.set(event, root);
    return root;
  }

  function focusableList(event) {
    var out = [];
    collectFocusable(arrowRoot(event), out);
    return out;
  }

  function pullIntoDialog(event) {
    var dialog = arrowRoot(event);
    if (dialog === document) return false;
    var el = eventTargetElement(event);
    if (el && dialog.contains(el)) return false;
    var list = [];
    collectFocusable(dialog, list);
    if (!list.length) return false;
    event.preventDefault();
    event.stopPropagation();
    list[0].focus();
    return true;
  }

  // A control can be focused and still be a bad arrow target: the
  // fullscreen button is opacity 0 until hover, and a link inside a
  // sentence sits on top of the real buttons. A link that is its own
  // list row stays reachable.
  //
  // data-heyming-manual-arrows marks a subtree that moves focus
  // itself. Geometry must not land inside it.
  function manualArrows(el) {
    return !!(el && el.closest && el.closest('[data-heyming-manual-arrows]'));
  }

  function poorArrowTarget(el) {
    var style = getComputedStyle(el);
    if (style.opacity === '0' || style.pointerEvents === 'none') return true;
    return el.tagName === 'A' && style.display === 'inline' && !!el.closest('p');
  }

  // A focusable host is one tab stop, so its fields are not in the page
  // list. Add the field that actually has focus, or an arrow cannot leave it.
  function peersOf(from) {
    var root = typeof from.getRootNode === 'function' ? from.getRootNode() : null;
    if (!root || root === document || typeof root.querySelectorAll !== 'function') return [from];
    var extra = [];
    collectFocusable(root, extra);
    if (extra.indexOf(from) < 0) extra.push(from);
    return extra;
  }

  /**
   * Move focus to the nearest control in this arrow's direction.
   * With no layout boxes, fall back to tab order.
   */
  function moveFocus(from, key, event) {
    var list = focusableList(event);
    if (list.indexOf(from) < 0) list = list.concat(peersOf(from));
    var index = list.indexOf(from);
    if (index < 0) return;
    var origin = from.getBoundingClientRect();
    var vertical = key === 'ArrowUp' || key === 'ArrowDown';
    var forward = key === 'ArrowDown' || key === 'ArrowRight';
    var best = null;
    var bestScore = Infinity;
    if (origin.width >= 2 && origin.height >= 2) {
      for (var i = 0; i < list.length; i += 1) {
        var el = list[i];
        if (el === from || manualArrows(el)) continue;
        var rect = el.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) continue;
        var ahead = vertical
          ? forward
            ? rect.top >= origin.bottom - 4
            : rect.bottom <= origin.top + 4
          : forward
          ? rect.left >= origin.right - 4
          : rect.right <= origin.left + 4;
        if (!ahead) continue;
        var primary = vertical
          ? forward
            ? rect.top - origin.bottom
            : origin.top - rect.bottom
          : forward
          ? rect.left - origin.right
          : origin.left - rect.right;
        var secondary = vertical
          ? rect.left + rect.width / 2 - (origin.left + origin.width / 2)
          : rect.top + rect.height / 2 - (origin.top + origin.height / 2);
        var score = Math.max(0, primary) + Math.abs(secondary) * 0.15;
        if (score >= bestScore) continue;
        if (poorArrowTarget(el)) continue;
        bestScore = score;
        best = el;
      }
    }
    if (!best) {
      var step = forward ? 1 : -1;
      var next = index + step;
      while (
        next >= 0 &&
        next < list.length &&
        (poorArrowTarget(list[next]) || manualArrows(list[next]))
      )
        next += step;
      if (next >= 0 && next < list.length) best = list[next];
    }
    if (best) best.focus();
  }

  // A closed select changes its value on an arrow and never shows the list.
  // Move focus instead. Space and Enter still open it.
  function stepSelect(el, delta) {
    var options = el.options;
    if (!options || !options.length) return;
    var i = el.selectedIndex;
    while (i >= -1 && i < options.length) {
      i += delta;
      if (i < 0 || i >= options.length) return;
      var opt = options[i];
      if (!opt || opt.disabled || opt.value === '') continue;
      el.selectedIndex = i;
      var view = el.ownerDocument && el.ownerDocument.defaultView;
      if (view) el.dispatchEvent(new view.Event('change', { bubbles: true }));
      return;
    }
  }

  function nativePicker(el) {
    if (!el || !el.tagName) return false;
    if (el.tagName === 'SELECT') return !el.multiple && !(el.size > 1);
    if (el.tagName !== 'INPUT') return false;
    var type = (el.type || '').toLowerCase();
    return (
      type === 'date' ||
      type === 'time' ||
      type === 'datetime-local' ||
      type === 'month' ||
      type === 'week' ||
      type === 'color'
    );
  }

  function singleLineText(el) {
    if (!el || el.tagName !== 'INPUT') return false;
    var type = (el.type || 'text').toLowerCase();
    return (
      type === 'text' ||
      type === 'search' ||
      type === 'email' ||
      type === 'url' ||
      type === 'tel' ||
      type === 'password'
    );
  }

  // Up and Down always leave a one-line field. Left leaves only at the
  // start of the text, Right only at the end, so the caret can still move.
  function atTextEdge(el, key) {
    if (!el) return false;
    var line = singleLineText(el);
    var area = el.tagName === 'TEXTAREA';
    if (!line && !area) return false;
    if ((key === 'ArrowUp' || key === 'ArrowDown') && line) return true;
    var start;
    var end;
    var value;
    try {
      start = el.selectionStart;
      end = el.selectionEnd;
      value = el.value || '';
    } catch (err) {
      return false;
    }
    if (start == null || end == null || start !== end) return false;
    if (key === 'ArrowLeft') return start === 0;
    if (key === 'ArrowRight') return start === value.length;
    if (!area) return false;
    if (key === 'ArrowUp') return value.slice(0, start).indexOf('\n') < 0;
    if (key === 'ArrowDown') return value.slice(start).indexOf('\n') < 0;
    return false;
  }

  function plainArrow(event) {
    return (
      /^arrow/i.test(event.key || '') &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey
    );
  }

  function takeArrow(event, el) {
    event.preventDefault();
    event.stopPropagation();
    moveFocus(el, event.key, event);
  }

  // A <p role="button"> is a button. Arrows leave it. A game surface is a
  // plain tabindex div and keeps its arrows.
  function arrowWidget(el) {
    var tag = el.tagName;
    if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') return true;
    var role = el.getAttribute('role');
    return role === 'button' || role === 'link';
  }

  /**
   * Focus el when nothing else is focused, or when force is set.
   * The nav toggle does not count: it takes focus on load and would
   * otherwise hide the first card.
   * @param {Element|null} el
   * @param {boolean} [force]
   * @param {boolean} [visible]
   * @returns {boolean}
   */
  function focusIfIdle(el, force, visible) {
    if (!el || typeof el.focus !== 'function') return false;
    if (!force) {
      var active = document.activeElement;
      var idle =
        !active ||
        active === document.body ||
        active === document.documentElement ||
        (active.classList && active.classList.contains('heyming-nav-toggle'));
      if (!idle) return false;
    }
    try {
      el.focus(visible ? { preventScroll: true, focusVisible: true } : { preventScroll: true });
    } catch (err) {
      try {
        el.focus();
      } catch (err2) {
        return false;
      }
    }
    // A hidden control refuses focus without throwing.
    return focusedInside(document.activeElement) === el;
  }

  // Pages mark their main control with data-initial-focus. Same idea as a
  // game focusing its first button when the menu appears.
  function focusInitial() {
    var start = document.querySelector('[data-initial-focus]');
    if (start) focusIfIdle(start, false, true);
  }

  // Page shortcuts listen on document or window and preventDefault every
  // arrow. Stop those for a real control, and move focus here, because a
  // normal browser does not move focus on arrows. A game board is a div or
  // canvas, so it still receives the arrow.
  document.addEventListener(
    'keydown',
    function (event) {
      if (!plainArrow(event)) return;
      // A listener that already moved focus sets event.heymingHandled.
      // It runs in the window capture phase, before this document listener.
      if (event.heymingHandled) return;
      if (pullIntoDialog(event)) return;
      var el = eventTargetElement(event);
      if (!el) return;
      // EmulatorJS toolbar buttons live inside the game surface. Once one
      // of them is focused, arrows belong to the d-pad, not to focus order.
      if (el.closest && el.closest('#game, .ejs_parent')) return;
      var tag = el.tagName;
      if (arrowWidget(el)) {
        takeArrow(event, el);
        return;
      }
      // Up and Down in a one-line field wait for the bubble listener below,
      // so a field with history or suggestions keeps them.
      var fieldVertical =
        singleLineText(el) && (event.key === 'ArrowUp' || event.key === 'ArrowDown');
      if (!fieldVertical && atTextEdge(el, event.key)) {
        takeArrow(event, el);
        return;
      }
      if (nativePicker(el)) {
        // Left and Right change a closed list. Up and Down leave it.
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          event.stopPropagation();
          stepSelect(el, event.key === 'ArrowRight' ? 1 : -1);
          return;
        }
        takeArrow(event, el);
        return;
      }
      if (
        tag === 'INPUT' &&
        (el.type === 'range' || el.type === 'number') &&
        (event.key === 'ArrowUp' || event.key === 'ArrowDown')
      ) {
        // Up and Down would spin the number or the slider and cancel
        // focus movement. Left and Right still edit it.
        takeArrow(event, el);
      }
    },
    true
  );

  // A custom menu and a text field handle their own arrows first. If they
  // did not claim the key, move focus. An open menu sets heymingNavigate
  // when an arrow should leave it.
  document.addEventListener('keydown', function (event) {
    if (!plainArrow(event) || event.defaultPrevented) return;
    var el = eventTargetElement(event);
    if (!el) return;
    var custom = el.tagName.indexOf('-') !== -1;
    var leaveField = singleLineText(el) && (event.key === 'ArrowUp' || event.key === 'ArrowDown');
    if (!event.heymingNavigate && !custom && !leaveField) return;
    if (custom) {
      var tabindex = el.getAttribute('tabindex');
      if (tabindex === null || tabindex === '' || Number(tabindex) < 0) return;
    }
    takeArrow(event, el);
  });

  // When nothing on the page is focused and an arrow goes unclaimed by any
  // page or game listener, land focus on the first available control so
  // remote-only and keyboard users are never stranded on document.body.
  // Checking in a microtask lets every synchronous capture/bubble listener
  // (including games registered on window after remote.js) run first.
  function focusFirstAvailable() {
    var start = document.querySelector('[data-initial-focus]');
    if (start && focusIfIdle(start, false, true)) return true;
    var list = [];
    collectFocusable(openDialog(document) || document, list);
    for (var i = 0; i < list.length; i += 1) {
      var el = list[i];
      if (el.classList && el.classList.contains('heyming-nav-toggle')) continue;
      if (manualArrows(el) || poorArrowTarget(el)) continue;
      if (focusIfIdle(el, false, true)) return true;
    }
    return false;
  }

  document.addEventListener('keydown', function (event) {
    if (!plainArrow(event) || event.defaultPrevented || event.heymingHandled) return;
    var active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return;
    var schedule =
      typeof queueMicrotask === 'function'
        ? queueMicrotask
        : function (fn) {
            Promise.resolve().then(fn);
          };
    schedule(function () {
      if (event.defaultPrevented || event.heymingHandled) return;
      var now = document.activeElement;
      if (now && now !== document.body && now !== document.documentElement) return;
      focusFirstAvailable();
    });
  });

  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keydown', onActivate);

  // Circle sends Escape. A menu or a dialog takes that key. When
  // nothing does, it is the TV Back button and leaves this page.
  // A real Escape key does not, so typing is left alone.
  window.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' || event.isTrusted || event.defaultPrevented || event.repeat) {
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (openDialog(document)) return;
    var el = eventTargetElement(event);
    if (el && el.tagName === 'SELECT') return;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) {
      var value = el.value != null ? el.value : el.textContent || '';
      if (String(value).length) return;
    }
    event.preventDefault();
    window.history.back();
  });

  var style = document.createElement('style');
  // Keyboard focus is visible everywhere. A component that already styles
  // :focus-visible keeps its own ring; this only fills the gap.
  style.textContent = ':focus-visible{outline:3px solid #ffbf47;outline-offset:3px;}';
  document.head.appendChild(style);

  window.heymingRemote = {
    arrowsMoveFocus: arrowsMoveFocus,
    plainArrow: plainArrow,
    eventTarget: eventTargetElement,
    focusIfIdle: focusIfIdle,
    moveFocus: function (event) {
      var el = eventTargetElement(event);
      if (!el || !plainArrow(event)) return;
      takeArrow(event, el);
    }
  };

  trackShadowHosts();
  // When remote.js runs in <head> before <body> exists, attachShadow is
  // already wrapped before any page element can create a shadow root, so
  // we never need a full-DOM querySelectorAll('*') scan on the first arrow.
  if (document.readyState === 'loading' && !document.body) {
    shadowHostsSeeded = true;
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', focusInitial);
  } else {
    focusInitial();
  }
})();
