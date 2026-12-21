import { getConfig } from './config.js';

export class HttpError extends Error {
  constructor(status, code, extra) { super(code); this.status = status; this.code = code; this.extra = extra; }
}

export function send(res, status, body = {}, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}

export async function readJson(req) {
  const ctype = String(req.headers['content-type'] || '');
  if (!ctype.toLowerCase().startsWith('application/json')) throw new HttpError(415, 'unsupported_media_type');
  let raw = req.body;
  if (raw === undefined || raw === null || raw === '') {      // not pre-parsed: read the stream (hard cap 16 KB)
    raw = '';
    if (typeof req[Symbol.asyncIterator] === 'function') {
      let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 16384) throw new HttpError(413, 'payload_too_large'); raw += chunk; }
    }
  }
  if (Buffer.isBuffer(raw)) raw = raw.toString('utf8');
  if (typeof raw === 'string') { try { raw = JSON.parse(raw || '{}'); } catch { throw new HttpError(400, 'bad_json'); } }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'bad_json');
  return raw;
}

export function clientIp(req) {
  const xf = req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || '';
  return String(xf).split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
}

export function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookieString(cfg, value, maxAgeSeconds) {
  const parts = [`${cfg.cookieName}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (cfg.cookieSecure) parts.push('Secure');
  if (cfg.cookieDomain) parts.push(`Domain=${cfg.cookieDomain}`);
  return parts.join('; ');
}
export const sessionCookie = (cfg, token) => cookieString(cfg, token, cfg.sessionTtlHours * 3600);
export const clearedCookie = (cfg) => cookieString(cfg, '', 0);

// CORS for credentialed calls from the Main Platform. Only exact origins from APP_URL / ALLOWED_ORIGINS are echoed back.
export function applyCors(req, res) {
  const cfg = getConfig();
  const origin = req.headers.origin;
  if (!origin) return { origin: null, allowed: true };
  const allowed = cfg.allowedOrigins.has(origin);
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  res.setHeader('Vary', 'Origin');
  return { origin, allowed };
}

// Admin cookie: host-only (never sent to other subdomains), SameSite=Strict, 8 h.
export const ADMIN_COOKIE = 'dekmns_admin';
export function adminCookie(cfg, token, maxAgeSeconds) {
  const parts = [`${ADMIN_COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSeconds}`];
  if (cfg.cookieSecure) parts.push('Secure');
  return parts.join('; ');
}
