/**
 * The operator's contact address on the legal pages: a mailto link when
 * `LEGAL_CONTACT_EMAIL` is set, plain words otherwise, so an unconfigured
 * deployment never shows an address nobody reads.
 */
export function ContactEmail({ email }: { email: string | null }) {
  if (!email) return <>the operator of this site</>;
  return <a href={`mailto:${email}`}>{email}</a>;
}
