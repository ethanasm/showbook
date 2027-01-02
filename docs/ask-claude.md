# Ask Claude about your shows (MCP)

Showbook exposes an [MCP](https://modelcontextprotocol.io) server at
`<NEXTAUTH_URL>/api/mcp` (Streamable HTTP, stateless). Any MCP client
that supports remote servers with OAuth can connect; Claude is the
intended one. Code lives in [`packages/mcp/`](../packages/mcp); the
design decision is in the knowledge vault
(`brain/projects/showbook/decisions/2026-12-09-mcp-server.md`).

Connect a client:

- **claude.ai / Claude Desktop:** Settings → Connectors → Add custom
  connector, URL `https://<your-host>/api/mcp`. Leave the OAuth client
  fields empty; the client registers itself.
- **Claude Code:**

  ```bash
  claude mcp add --transport http showbook https://<your-host>/api/mcp
  ```

  then run `/mcp` inside Claude Code to sign in.

The client opens `/oauth/authorize` in a browser. You sign in with the
same Google or Apple account and allowlist as the web app (`AUTH_ALLOWED_*`),
then approve. Approved clients are listed under Settings → AI
assistants on web (Me → AI assistants on mobile), where Disconnect revokes them immediately.

What a client can do: read your shows, artists, venues, stats, setlists
and the discover feeds, search Ticketmaster, add a show, and follow or
unfollow artists and venues. It cannot edit or delete shows. 18 tools
in all; the server sends usage instructions to the client on connect.

Operator notes:

- **Issuer and resource URL are `NEXTAUTH_URL`.** It must be the public
  tunnel hostname in prod, or discovery metadata will point clients at
  the loopback address.
- Endpoints: `/.well-known/oauth-authorization-server`,
  `/.well-known/oauth-protected-resource`, `/api/oauth/register`
  (RFC 7591, public clients, PKCE S256 required), `/api/oauth/token`,
  `/api/mcp`. Access tokens last 1 hour, refresh tokens 30 days with
  rotation. Tokens are stored as SHA-256 hashes in the `mcp_oauth_*`
  tables (migration 0062).
- Rate limits are in-process per-minute buckets: 60 tool calls and 10
  writes per user, 10 registrations per IP per hour, 30 token requests
  per IP per minute. Tool calls run through the same tRPC procedures as
  the apps, so they are charged to the calling user's daily cost cap
  like any other request.
- No new env vars.
