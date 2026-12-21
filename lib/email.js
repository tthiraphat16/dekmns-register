import { renderEmail } from '../emails/templates.mjs';

// Sends through Resend's REST API. Never throws: returns { ok, id | error } so the caller can record the outcome.
export async function sendEmail(cfg, { to, subject, html, text, idempotencyKey }) {
  if (!cfg.resendApiKey || !cfg.emailFrom) return { ok: false, error: 'email_not_configured' };
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.resendApiKey}`,
        'Content-Type': 'application/json',
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: JSON.stringify({ from: cfg.emailFrom, to: [to], subject, html, text }),
    });
    if (!res.ok) return { ok: false, error: `resend_${res.status}:${(await res.text().catch(() => '')).slice(0, 200)}` };
    const data = await res.json().catch(() => ({}));
    return { ok: true, id: data.id };
  } catch (e) {
    return { ok: false, error: `network:${e?.message || 'unknown'}`.slice(0, 200) };
  }
}

export const firstName = (fullName) => String(fullName || '').trim().split(/\s+/)[0] || '';

export function buildEmail(cfg, kind, row, token) {
  const base = { logoUrl: cfg.logoUrl, appUrl: cfg.appUrl, firstName: firstName(row.r_full_name), grade: row.r_grade, classroom: row.r_classroom };
  const actionUrl = kind === 'verify' ? `${cfg.appUrl}/set-password?token=${token}`
    : kind === 'reset' ? `${cfg.appUrl}/reset-password?token=${token}`
    : `${cfg.appUrl}/forgot-password`;
  return renderEmail(kind, { ...base, actionUrl });
}
