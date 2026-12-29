import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidJobId(id: string): boolean {
  return typeof id === 'string' && UUID_PATTERN.test(id);
}

export function resolveSafePath(baseDir: string, fileName: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, fileName);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Ruxsat etilmagan fayl manzili.');
  }
  return resolvedTarget;
}

export function sanitizeDownloadName(rawName: string, ext: 'mp3' | 'mp4'): string {
  const normalized = (rawName || 'ovozformat-fayl')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[/\\:*?"<>|\r\n\t\0]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const withoutExt = normalized.replace(/\.(mp3|mp4|mov|webm|mkv|avi|flv|wmv|m4v|3gp|m4a|wav|ogg|aac)$/i, '');
  const safeBase = withoutExt
    .replace(/[^a-zA-Z0-9._\- ]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.\-]+|[.\-]+$/g, '')
    .slice(0, 72);

  return `${safeBase || 'ovozformat-fayl'}.${ext}`;
}

export function isBlockedIp(ip: string): boolean {
  if (!ip) return true;
  const trimmed = ip.trim().toLowerCase();

  // Check IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (trimmed.startsWith('::ffff:')) {
    const mapped = trimmed.slice(7);
    if (net.isIPv4(mapped)) {
      return isBlockedIpv4(mapped);
    }
    return true;
  }

  const version = net.isIP(trimmed);
  if (version === 4) {
    return isBlockedIpv4(trimmed);
  }
  if (version === 6) {
    return isBlockedIpv6(trimmed);
  }
  return true;
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;

  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 carrier-grade NAT
  if (a === 192 && b === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a >= 224) return true; // multicast & reserved

  return false;
}

function isBlockedIpv6(ip: string): boolean {
  if (ip === '::' || ip === '::1') return true;
  const firstGroup = ip.split(':')[0] || '0';
  const val = Number.parseInt(firstGroup, 16);
  if (Number.isNaN(val)) return true;

  // fc00::/7 Unique Local Address
  if (val >= 0xfc00 && val <= 0xfdff) return true;
  // fe80::/10 Link-Local Address
  if (val >= 0xfe80 && val <= 0xfebf) return true;
  // ff00::/8 Multicast
  if (val >= 0xff00) return true;
  // 2001:db8::/32 Documentation
  if (ip.startsWith('2001:db8:') || ip.startsWith('2001:0db8:')) return true;

  return false;
}

export function validateExternalUrlSyntax(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  const value = (rawUrl || '').trim();
  if (!value) {
    return { ok: false, error: 'Iltimos, video havolasini kiriting.' };
  }
  if (value.length > 2048) {
    return { ok: false, error: 'Havola juda uzun.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, error: 'Havola noto‘g‘ri formatda. Uni https:// bilan kiriting.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Faqat http:// yoki https:// havolalari qo‘llab-quvvatlanadi.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Login yoki parol qo‘shilgan havolalarga ruxsat berilmaydi.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { ok: false, error: 'Ichki yoki lokal manzillarni yuklab bo‘lmaydi.' };
  }

  const bareHost = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (net.isIP(bareHost) !== 0 && isBlockedIp(bareHost)) {
    return { ok: false, error: 'Ichki yoki himoyalangan IP manzillarga ruxsat berilmaydi.' };
  }

  return { ok: true, url: parsed };
}

export async function assertSafeRemoteUrl(rawUrl: string): Promise<URL> {
  const syntax = validateExternalUrlSyntax(rawUrl);
  if (!syntax.ok) {
    throw new Error(syntax.error);
  }

  const host = syntax.url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) !== 0) {
    if (isBlockedIp(host)) {
      throw new Error('Ichki yoki himoyalangan IP manzillarga ruxsat berilmaydi.');
    }
    return syntax.url;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('Bu havola manzilini aniqlab bo‘lmadi. Havola to‘g‘riligini tekshiring.');
  }

  if (!addresses.length) {
    throw new Error('Domen uchun IP manzil topilmadi.');
  }

  for (const entry of addresses) {
    if (isBlockedIp(entry.address)) {
      throw new Error('Xavfsizlik sababli ichki tarmoq manzillariga ulanish bloklandi.');
    }
  }

  return syntax.url;
}
