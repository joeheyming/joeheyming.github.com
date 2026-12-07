// Opens the About dialog for [data-about] buttons. The dialog and the page's
// text load on the first click (/shared/about-dialog.js); a failed load sets
// data-failed, which about.css shows beside the button.
document.addEventListener('click', function (e) {
  var b = e.target.closest && e.target.closest('[data-about]');
  if (!b || b.hasAttribute('aria-busy')) return;
  e.preventDefault();
  b.setAttribute('aria-busy', 'true');
  b.removeAttribute('data-failed');
  import('/shared/about-dialog.js')
    .then(function (m) {
      return m.openAbout(b);
    })
    .catch(function () {
      b.setAttribute('data-failed', '');
    })
    .then(function () {
      b.removeAttribute('aria-busy');
    });
});
