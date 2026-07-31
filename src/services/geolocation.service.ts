import geoip from 'geoip-lite';

/**
 * Resolves a best-effort client IP to a country/region/city using an offline
 * MaxMind-derived database (geoip-lite) — no external API call, so it stays
 * fast and reliable inside the request/response cycle.
 */
export function resolveGeolocation(ip: string): { country: string | null; region: string | null; city: string | null } {
  const cleanIp = ip.replace('::ffff:', '');
  const lookup = geoip.lookup(cleanIp);
  if (!lookup) return { country: null, region: null, city: null };
  return { country: lookup.country ?? null, region: lookup.region ?? null, city: lookup.city ?? null };
}

/** Extracts the "real" client IP, respecting a trusted X-Forwarded-For if present. */
export function extractClientIp(req: { headers: Record<string, unknown>; socket: { remoteAddress?: string } }): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress ?? 'unknown';
}
