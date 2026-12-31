import { SIGNIN_EMAIL_TAKEN } from '@showbook/shared';

// Maps NextAuth's `?error=` codes to user-facing copy. Anything not listed
// falls through to a generic message so unknown codes still render the
// themed banner instead of nothing.
export function signInErrorMessage(error: string | undefined): string | null {
  if (!error) return null;
  switch (error) {
    case 'AccessDenied':
      return "This account isn't on the allowlist. If you think it should be, reach out to the owner.";
    case 'AtCapacity':
      return "Showbook isn't taking new accounts right now. Every place on this server is taken.";
    case 'EmailTaken':
      return SIGNIN_EMAIL_TAKEN;
    case 'DemoBusy':
      return 'Too many demo sign-ins from your network. Wait a minute and try again.';
    case 'DemoFailed':
      return "The demo didn't open. Please try again.";
    case 'Verification':
      return 'Your sign-in link is no longer valid. Please try signing in again.';
    case 'Configuration':
      return "There's a problem with the sign-in configuration. Please try again later.";
    case 'OAuthAccountNotLinked':
    case 'AccountNotLinked':
      return 'This account is already linked to a different sign-in method.';
    default:
      return "Something went wrong signing you in. Please try again.";
  }
}
