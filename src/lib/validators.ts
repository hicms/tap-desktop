export const PHONE_RE = /^1[3-9]\d{9}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type Channel = 'sms' | 'email';

export function validateAccount(channel: Channel, v: string): string | null {
  const t = v.trim();
  if (!t) return channel === 'sms' ? '请输入手机号' : '请输入邮箱';
  if (channel === 'sms' && !PHONE_RE.test(t)) return '请输入正确的 11 位手机号';
  if (channel === 'email' && !EMAIL_RE.test(t)) return '请输入正确的邮箱地址';
  return null;
}

/** Password login accepts either a phone number or an email address. */
export function validateAnyAccount(v: string): string | null {
  const t = v.trim();
  if (!t) return '请输入手机号或邮箱';
  if (!PHONE_RE.test(t) && !EMAIL_RE.test(t)) return '请输入正确的手机号或邮箱';
  return null;
}

export const validateCode = (v: string) => (!v.trim() ? '请输入验证码' : !/^\d{4,8}$/.test(v.trim()) ? '验证码为 6 位数字' : null);

export function validateNewPassword(v: string): string | null {
  if (!v) return '请输入密码';
  if (v.length < 6) return '密码至少 6 位';
  if (v.length > 32) return '密码最多 32 位';
  return null;
}
