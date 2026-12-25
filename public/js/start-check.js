/**
 * start-check.js - Watches whether the app gets going. If it does not, the version before comes back.
 * Plain and small on purpose: it has to work when everything else is broken.
 */
(function () {
  var first = '';
  addEventListener('error', function (e) { first = first || (e.message || 'a file is missing'); }, true);
  addEventListener('unhandledrejection', function (e) { first = first || String(e.reason && e.reason.message || e.reason); });
  setTimeout(function () {
    var sw = navigator.serviceWorker && navigator.serviceWorker.controller;
    if (window.solaceStarted || !sw) return;
    var line = new MessageChannel();
    line.port1.onmessage = function (e) { if (e.data && e.data.went) location.reload(); };
    sw.postMessage({ broken: first || 'nothing on the screen after 12 seconds' }, [line.port2]);
  }, 12000);
})();
