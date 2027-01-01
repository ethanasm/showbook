/** Someone is saving a show or a pass, so a server error here is theirs to lose. */
export function isSave(type: string, path: string | undefined): boolean {
  return type === 'mutation' && /^(shows|pass)\./.test(path ?? '');
}
