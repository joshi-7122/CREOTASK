/* =========================================================
   CREOTASK — Adaptive performance (runs first, in <head>)
   Picks a "lite" look on devices that would struggle, so every device scrolls smoothly:
   no live background blur, no endless decorative loops, no WebGL ribbons, a still note fan.
   Layout, content, scroll journey and every component stay exactly the same.
   Lite turns on when any of these is true:
   - the browser says data saving is on, or the connection is 2G/3G
   - the device reports little memory (≤ 4 GB) or few CPU cores (≤ 4)
   - the first second of frames is slow (an average gap above ~26 ms, i.e. under ~38 fps)
   - the page was added to the URL as ?lite (to force it) — and ?full forces the full look
   The decision is remembered for the tab. Reduced-motion users are untouched here: they already
   get the still version through their own setting.
   ========================================================= */
(function () {
  "use strict";
  var root = document.documentElement;
  var KEY = "creo_perf";
  var forced = /[?&]lite\b/.test(location.search) ? "lite" : /[?&]full\b/.test(location.search) ? "full" : "";
  var saved = "";
  try { saved = sessionStorage.getItem(KEY) || ""; } catch (e) { /* private mode */ }

  function setLite(why) {
    if (root.classList.contains("perf-lite")) return;
    root.classList.add("perf-lite");
    try { sessionStorage.setItem(KEY, "lite"); } catch (e) { /* ignore */ }
    try { window.dispatchEvent(new CustomEvent("creo:lite", { detail: why })); } catch (e) { /* old browser */ }
  }

  if (forced === "full") { try { sessionStorage.setItem(KEY, "full"); } catch (e) { /* ignore */ } return; }
  if (forced === "lite" || saved === "lite") { root.classList.add("perf-lite"); try { sessionStorage.setItem(KEY, "lite"); } catch (e) { /* ignore */ } return; }
  if (saved === "full") return;

  var c = navigator.connection || {};
  var weakNet = c.saveData === true || /(^|-)2g$|3g/.test(c.effectiveType || "");
  var weakDevice = (navigator.deviceMemory && navigator.deviceMemory <= 4) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);
  if (weakNet || weakDevice) { setLite(weakNet ? "network" : "device"); return; }

  // Last check: how smooth are the first frames of this device, in practice?
  function probe() {
    var frames = 0, slow = 0, last = 0, t0 = 0;
    function tick(t) {
      if (document.hidden) { requestAnimationFrame(tick); return; }   // a background tab says nothing
      if (!t0) t0 = t;
      if (last) { frames++; if (t - last > 26) slow++; }
      last = t;
      if (t - t0 < 1500) requestAnimationFrame(tick);
      else if (frames > 20 && slow / frames > 0.5) setLite("frames");
    }
    requestAnimationFrame(tick);
  }
  if (document.readyState === "complete") setTimeout(probe, 400);
  else window.addEventListener("load", function () { setTimeout(probe, 400); }, { once: true });
})();
