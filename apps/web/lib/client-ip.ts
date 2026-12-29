/**
 * The caller's address as a rate-limit key. Cloudflare sets
 * `cf-connecting-ip` when the tunnel fronts prod. Callers with no address
 * share one bucket, which is acceptable for a coarse abuse gate.
 */
export function clientIpKey(headers: Headers): string {
  const direct = headers.get('cf-connecting-ip') ?? headers.get('x-real-ip');
  if (direct) return direct;
  return headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'anonymous';
}
