/**
 * What a visitor sees when the page's own scripts never load: a bad
 * connection, or a tab opened mid-deploy that asks for files the new image no
 * longer has. The server HTML still renders, so the page looks fine but no
 * button works, and React's error pages can't help because React never
 * started.
 *
 * This runs inline from <head>, so it can't depend on anything that might be
 * missing, the stylesheet included. `BootFallback` calls
 * `window.__showbookBooted()` once React is running, which cancels it.
 */
export const BOOT_FALLBACK_ID = "boot-fallback";

/** How long after `load` React gets when no script reported an error. */
export const BOOT_GRACE_MS = 10_000;

declare global {
  interface Window {
    __showbookBooted?: () => void;
  }
}

export const BOOT_FALLBACK_SCRIPT = `(function () {
  var booted = false, timer;
  function show() {
    if (booted || document.getElementById("${BOOT_FALLBACK_ID}")) return;
    var bar = document.createElement("div");
    bar.id = "${BOOT_FALLBACK_ID}";
    bar.setAttribute("role", "alert");
    bar.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:2147483647;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:center;padding:16px;padding-bottom:max(16px,env(safe-area-inset-bottom));background:#0c0c0c;color:#fff;border-top:3px solid #ffd166;font:500 16px/1.4 system-ui,sans-serif";
    var text = document.createElement("span");
    text.textContent = "Showbook didn't finish loading, so buttons won't work yet.";
    var button = document.createElement("button");
    button.type = "button";
    button.textContent = "Reload";
    button.style.cssText = "min-height:44px;padding:0 20px;border:0;border-radius:8px;background:#ffd166;color:#0c0c0c;font:700 16px system-ui,sans-serif;cursor:pointer";
    button.onclick = function () { location.reload(); };
    bar.appendChild(text);
    bar.appendChild(button);
    document.body.appendChild(bar);
  }
  function onError(event) {
    var el = event.target;
    if (!el || el.tagName !== "SCRIPT" || String(el.src).indexOf("/_next/static/") < 0) return;
    if (document.body) show();
    else document.addEventListener("DOMContentLoaded", show);
  }
  window.addEventListener("error", onError, true);
  window.addEventListener("load", function () {
    if (!booted) timer = setTimeout(show, ${BOOT_GRACE_MS});
  });
  window.__showbookBooted = function () {
    booted = true;
    clearTimeout(timer);
    window.removeEventListener("error", onError, true);
    var bar = document.getElementById("${BOOT_FALLBACK_ID}");
    if (bar) bar.remove();
  };
})();`;
