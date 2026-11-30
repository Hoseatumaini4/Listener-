// Runs before the page is drawn, so there is no flash of the wrong theme.
(function () {
  var saved = null;
  try { saved = localStorage.getItem('ln-theme'); } catch (e) { /* private mode */ }
  var dark = saved ? saved === 'dark' : window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
})();
