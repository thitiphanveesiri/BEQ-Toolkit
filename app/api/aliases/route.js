import { route, audit } from '../../../lib/api.js';
import { getCustomAliases, setCustomAliases } from '../../../lib/db.js';
import { ALIAS_GROUPS, BUILTIN_ALIASES, cleanCustomAliases } from '../../../lib/aliases.js';
import { AppError } from '../../../lib/errors.js';

// ตารางคำเก่า→คำปัจจุบัน: ดู (ผู้แก้ไขข้อมูลได้) · แก้ไข (ผู้ดูแลระบบ) — ค่าตั้งต้นในโค้ดแก้ไม่ได้ แต่ใส่คำเดียวกันในตารางที่ตั้งเองเพื่อทับได้
export const GET = route({ perm: 'editData' }, async () => ({ groups: ALIAS_GROUPS, builtin: BUILTIN_ALIASES, custom: await getCustomAliases() }));

export const PUT = route({ perm: 'manage' }, async ({ req, user, body }) => {
  let custom;
  try { custom = cleanCustomAliases(body?.custom); } catch (e) { throw new AppError(400, e.message); }
  await setCustomAliases(custom);
  audit(req, user, 'aliases_update', 'aliases', `${Object.values(custom).reduce((n, l) => n + l.length, 0)} คู่`);
  return { custom };
});
