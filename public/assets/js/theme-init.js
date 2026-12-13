// Applies the saved theme before first paint (classic script in <head>, so there is no light/dark flash).
(function () {
  var d = document.documentElement, theme = 'estate', mode = 'system', motion = 'full';
  try {
    // Animations play for everyone, whatever the device's "reduce motion" setting says. Visitors who want
    // less movement switch it off on the site itself (Settings > Appearance > Motion), stored as ws_motion.
    motion = localStorage.getItem('ws_motion') === 'reduce' ? 'reduce' : 'full';
    theme = localStorage.getItem('ws_theme') === 'classic' ? 'classic' : 'estate';
    var m = localStorage.getItem('ws_mode');
    mode = m === 'light' || m === 'dark' ? m : 'system';
  } catch (e) { /* storage blocked */ }
  var dark = mode === 'dark' || (mode === 'system' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  d.setAttribute('data-theme', theme);
  d.setAttribute('data-mode', dark ? 'dark' : 'light');
  d.setAttribute('data-mode-pref', mode);
  d.setAttribute('data-motion', motion);
})();
