import { hasKeptDraft } from "./kept-draft";

/**
 * Add's own places in the browser history, after the form itself: the ticket
 * step and the import list. Back from either returns to the form.
 */
export type AddPlace = 2 | "import";

export const atAddPlace = (place: AddPlace): boolean =>
  (window.history.state as { addStep?: unknown } | null)?.addStep === place;

export function goToAddPlace(place: AddPlace): void {
  if (!atAddPlace(place)) window.history.pushState({ addStep: place }, "");
}

/** A page opened from the import list. */
export const fromImportList = (path: string) => `${path}?from=add`;

interface Router {
  push: (href: string) => void;
  replace: (href: string) => void;
  back: () => void;
}

const openedFromAdd = () => new URLSearchParams(window.location.search).get("from") === "add";

/** True while the list, and the form before it, are the places behind this page. */
const cameFromList = () => hasKeptDraft() && openedFromAdd();

/** Back to the import list, with what was typed still in the form. */
export function backToImports(router: Router): void {
  if (cameFromList()) router.back();
  else router.push("/add");
}

/** To the form, with what was typed still in it. `pages` is how far behind this one it is. */
export function backToForm(router: Router, pages = 2): void {
  if (cameFromList()) window.history.go(-pages);
  else router.push("/add");
}

/** To the emails this review was opened from. `done` when there is nothing left to come back to. */
export function backToEmails(router: Router, done = false): void {
  if (cameFromList()) return router.back();
  const emails = openedFromAdd() ? "/add/email" : "/preferences#email-forwarding";
  if (done) router.replace(emails);
  else router.push(emails);
}
