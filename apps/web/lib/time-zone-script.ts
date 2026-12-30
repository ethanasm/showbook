import { TIME_ZONE_COOKIE } from "@showbook/shared";

/**
 * Tells the server the visitor's time zone, so pages it renders use the
 * visitor's day and not its own (production runs in UTC, where a US evening
 * is already tomorrow). Inline in <head> so it has run before any later page
 * is asked for; requests from the page itself send TIME_ZONE_HEADER.
 */
export const TIME_ZONE_SCRIPT = `(function () {
  try {
    var zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone) document.cookie = "${TIME_ZONE_COOKIE}=" + zone + ";path=/;max-age=31536000;samesite=lax";
  } catch (e) {}
})();`;
