// DEKMNS transactional email templates (server-side only).
// Usage: const { subject, html, text } = renderEmail('verify', { actionUrl, logoUrl });
//        await resend.emails.send({ from: process.env.EMAIL_FROM, to, subject, html, text });
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const layout = readFileSync(fileURLToPath(new URL('./email-layout.html', import.meta.url)), 'utf8');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const TEMPLATES = {
  // Registration verification → leads to initial password setup.
  verify: {
    subject: 'ยืนยันอีเมลและตั้งรหัสผ่าน — DEKMNS',
    preheader: 'อีกขั้นเดียวในการสร้างบัญชี DEKMNS ของคุณ',
    eyebrow: 'CREATE YOUR ACCOUNT',
    heading: 'ยืนยันอีเมลของคุณ',
    intro: 'อีเมลฉบับนี้คือลิงก์สมัครสมาชิก DEKMNS Account ซึ่งเป็นบัญชีเดียวที่ใช้ได้กับทุกบริการของ DEKMNS กดปุ่มด้านล่างเพื่อยืนยันอีเมลโรงเรียนและตั้งรหัสผ่าน เมื่อแพลตฟอร์มเปิดตัวอย่างเป็นทางการ คุณจะเข้าสู่ระบบด้วยบัญชีนี้ได้ทันที โดยไม่ต้องสมัครใหม่ ลิงก์นี้สร้างขึ้นสำหรับคุณเท่านั้น กรุณาอย่าส่งต่อให้ผู้อื่น',
    actionLabel: 'ยืนยันและตั้งรหัสผ่าน',
    expiryNotice: 'ลิงก์นี้มีอายุ 30 นาที และใช้ได้เพียงครั้งเดียว',
    safetyNote: 'หากคุณไม่ได้ลงทะเบียน DEKMNS สามารถเพิกเฉยต่ออีเมลนี้ได้ ไม่มีบัญชีใดถูกสร้างขึ้น',
  },
  // Someone (maybe the student, maybe not) tried to register an email that already has an account.
  // We say so privately by email instead of telling the website visitor, so the form cannot be used to look up who is registered.
  exists: {
    subject: 'คุณมีบัญชี DEKMNS แล้ว',
    preheader: 'มีคำขอสมัครสมาชิกด้วยอีเมลนี้ แต่คุณมีบัญชีอยู่แล้ว',
    eyebrow: 'ALREADY REGISTERED',
    heading: 'คุณมีบัญชี DEKMNS แล้ว',
    intro: 'เราได้รับคำขอสมัครสมาชิก DEKMNS Account ด้วยอีเมลนี้ แต่อีเมลนี้มีบัญชีอยู่แล้ว ไม่ต้องสมัครซ้ำ เมื่อแพลตฟอร์มเปิดตัวอย่างเป็นทางการ คุณเข้าสู่ระบบด้วยบัญชีเดิมได้ทันที หากลืมรหัสผ่าน กดปุ่มด้านล่างเพื่อตั้งรหัสผ่านใหม่',
    actionLabel: 'ลืมรหัสผ่าน',
    noticeIcon: 'ℹ️',
    expiryNotice: 'ไม่มีอะไรเปลี่ยนแปลงกับบัญชีของคุณ และไม่มีการสร้างบัญชีใหม่',
    safetyNote: 'หากคุณไม่ได้เป็นผู้ส่งคำขอนี้ สามารถเพิกเฉยต่ออีเมลนี้ได้',
  },
  // Password reset — uses a separate token type, never the setup token.
  reset: {
    subject: 'รีเซ็ตรหัสผ่าน — DEKMNS',
    preheader: 'มีคำขอรีเซ็ตรหัสผ่านสำหรับบัญชี DEKMNS ของคุณ',
    eyebrow: 'PASSWORD RESET',
    heading: 'รีเซ็ตรหัสผ่านของคุณ',
    intro: 'เราได้รับคำขอรีเซ็ตรหัสผ่านสำหรับบัญชี DEKMNS Account ที่ใช้อีเมลนี้ กดปุ่มด้านล่างเพื่อตั้งรหัสผ่านใหม่ ลิงก์นี้สร้างขึ้นสำหรับคุณเท่านั้น กรุณาอย่าส่งต่อให้ผู้อื่น',
    actionLabel: 'ตั้งรหัสผ่านใหม่',
    expiryNotice: 'ลิงก์นี้มีอายุ 30 นาที และใช้ได้เพียงครั้งเดียว เมื่อเปลี่ยนรหัสผ่านแล้ว ทุกเซสชันจะถูกออกจากระบบ',
    safetyNote: 'หากคุณไม่ได้ขอรีเซ็ตรหัสผ่าน สามารถเพิกเฉยต่ออีเมลนี้ได้ รหัสผ่านเดิมของคุณยังคงใช้งานได้ตามปกติ',
  },
};

// firstName: first name only (no title/surname); grade 1-6; classroom number. Values come from the `students` row.
export function renderEmail(kind, { actionUrl, logoUrl, firstName, grade, classroom, appUrl = 'https://register.dekmns.com' }) {
  const t = TEMPLATES[kind];
  if (!t) throw new Error(`Unknown email template: ${kind}`);
  const greeting = firstName && grade && classroom ? `สวัสดีคุณ${firstName} ชั้น ม.${grade}/${classroom}` : 'สวัสดี';
  const vars = { noticeIcon: '⏱', ...t, actionUrl, logoUrl, greeting, appUrl };
  const html = layout.replace(/\{\{(\w+)\}\}/g, (_, k) => esc(vars[k] ?? ''));
  const text = `${greeting}\n\n${t.heading}\n\n${t.intro}\n\n${actionUrl}\n\n${t.expiryNotice}\n\n${t.safetyNote}\nDEKMNS จะไม่ขอรหัสผ่านของคุณทางอีเมล\n\n— DEKMNS Account Register · YOUR SCHOOL. YOUR SPACE.\nนโยบายความเป็นส่วนตัว: ${appUrl}/privacy · ข้อกำหนดการใช้งาน: ${appUrl}/terms · support@dekmns.com\nCopyright DEKMNS © 2026 · FAKBOKMNS GROUP (ฝากบอกม.น.ศ.) สงวนลิขสิทธิ์`;
  return { subject: t.subject, html, text };
}
