// สิทธิ์ตามบทบาท (ใช้ทั้งฝั่ง server และ client — ฝั่ง server เป็นตัวบังคับจริง)
import { TEAM_ROLES } from './fields.js';
export const ROLES = {
  admin: 'ผู้ดูแลระบบ',
  doctor: 'แพทย์',
  doctor_lead: 'หัวหน้าแพทย์',
  bt: 'BT (ผู้ช่วยแพทย์/ถ่ายภาพ)',
  sales: 'เซลล์',
  sales_lead: 'หัวหน้าเซลล์',
  checker: 'ผู้ตรวจ',
  hr: 'HR',
};

const MATRIX = {
  fillForm: ['admin', 'bt', 'sales', 'sales_lead'], // กรอกและส่งฟอร์ม (สิทธิ์รวม — ใช้ตรวจว่ามีฟอร์มใดฟอร์มหนึ่งให้กรอกหรือไม่)
  fillCase: ['admin', 'bt', 'sales'], // ฟอร์มคนไข้ติดตามผล Follow-Up (F/U) — BT และเซลล์กรอกได้
  fillDay0: ['admin', 'bt', 'sales', 'sales_lead'], // ฟอร์มคนไข้เข้ารับบริการ (DAY 0) — BT และเซลล์กรอกได้
  upload: ['admin', 'bt'], // อัปโหลดรูป/วิดีโอ
  viewDay0: ['admin', 'bt'], // ดูข้อมูล Day 0 ของ HN ที่กำลังกรอก F/U
  viewFollowups: ['sales'], // ดู F/U ของคนไข้ที่ assigned กับเซลล์คนนี้
  viewImages: ['admin', 'doctor', 'doctor_lead', 'checker', 'hr'], // ดูรูป/วิดีโอและข้อมูลคนไข้
  viewStats: ['admin', 'doctor_lead', 'sales_lead'], // ดูรายงาน Dashboard
  editData: ['admin', 'doctor', 'doctor_lead'], // แก้ไขข้อมูลคนไข้จากหน้าข้อมูลคนไข้ (แพทย์เห็น/แก้ได้เฉพาะเคสที่ตัวเองดูแล)
  // ข้อมูลทั้งตารางมีข้อมูลระบุตัวคนไข้ — เมนูต่อไปนี้เห็นและใช้ได้เฉพาะผู้ดูแลระบบ (ไม่อยู่ใน OVERRIDABLE จึงปรับรายบัญชีให้คนอื่นไม่ได้)
  exportData: ['admin'], // ส่งออกข้อมูลเคสทั้งหมดเป็น CSV/Excel
  importData: ['admin'], // นำเข้าข้อมูลเคสจากไฟล์ CSV/Excel
  reviewData: ['admin'], // หน้าตรวจสอบ/แก้ไขข้อมูลเป็นตาราง + ตารางคำเก่า→ใหม่ (แยกจาก editData ที่แพทย์ใช้แก้ข้อมูลคนไข้รายคน)
  manage: ['admin'], // จัดการผู้ใช้ ฟอร์ม และตั้งค่า
};

// ผู้ดูแลปรับสิทธิ์รายบัญชีได้ 4 ข้อ (นอกเหนือจากบทบาท) เก็บในคอลัมน์ perms ของชีต Users เช่น "upload:1,viewStats:0"
// 1 = อนุญาตเพิ่ม, 0 = ไม่อนุญาต, ไม่มี = ตามบทบาท  (สิทธิ์ของ admin ปรับลดไม่ได้)
// คำนำหน้าของแพทย์ที่แสดงหน้าชื่อในรายการเลือก (ค่าว่าง = นายแพทย์)
export const DOC_TITLES = ['นายแพทย์', 'แพทย์หญิง'];
export const cleanTitle = (t) => (DOC_TITLES.includes(t) ? t : '');
export const OVERRIDABLE = ['viewImages', 'upload', 'viewStats', 'editData'];
export const parseOverrides = (s) => Object.fromEntries(String(s || '').split(',').map((x) => x.trim().split(':')).filter(([k, v]) => OVERRIDABLE.includes(k) && (v === '1' || v === '0')).map(([k, v]) => [k, v === '1']));
// ปรับรายบัญชีว่าให้ปรากฏในรายชื่อช่องทีมไหน (เก็บในคอลัมน์ perms เดียวกัน เช่น "team_tDoc:0,team_tCk:1")
export const TEAM_KEYS = ['tCell', 'tDoc', 'tPh', 'tCk'];
export const parseTeams = (s) => Object.fromEntries(String(s || '').split(',').map((x) => x.trim().split(':')).filter(([k, v]) => k.startsWith('team_') && TEAM_KEYS.includes(k.slice(5)) && (v === '1' || v === '0')).map(([k, v]) => [k.slice(5), v === '1']));
export const inTeam = (u, group, formType) => {
  const override = parseTeams(u.perms)[group];
  if (typeof override === 'boolean') return override;
  const roles = TEAM_ROLES[group];
  return (Array.isArray(roles) ? roles : roles[formType] || []).includes(u.role);
};
export const serializeTeams = (t) => TEAM_KEYS.filter((k) => typeof t?.[k] === 'boolean').map((k) => `team_${k}:${t[k] ? 1 : 0}`).join(',');
export const serializePerms = (o, t, role) => [role === 'admin' ? '' : serializeOverrides(o), serializeTeams(t)].filter(Boolean).join(',');
export const serializeOverrides = (o) => OVERRIDABLE.filter((k) => typeof o?.[k] === 'boolean').map((k) => `${k}:${o[k] ? 1 : 0}`).join(',');

// subject = ชื่อบทบาท (string) หรือผู้ใช้ {role, perms}
export function can(subject, perm) {
  const role = typeof subject === 'string' ? subject : subject?.role;
  if (role === 'admin') return !!MATRIX[perm]?.includes('admin');
  const ov = typeof subject === 'string' ? {} : parseOverrides(subject?.perms);
  if (perm in ov) return ov[perm];
  return !!MATRIX[perm]?.includes(role);
}
// สิทธิ์กรอกฟอร์มตามชนิดฟอร์ม: case = F/U, day0 = Day 0
export const canFill = (subject, formType) => can(subject, formType === 'day0' ? 'fillDay0' : formType === 'case' ? 'fillCase' : '__none__');
export const permsOf = (subject) => Object.fromEntries(Object.keys(MATRIX).map((p) => [p, can(subject, p)]));
// ค้นหา/เปิดข้อมูลคนไข้ได้เฉพาะผู้ที่มีสิทธิ์ดูรูป (หลัก least-privilege: เซลล์/BT ไม่ต้องเห็นข้อมูลคนไข้ย้อนหลัง)
export const canSearch = (subject) => can(subject, 'viewImages');
