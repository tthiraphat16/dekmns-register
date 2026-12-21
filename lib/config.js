// Reads configuration lazily (per request) so tests and Vercel previews can change env freely.
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes)$/i.test(v));
const trimSlash = (s) => s.replace(/\/+$/, '');

export function getConfig(env = process.env) {
  const appUrl = trimSlash(env.APP_URL || 'http://localhost:3000');
  const extra = (env.ALLOWED_ORIGINS || '').split(',').map((s) => trimSlash(s.trim())).filter(Boolean);
  return {
    appUrl,
    apiBaseUrl: trimSlash(env.API_BASE_URL || appUrl),
    resendApiKey: env.RESEND_API_KEY || '',
    emailFrom: env.EMAIL_FROM || '',
    logoUrl: env.EMAIL_LOGO_URL || `${appUrl}/logo.png`,
    cookieName: env.SESSION_COOKIE_NAME || 'dekmns_session',
    cookieDomain: env.COOKIE_DOMAIN || '',
    cookieSecure: bool(env.COOKIE_SECURE, true),
    allowedOrigins: new Set([appUrl, ...extra]),
    tokenTtlMinutes: Number(env.TOKEN_TTL_MINUTES || 30),
    sessionTtlHours: 24 * 30,   // absolute lifetime
    sessionIdleHours: 24 * 7,   // signed out after 7 idle days
  };
}
