/**
 * "Enter details by hand" on a screen opened from the import list. It goes back
 * to the Add form that is still there, and the list on top of it closes.
 */

interface Router {
  canGoBack: () => boolean;
  back: () => void;
  replace: (href: '/add') => void;
}

let asked = false;

export function enterByHand(router: Router): void {
  asked = router.canGoBack();
  if (asked) router.back();
  else router.replace('/add');
}

/** True once after it, for the Add screen that comes back. */
export function takeByHand(): boolean {
  const was = asked;
  asked = false;
  return was;
}
