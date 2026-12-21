// Admin console API. Deliberately separate from student auth: its own accounts, cookie, sessions and audit trail.
// Same-origin only (no CORS), SameSite=Strict host-only cookie, stricter rate limits, 8 h sessions that also expire after 60 idle minutes.
import { query } from './db.js';
import { getConfig } from './config.js';
import { HttpError, send, readJson, clientIp, parseCookies, adminCookie, ADMIN_COOKIE } from './http.js';
import { newToken, hashToken, TOKEN_RE, verifyPassword, dummyVerify } from './crypto.js';
import { rateLimit, one } from './handlers.js';

const TTL_HOURS = 8, IDLE_MINUTES = 60, PAGE_SIZE = 25;

async function currentAdmin(req) {
  const token = parseCookies(req)[ADMIN_COOKIE];
  if (!token || !TOKEN_RE.test(token)) return null;
  return (await one('SELECT * FROM admin_get_session($1, $2)', [hashToken(token), IDLE_MINUTES])) || null;
}

const intOrNull = (v, min, max) => { const n = Number.parseInt(v, 10); return Number.isInteger(n) && n >= min && n <= max ? n : null; };

const actions = {
  async login(req, res, cfg) {
    const body = await readJson(req);
    const ip = clientIp(req);
    const email = typeof body.email === 'string' ? body.email.normalize('NFKC').trim().toLowerCase().slice(0, 254) : '';
    const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
    await rateLimit(`admin:login:ip:${ip}`, 900, 10);
    await rateLimit(`admin:login:acct:${hashToken(email).slice(0, 32)}`, 900, 5);
    const acct = email ? await one('SELECT * FROM admin_get_login($1)', [email]) : null;
    const ok = acct ? await verifyPassword(password, acct.r_password_hash) : await dummyVerify(password);
    if (!ok || !acct.r_is_active) {
      await query('SELECT admin_log($1, $2, $3, $4)', [null, 'login_failed', email, ip]).catch(() => {});
      throw new HttpError(401, 'invalid_credentials');
    }
    const token = newToken();
    await query('SELECT admin_create_session($1, $2, $3, $4, $5)', [acct.r_admin_id, hashToken(token), ip, String(req.headers['user-agent'] || ''), TTL_HOURS]);
    await query('SELECT admin_log($1, $2, $3, $4)', [acct.r_admin_id, 'login', null, ip]).catch(() => {});
    return [200, { ok: true }, { 'Set-Cookie': adminCookie(cfg, token, TTL_HOURS * 3600) }];
  },

  async logout(req, res, cfg) {
    const token = parseCookies(req)[ADMIN_COOKIE];
    if (token && TOKEN_RE.test(token)) await query('SELECT admin_revoke_session($1)', [hashToken(token)]);
    return [200, { ok: true }, { 'Set-Cookie': adminCookie(cfg, '', 0) }];
  },

  async me(req, res, cfg, admin) { return [200, { email: admin.r_email }]; },

  async stats(req, res, cfg, admin) {
    const { stats } = await one('SELECT admin_stats() AS stats', []);
    const t = stats.totals;
    return [200, { ...stats, percent: t.students ? Math.round((t.registered / t.students) * 1000) / 10 : 0 }];
  },

  async students(req, res, cfg, admin) {
    const q = new URL(req.url, 'http://x').searchParams;
    const status = ['registered', 'pending'].includes(q.get('status')) ? q.get('status') : 'all';
    const search = String(q.get('q') || '').normalize('NFKC').trim().slice(0, 60);
    const grade = intOrNull(q.get('grade'), 1, 6), classroom = intOrNull(q.get('classroom'), 1, 30);
    const sort = q.get('sort') === 'recent' ? 'recent' : 'class';
    const page = intOrNull(q.get('page'), 1, 1000) ?? 1;
    const rows = await query('SELECT * FROM admin_list_students($1, $2, $3, $4, $5, $6, $7)',
      [status, search, grade, classroom, sort, PAGE_SIZE, (page - 1) * PAGE_SIZE]);
    if (page === 1 && (search || grade || classroom || status !== 'all')) {      // audit who searched the roster
      const detail = JSON.stringify({ status, q: search ? '*' : '', grade, classroom });
      await query('SELECT admin_log($1, $2, $3, $4)', [admin.r_admin_id, 'view_students', detail, clientIp(req)]).catch(() => {});
    }
    return [200, {
      total: rows.length ? Number(rows[0].r_total) : 0, page, pageSize: PAGE_SIZE,
      rows: rows.map((r) => ({ studentId: r.r_student_id, title: r.r_title, fullName: r.r_full_name, grade: r.r_grade, classroom: r.r_classroom,
        number: r.r_student_number, registered: r.r_registered, registeredAt: r.r_registered_at })),
    }];
  },
};

const METHODS = { login: 'POST', logout: 'POST', me: 'GET', stats: 'GET', students: 'GET' };
const PUBLIC = new Set(['login', 'logout']);

export async function adminRoute(req, res) {
  try {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const cfg = getConfig();
    const action = String(req.query?.action ?? new URL(req.url, 'http://x').pathname.split('/').pop());
    if (!Object.hasOwn(actions, action)) throw new HttpError(404, 'not_found');
    if (req.method !== METHODS[action]) throw new HttpError(405, 'method_not_allowed');
    const origin = req.headers.origin;
    if (origin && origin !== cfg.appUrl) throw new HttpError(403, 'origin_not_allowed');      // same-origin only; no CORS headers are ever sent
    if (METHODS[action] === 'POST' && !origin && req.headers['sec-fetch-site'] === 'cross-site') throw new HttpError(403, 'origin_not_allowed');
    let admin = null;
    if (!PUBLIC.has(action)) { admin = await currentAdmin(req); if (!admin) throw new HttpError(401, 'unauthenticated'); }
    const [status, body, headers] = await actions[action](req, res, cfg, admin);
    return send(res, status, body, headers);
  } catch (e) {
    if (e instanceof HttpError) {
      const headers = e.status === 429 ? { 'Retry-After': String(e.extra?.retryAfter ?? 60) } : e.status === 405 ? { Allow: 'GET, POST' } : {};
      return send(res, e.status, { error: e.code }, headers);
    }
    console.error('[admin] unhandled:', e?.message || e);
    return send(res, 500, { error: 'server_error' });
  }
}
