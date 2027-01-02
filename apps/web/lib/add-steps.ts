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
  back: () => void;
}

/** True while the list, and the form before it, are the places behind this page. */
const cameFromList = () => hasKeptDraft() && new URLSearchParams(window.location.search).get("from") === "add";

/** Back to the import list, with what was typed still in the form. */
export function backToImports(router: Router): void {
  if (cameFromList()) router.back();
  else router.push("/add");
}

/** To the form, with what was typed still in it. */
export function backToForm(router: Router): void {
  if (cameFromList()) window.history.go(-2);
  else router.push("/add");
}
