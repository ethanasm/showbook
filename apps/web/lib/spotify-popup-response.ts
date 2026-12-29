import { NextResponse } from 'next/server';

const STATE_COOKIE = 'spotify_oauth_state';

// Mobile OAuth handoff. When the mobile app opens the connect flow via
// `expo-web-browser`'s `openAuthSessionAsync`, it appends `?mode=mobile`
// to `/api/spotify`. We echo that fact in a short-lived cookie so the
// callback knows to emit a `showbook://spotify/connected` redirect
// (which the OS-level auth session intercepts and dismisses) instead of
// the postMessage / localStorage popup HTML used by the web flow.
export const OAUTH_MODE_COOKIE = 'spotify_oauth_mode';
export const OAUTH_MODE_MOBILE = 'mobile';
export type OAuthMode = 'web' | 'mobile';

// The app signs in natively, so the browser it opens has no Showbook session.
// It passes a sealed ticket naming the account instead (`connect-ticket.ts`),
// which this cookie carries across the Spotify hop.
export const OAUTH_TICKET_COOKIE = 'spotify_oauth_ticket';

// `showbook://` is declared as the app scheme in `apps/mobile/app.config.ts`.
// Expo Router catches deep links against this scheme and routes them
// into the running app session, regardless of which screen the user
// happened to be on when they started the connect flow.
export const MOBILE_REDIRECT_OK = 'showbook://spotify/connected';

// Closed set of error reasons broadcast to the parent tab. Anything coming
// from a URL param (notably Spotify's `?error=...` callback param) MUST be
// mapped through `coerceReason` before reaching the popup HTML so that user
// input never flows into the `<script>` block — even encoded as JSON.
export const POPUP_ERROR_REASONS = [
  'access_denied',
  // The per-user Spotify switch is off for this account (user-access.ts).
  'not_enabled',
  'session_missing',
  'state_mismatch',
  'token_exchange_failed',
  'network',
  'misconfigured',
  'unknown',
] as const;
export type PopupErrorReason = (typeof POPUP_ERROR_REASONS)[number];

const REASON_SET = new Set<string>(POPUP_ERROR_REASONS);

export function coerceReason(raw: string | null | undefined): PopupErrorReason {
  if (raw && REASON_SET.has(raw)) return raw as PopupErrorReason;
  return 'unknown';
}

export type PopupPayload =
  // `spotify-connected` is the connect-once success payload — the
  // OAuth callback persists the access + refresh tokens server-side
  // and signals the parent tab without ever exposing them to the
  // browser. The legacy `spotify-auth` shape (which carried the raw
  // access token) is kept in the union so any in-flight popup that
  // started against an older callback build still parses cleanly on
  // the consuming side.
  | { type: 'spotify-connected' }
  | { type: 'spotify-auth'; accessToken: string }
  | { type: 'spotify-auth-error'; reason: PopupErrorReason };

// Encode a JSON value for safe inlining inside a <script> block. Beyond
// `JSON.stringify`'s defaults we additionally escape the four characters
// that can break out of (or interact dangerously with) the surrounding
// HTML+script context: `<`, `>`, `&`, plus the U+2028 / U+2029 line
// separators that JSON spec doesn't require to be escaped but JS treats
// as line terminators inside string literals.
function encodeForScript(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => {
    return '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0');
  });
}

// HTML-escape a value before interpolating into element body content.
// Only the four characters with structural meaning in HTML body context:
// `&` MUST be first to avoid double-escaping the others' entities.
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Build an HTML response body for the OAuth popup window. The popup script
 * always broadcasts the payload to the originating tab via TWO channels:
 *
 *   1. localStorage (`showbook:spotify-auth`) — the storage event fires in
 *      the originating tab even when `window.opener` is null. Mobile Safari
 *      typically loses the opener after the cross-origin Spotify hop, so
 *      this is the only channel that survives there.
 *   2. postMessage to `window.opener` — desktop browsers' primary channel.
 *
 * The popup then attempts to close itself; iOS Safari ignores `window.close`
 * for tabs the user navigated to (vs ones triggered by `window.open`), so we
 * also render a visible message so the tab isn't blank if it can't close.
 */
function buildPopupHtml(payload: PopupPayload, message: string): string {
  const encoded = encodeForScript(payload);
  const safeMessage = escapeHtml(message);
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Showbook · Spotify</title></head><body style="font-family:system-ui,-apple-system,sans-serif;padding:24px;color:#111;background:#fafafa;text-align:center"><p style="font-size:14px;line-height:1.5">${safeMessage}</p><script>
(function(){
  var payload = ${encoded};
  try { window.localStorage.setItem("showbook:spotify-auth", JSON.stringify(Object.assign({}, payload, { at: Date.now() }))); } catch (e) {}
  try { if (window.opener) { window.opener.postMessage(payload, window.location.origin); } } catch (e) {}
  setTimeout(function(){ try { window.close(); } catch (e) {} }, 400);
})();
</script></body></html>`;
}

interface PopupResponseOptions {
  payload: PopupPayload;
  message: string;
  status?: number;
  isSecure: boolean;
  /** Whether to clear the OAuth state cookie. Defaults to true. */
  clearState?: boolean;
}

export function popupResponse({
  payload,
  message,
  status = 200,
  isSecure,
  clearState = true,
}: PopupResponseOptions): NextResponse {
  const response = new NextResponse(buildPopupHtml(payload, message), {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
  if (clearState) {
    clearAuthCookies(response, isSecure);
  }
  return response;
}

interface MobileRedirectOptions {
  payload: PopupPayload;
  /** Sealed authorization code the app hands back over its own session. */
  claim?: string;
  isSecure: boolean;
  /** Whether to clear the OAuth state + mode cookies. Defaults to true. */
  clearState?: boolean;
}

/**
 * Mobile counterpart to `popupResponse`. Emits a 302 with a
 * `Location: showbook://spotify/connected` URL the running app session
 * intercepts as the OAuth completion. The `payload` is encoded into
 * query params so the mobile side can distinguish success from error
 * reasons (it doesn't have access to the cookie or to the popup HTML).
 *
 * Custom-scheme URLs aren't valid input to `NextResponse.redirect` /
 * `new URL(...)` in some runtimes, so we construct the response by
 * hand to ensure the `Location` header lands verbatim.
 */
export function mobileRedirectResponse({
  payload,
  claim,
  isSecure,
  clearState = true,
}: MobileRedirectOptions): NextResponse {
  const params = new URLSearchParams();
  if (payload.type === 'spotify-connected') {
    params.set('status', 'ok');
    if (claim) params.set('claim', claim);
  } else if (payload.type === 'spotify-auth-error') {
    params.set('status', 'error');
    params.set('reason', payload.reason);
  } else {
    // The legacy `spotify-auth` (raw token) variant never travels the
    // mobile path — but if a future caller does, surface as 'unknown'
    // rather than leaking the token into the URL.
    params.set('status', 'error');
    params.set('reason', 'unknown');
  }
  const location = `${MOBILE_REDIRECT_OK}?${params.toString()}`;
  const response = new NextResponse(null, {
    status: 302,
    headers: { Location: location },
  });
  if (clearState) {
    clearAuthCookies(response, isSecure);
  }
  return response;
}

function clearAuthCookies(response: NextResponse, isSecure: boolean): void {
  for (const name of [STATE_COOKIE, OAUTH_MODE_COOKIE, OAUTH_TICKET_COOKIE]) {
    response.cookies.set(name, '', {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecure,
      path: '/api/spotify',
      maxAge: 0,
    });
  }
}
