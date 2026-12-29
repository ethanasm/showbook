/**
 * GET /api/auth/options: which ways in this server offers besides Google,
 * so the mobile sign-in screen follows the server without an app update.
 */

import { NextResponse } from 'next/server';
import { appleConfig } from '@showbook/api';
import { isDemoEnabled } from '@showbook/shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return NextResponse.json({ demo: isDemoEnabled(), apple: appleConfig() !== null });
}
