/** The home page's line while only listed people can sign in; null when anyone can. */
export function newAccountsNote(
  allowlist: { emails: string[]; domains: string[] },
  demo: boolean,
): string | null {
  if (allowlist.emails.length + allowlist.domains.length === 0) return null;
  return demo
    ? 'New accounts aren’t open yet, but anyone can look around the demo.'
    : 'New accounts aren’t open yet.';
}
