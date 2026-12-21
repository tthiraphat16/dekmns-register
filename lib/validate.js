// Server-side validation. The browser checks are only UX.
const SCHOOL_EMAIL_RE = /^(\d{5})@mns\.ac\.th$/;

export function parseSchoolEmail(raw) {
  if (typeof raw !== 'string' || raw.length > 64) return null;
  const email = raw.normalize('NFKC').trim().toLowerCase();
  const m = SCHOOL_EMAIL_RE.exec(email);
  return m ? { email, studentId: m[1] } : null;
}

const COMMON = new Set(['password', 'password1', '1234567890', '12345678910', 'qwertyuiop', 'qwerty12345', '0123456789', 'iloveyou123',
  'passw0rd123', 'abc1234567', 'abcd123456', 'password123', 'admin12345', 'dekmns12345', 'dekmns1234', 'mns1234567', 'sasadmin123']);

// Returns null when OK, otherwise a Thai message that is safe to show to the user.
export function checkPassword(pw) {
  if (typeof pw !== 'string') return 'รหัสผ่านไม่ถูกต้อง';
  if (pw.length < 10) return 'รหัสผ่านต้องมีอย่างน้อย 10 ตัวอักษร';
  if (pw.length > 128) return 'รหัสผ่านต้องไม่เกิน 128 ตัวอักษร';
  if (!/[A-Za-z\u0E00-\u0E7F]/.test(pw) || !/\d/.test(pw)) return 'รหัสผ่านต้องมีทั้งตัวอักษรและตัวเลข';
  const lower = pw.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(pw) || /^\d+$/.test(pw)) return 'รหัสผ่านนี้คาดเดาง่ายเกินไป กรุณาใช้รหัสผ่านอื่น';
  return null;
}
