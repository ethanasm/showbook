import { getMediaConfig, readLocalObject } from '@showbook/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Media in local storage mode (dev and e2e), at the address `getMediaReadUrl`
 * gives out. `next dev` serves these files from `public/` itself, but `next
 * start` only knows the ones that were there at build time. Production stores
 * media in R2, so there this is always a 404.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  if (getMediaConfig().storageMode !== 'local') return new Response('Not Found', { status: 404 });
  const key = (await params).key.join('/');
  try {
    return new Response(new Uint8Array(await readLocalObject(key)), {
      headers: { 'Content-Type': key.endsWith('.mp4') ? 'video/mp4' : 'image/webp' },
    });
  } catch {
    return new Response('Not Found', { status: 404 });
  }
}
