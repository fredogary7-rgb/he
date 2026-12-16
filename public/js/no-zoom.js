// ============================================================
// KOUZ HOUS — Verrouillage du zoom (iOS / navigateurs mobiles)
// Le meta viewport bloque le zoom sur Android ; ce script couvre
// les gestes de pincement et le double-tap sur iOS.
// ============================================================
(function () {
  'use strict';

  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (name) {
    document.addEventListener(
      name,
      function (event) {
        event.preventDefault();
      },
      { passive: false }
    );
  });

  // Double-tap : on bloque uniquement deux taps rapprochés au même endroit.
  var lastTap = { t: 0, x: 0, y: 0 };
  document.addEventListener(
    'touchend',
    function (event) {
      var touch = event.changedTouches && event.changedTouches[0];
      if (!touch) return;
      var now = Date.now();
      var dx = Math.abs(touch.clientX - lastTap.x);
      var dy = Math.abs(touch.clientY - lastTap.y);
      if (now - lastTap.t <= 300 && dx < 30 && dy < 30) {
        event.preventDefault();
      }
      lastTap = { t: now, x: touch.clientX, y: touch.clientY };
    },
    { passive: false }
  );
})();
