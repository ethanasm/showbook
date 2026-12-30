# Payment test copy

A second, private Showbook for trying test purchases. It exists because Stripe
and RevenueCat report purchases to a public web address, and test billing is
refused on the live database.

It runs on a developer's own machine, only while someone is testing. Never put
it on the production server, and never give it a live key.

```
browser, TestFlight phone, Stripe, RevenueCat
  -> https://<test host> (Cloudflare Tunnel)
  -> tunnel container -> web container -> its own empty database
```

`infra/docker-compose.paytest.yml` opens no port on the machine. The tunnel is
part of the stack, so stopping the stack takes the address offline.

## Set up once

1. `pnpm paytest:init` writes `.env.paytest` with generated secrets and empty
   slots. The file is gitignored and readable only by you. Paste keys straight
   into it, never into a chat, a pull request or a command line.
2. **Tunnel.** In Cloudflare, Networking, Tunnels, create a tunnel for this copy
   alone. Copy only the token from the install command (the long value after
   `--token`) into `TUNNEL_TOKEN`; don't run the command, which would install a
   service that never stops. Then add a published application route from the test
   host to `http://web:3001`.
3. **Address and people.** Set `NEXTAUTH_URL` to `https://<test host>` and
   `AUTH_ALLOWED_EMAILS` to the people testing. The stack refuses to start
   without either.
4. **Google sign-in.** Create a separate web OAuth client with the redirect URI
   `https://<test host>/api/auth/callback/google`. Don't add the test host to
   the live client.
5. **Payment keys.** Test ones only: a restricted Stripe sandbox key
   (`rk_test_`) and the RevenueCat project's keys. The Stripe key needs write on
   Checkout Sessions, Customers, Customer portal, Subscriptions and Charges and Refunds (a refund is read from its charge), and
   read on Products, Prices, Invoices and PaymentIntents. `BILLING_TEST_COUNTRY=DE` or `GB` shows
   the EU or UK version. `REVENUECAT_IOS_PUBLIC_KEY` (`appl_`) turns on buying in an
   iPhone build pointed at this address, signed in to the App Store with one of
   Apple's sandbox accounts.
6. **Webhooks.** In the Stripe sandbox, add an endpoint at
   `https://<test host>/api/billing/webhooks/stripe` for
   `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted`, `invoice.paid` and `charge.refunded` only, on API version `2026-12-16.endive`. In
   RevenueCat, add a sandbox-only webhook at
   `https://<test host>/api/billing/webhooks/revenuecat` with the
   `REVENUECAT_WEBHOOK_AUTH` value as its authorization header. Put both signing
   secrets in the file.

## Use

| Command | What it does |
|:--|:--|
| `pnpm paytest:up` | Builds the current checkout, migrates the database, starts the site and the tunnel |
| `pnpm paytest:logs` | Follows the site's log |
| `pnpm paytest:down` | Stops everything and takes the address offline. The database stays |

Nothing restarts by itself after a reboot.
