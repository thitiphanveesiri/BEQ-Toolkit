import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, can, permsOf, OVERRIDABLE } from '../lib/roles.js';

const ADMIN_ONLY = ['exportData', 'importData', 'reviewData'];

test('นำเข้า/ส่งออก และตรวจสอบ/แก้ไขข้อมูล: เฉพาะผู้ดูแลระบบ', () => {
  for (const p of ADMIN_ONLY) assert.equal(can('admin', p), true, p);
  for (const role of Object.keys(ROLES).filter((r) => r !== 'admin')) for (const p of ADMIN_ONLY) assert.equal(can(role, p), false, `${role} ไม่ควรมี ${p}`);
});

test('ปรับสิทธิ์รายบัญชี (perms ในชีต Users) ให้บทบาทอื่นเข้าเมนูเหล่านี้ไม่ได้ — แม้ให้ editData/viewStats เพิ่ม', () => {
  assert.ok(!OVERRIDABLE.some((p) => ADMIN_ONLY.includes(p)));
  const user = (role) => ({ role, perms: 'editData:1,viewStats:1,viewImages:1,upload:1,exportData:1,importData:1,reviewData:1,manage:1' });
  for (const role of Object.keys(ROLES).filter((r) => r !== 'admin')) for (const p of [...ADMIN_ONLY, 'manage']) assert.equal(can(user(role), p), false, `${role} + override ไม่ควรมี ${p}`);
});

test('แพทย์ยังแก้ข้อมูลคนไข้รายคนได้ (editData) — ไม่กระทบจากการจำกัดเมนูตาราง', () => {
  assert.equal(can('doctor', 'editData'), true); assert.equal(can('doctor_lead', 'editData'), true);
  assert.deepEqual(Object.fromEntries(ADMIN_ONLY.map((p) => [p, permsOf('doctor_lead')[p]])), { exportData: false, importData: false, reviewData: false });
  assert.deepEqual(Object.fromEntries(ADMIN_ONLY.map((p) => [p, permsOf('admin')[p]])), { exportData: true, importData: true, reviewData: true });
});
