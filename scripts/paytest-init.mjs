// Writes .env.paytest for the payment test copy (infra/docker-compose.paytest.yml):
// fresh generated secrets, and empty slots for the ones a person has to paste.
// Refuses to touch an existing file. Prints names only, never a value.

import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = fileURLToPath(new URL('../.env.paytest', import.meta.url));
const hex = (bytes) => randomBytes(bytes).toString('hex');

const body = `# Payment test copy. Test keys only. Never commit this file.

# Generated, leave alone.
POSTGRES_PASSWORD=${hex(24)}
AUTH_SECRET=${hex(32)}
TOKEN_KEY=${hex(32)}

# The public address, and who may sign in (comma-separated).
NEXTAUTH_URL=
AUTH_ALLOWED_EMAILS=

# Google sign-in: an OAuth client made for this copy, not the live site's.
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

# Cloudflare Tunnel (the long value after --token in the install command).
TUNNEL_TOKEN=

# Stripe sandbox (rk_test_...) and RevenueCat.
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
REVENUECAT_SECRET_KEY=
REVENUECAT_STRIPE_PUBLIC_KEY=
REVENUECAT_IOS_PUBLIC_KEY=
REVENUECAT_WEBHOOK_AUTH=${hex(32)}
REVENUECAT_WEBHOOK_SIGNING_SECRET=

# Who has the app free (comma-separated).
BILLING_FREE_EMAILS=
`;

try {
  writeFileSync(path, body, { flag: 'wx', mode: 0o600 });
} catch (err) {
  if (err.code !== 'EEXIST') throw err;
  process.stderr.write('.env.paytest already exists; nothing changed.\n');
  process.exit(1);
}
process.stdout.write('Wrote .env.paytest. Fill in the empty lines.\n');
