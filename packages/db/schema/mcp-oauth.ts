import {
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './users';

/**
 * OAuth 2.1 storage for the remote MCP server (`/api/mcp`). Showbook is its
 * own authorization server: MCP clients (claude.ai, Claude Desktop, Claude
 * Code) register dynamically, the user approves on `/oauth/authorize`, and
 * the client trades the code for opaque access + refresh tokens.
 *
 * Nothing secret is stored in the clear: codes and tokens are SHA-256
 * hashes of random 32-byte values, so a DB read can't be replayed as a
 * bearer token.
 *
 * - `mcp_oauth_clients` — one row per dynamically registered public client.
 * - `mcp_oauth_grants` — one row per user approval of a client: the
 *   "connected app" the user sees (and revokes) in Preferences. Revoking
 *   sets `revoked_at`; every token lookup joins through the grant, so a
 *   revoked grant kills its live access token immediately.
 * - `mcp_oauth_codes` — single-use authorization codes (10 min TTL),
 *   bound to the grant, redirect URI and PKCE challenge.
 * - `mcp_oauth_tokens` — access (1 h) and refresh (30 d) tokens. Refresh
 *   tokens rotate: a used one gets `revoked_at`, and presenting a revoked
 *   refresh token again revokes the whole grant (token theft signal).
 */

export const mcpOauthClients = pgTable('mcp_oauth_clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const mcpOauthGrants = pgTable(
  'mcp_oauth_grants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id')
      .notNull()
      .references(() => mcpOauthClients.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [index('mcp_oauth_grants_user_idx').on(table.userId)],
);

export const mcpOauthCodes = pgTable('mcp_oauth_codes', {
  codeHash: text('code_hash').primaryKey(),
  grantId: uuid('grant_id')
    .notNull()
    .references(() => mcpOauthGrants.id, { onDelete: 'cascade' }),
  redirectUri: text('redirect_uri').notNull(),
  codeChallenge: text('code_challenge').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
});

export const mcpOauthTokens = pgTable(
  'mcp_oauth_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    grantId: uuid('grant_id')
      .notNull()
      .references(() => mcpOauthGrants.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'access' | 'refresh'>().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [index('mcp_oauth_tokens_grant_idx').on(table.grantId)],
);
