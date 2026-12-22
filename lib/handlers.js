import { query } from './db.js';
import { getConfig } from './config.js';
import { HttpError, send, readJson, clientIp, parseCookies, sessionCookie, clearedCookie, applyCors } from './http.js';
import { newToken, hashToken, TOKEN_RE, hashPassword, verifyPassword, dummyVerify } from './crypto.js';
import { parseSchoolEmail, checkPassword } from './validate.js';
import { sendEmail, buildEmail } from './email.js';

export const one = async (text, params) => (await query(text, params))[0];

export async function rateLimit(key, windowSeconds, max) {
  const r = await one('SELECT * FROM auth_rate_limit($1, $2, $3)', [key, windowSeconds, max]);
  if (!r.r_allowed) throw new HttpError(429, 'rate_limited', { retryAfter: r.r_retry_after });
}

// Email work must not slow down (and thereby reveal) the eligible path: on Vercel it runs after the response is sent.
async function background(promise) {
  if (process.env.VERCEL) { const { waitUntil } = await import('@vercel/functions'); waitUntil(promise); } else await promise;
}

async function deliver(cfg, kind, row, token) {
  const mail = buildEmail(cfg, kind, row, token);
  const out = await sendEmail(cfg, { to: row.r_email, ...mail, idempotencyKey: row.r_token_id || undefined });
  if (!out.ok) console.error(`[email] ${kind} failed: ${out.error}`);          // no token / address in logs
  if (row.r_token_id) await query('SELECT auth_mark_email($1, $2, $3)', [row.r_token_id, out.ok, out.ok ? null : out.error]).catch(() => {});
}

const effective = (r) => ({
  status: r.r_platform_status,
  access: r.r_platform_status === 'launched' && r.r_access_status === 'granted' && ['verified', 'active'].includes(r.r_account_status) ? 'granted' : 'restricted',
});
const userView = (r) => ({ id: r.r_user_id, email: r.r_email, displayName: r.r_display_name, accountStatus: r.r_account_status });

export async function currentSession(req, cfg) {
  const token = parseCookies(req)[cfg.cookieName];
  if (!token || !TOKEN_RE.test(token)) return null;
  return (await one('SELECT * FROM auth_get_session($1, $2)', [hashToken(token), cfg.sessionIdleHours])) || null;
}

// ---------------------------------------------------------------- handlers (all return the JSON body; throw HttpError for errors)
export const actions = {
  // STEP 1-7. Same answer for unknown / eligible / already-registered so the form cannot be used to enumerate students.
  async register(req, res, cfg) {
    const body = await readJson(req);
    const id = parseSchoolEmail(body.email);
    if (!id) throw new HttpError(400, 'invalid_email');
    const ip = clientIp(req);
    await rateLimit(`register:ip:${ip}`, 900, 10);
    await rateLimit(`register:sid:${id.studentId}`, 3600, 3);   // also stops mailbox flooding of one student
    const token = newToken();
    const row = await one('SELECT * FROM auth_request_registration($1, $2, $3)', [id.studentId, hashToken(token), cfg.tokenTtlMinutes]);
    if (row.r_outcome === 'eligible') await background(deliver(cfg, 'verify', row, token));
    else if (row.r_outcome === 'exists') await background(deliver(cfg, 'exists', row, token));
    return [202, { ok: true }];
  },

  // STEP 9-14
  async 'complete-registration'(req, res, cfg) {
    const body = await readJson(req);
    await rateLimit(`complete:ip:${clientIp(req)}`, 900, 20);
    if (typeof body.token !== 'string' || !TOKEN_RE.test(body.token)) throw new HttpError(400, 'invalid_token');
    const weak = checkPassword(body.password);
    if (weak) throw new HttpError(422, 'weak_password', { message: weak });
    const r = await one('SELECT * FROM auth_complete_registration($1, $2)', [hashToken(body.token), await hashPassword(body.password)]);
    if (r.r_outcome !== 'ok') throw new HttpError(400, 'invalid_token');
    return [200, { ok: true }];
  },

  async 'forgot-password'(req, res, cfg) {
    const body = await readJson(req);
    const id = parseSchoolEmail(body.email);
    if (!id) throw new HttpError(400, 'invalid_email');
    await rateLimit(`forgot:ip:${clientIp(req)}`, 900, 10);
    await rateLimit(`forgot:sid:${id.studentId}`, 3600, 3);
    const token = newToken();
    const row = await one('SELECT * FROM auth_request_reset($1, $2, $3)', [id.email, hashToken(token), cfg.tokenTtlMinutes]);
    if (row.r_outcome === 'eligible') await background(deliver(cfg, 'reset', row, token));
    return [202, { ok: true }];
  },

  async 'reset-password'(req, res, cfg) {
    const body = await readJson(req);
    await rateLimit(`reset:ip:${clientIp(req)}`, 900, 20);
    if (typeof body.token !== 'string' || !TOKEN_RE.test(body.token)) throw new HttpError(400, 'invalid_token');
    const weak = checkPassword(body.password);
    if (weak) throw new HttpError(422, 'weak_password', { message: weak });
    const r = await one('SELECT * FROM auth_reset_password($1, $2)', [hashToken(body.token), await hashPassword(body.password)]);
    if (r.r_outcome !== 'ok') throw new HttpError(400, 'invalid_token');
    return [200, { ok: true }];
  },

  async login(req, res, cfg) {
    const body = await readJson(req);
    const ip = clientIp(req);
    await rateLimit(`login:ip:${ip}`, 900, 30);
    const id = parseSchoolEmail(body.email);
    const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
    if (id) await rateLimit(`login:sid:${id.studentId}`, 900, 8);
    const acct = id ? await one('SELECT * FROM auth_get_login($1)', [id.email]) : null;
    const ok = acct ? await verifyPassword(password, acct.r_password_hash) : await dummyVerify(password);
    if (!ok) throw new HttpError(401, 'invalid_credentials');
    if (!['verified', 'active'].includes(acct.r_account_status)) throw new HttpError(403, 'account_unavailable');
    const token = newToken();
    await one('SELECT * FROM auth_create_session($1, $2, $3, $4, $5)',
      [acct.r_user_id, hashToken(token), ip, String(req.headers['user-agent'] || ''), cfg.sessionTtlHours]);
    return [200, { ok: true }, { 'Set-Cookie': sessionCookie(cfg, token) }];
  },

  async logout(req, res, cfg) {
    const token = parseCookies(req)[cfg.cookieName];
    if (token && TOKEN_RE.test(token)) await query('SELECT auth_revoke_session($1)', [hashToken(token)]);
    return [200, { ok: true }, { 'Set-Cookie': clearedCookie(cfg) }];
  },

  // Called by the Main Platform (browser with credentials, or its server forwarding the cookie).
  async session(req, res, cfg) {
    const r = await currentSession(req, cfg);
    if (!r) return [200, { authenticated: false }];
    return [200, { authenticated: true, user: userView(r), platform: effective(r) }];
  },

  async me(req, res, cfg) {
    const r = await currentSession(req, cfg);
    if (!r) throw new HttpError(401, 'unauthenticated');
    return [200, {
      user: userView(r), platform: effective(r),
      student: { studentId: r.r_student_id, title: r.r_title, fullName: r.r_full_name, grade: r.r_grade, classroom: r.r_classroom, studentNumber: r.r_student_number },
    }];
  },

  // Safe to expose: booleans only. Lets you confirm a deployment is wired up before telling students.
  async health(req, res, cfg) {
    let db = false, dbReason;
    try { db = !!(await one('SELECT 1 AS ok', []))?.ok; }
    catch (e) {                       // coarse, non-secret category only (never the message, host or password)
      const m = `${e?.code ?? ''} ${e?.message ?? ''} ${e?.cause?.message ?? ''}`.toLowerCase();
      dbReason = !process.env.DATABASE_URL ? 'url_missing'
        : /invalid url|connection string|invalid connection/.test(m) ? 'url_format'
        : /28p01|28000|password authentication|authentication failed|role .* does not exist/.test(m) ? 'login_failed'
        : /42501|permission denied/.test(m) ? 'no_permission'
        : /fetch failed|enotfound|econnrefused|etimedout|timeout|network/.test(m) ? 'unreachable'
        : 'other';
    }
    return [200, { ok: db, db, ...(db ? {} : { dbReason }), emailConfigured: !!(cfg.resendApiKey && cfg.emailFrom) }];
  },
};

const METHODS = { session: 'GET', me: 'GET', health: 'GET' };   // everything else is POST
const COOKIE_PROTECTED = new Set(['logout', 'login']);

export async function route(req, res) {
  try {
    const cfg = getConfig();
    const action = String(req.query?.action ?? new URL(req.url, 'http://x').pathname.split('/').pop());
    const fn = Object.hasOwn(actions, action) ? actions[action] : null;
    const cors = applyCors(req, res);
    if (req.method === 'OPTIONS') return send(res, cors.allowed ? 204 : 403, {});
    if (!fn) throw new HttpError(404, 'not_found');
    if (req.method !== (METHODS[action] || 'POST')) throw new HttpError(405, 'method_not_allowed');
    if (!cors.allowed) throw new HttpError(403, 'origin_not_allowed');    // browser calls from unknown sites are refused
    if (COOKIE_PROTECTED.has(action) && !cors.origin && req.headers['sec-fetch-site'] === 'cross-site') throw new HttpError(403, 'origin_not_allowed');
    const [status, body, headers] = await fn(req, res, cfg);
    return send(res, status, body, headers);
  } catch (e) {
    if (e instanceof HttpError) {
      const headers = e.status === 429 ? { 'Retry-After': String(e.extra?.retryAfter ?? 60) } : e.status === 405 ? { Allow: 'GET, POST, OPTIONS' } : {};
      return send(res, e.status, { error: e.code, ...(e.extra?.message ? { message: e.extra.message } : {}) }, headers);
    }
    console.error('[api] unhandled:', e?.message || e);           // never log request bodies, tokens or passwords
    return send(res, 500, { error: 'server_error' });
  }
}
