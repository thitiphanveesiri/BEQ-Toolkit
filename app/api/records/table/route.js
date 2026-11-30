import { route } from '../../../../lib/api.js';
import { getCustomAliases, getOptions, listMedia, listRecords, listUsers } from '../../../../lib/db.js';
import { BUILTIN_ALIASES } from '../../../../lib/aliases.js';
import { bkk } from '../../../../lib/dataio.js';
import { teamOptions } from '../../../../lib/records.js';
import { ownedOpds } from '../../../../lib/scope.js';

// ข้อมูลเคสทั้งหมดเป็นตาราง (สำหรับหน้าตรวจสอบ/แก้ไขข้อมูล) — แพทย์เห็นเฉพาะเคสที่ตัวเองดูแล เหมือนหน้าข้อมูลคนไข้
export const GET = route({ perm: 'editData' }, async ({ user }) => {
  const owned = await ownedOpds(user);
  const [records, users, media, options, custom, t0, t1] = await Promise.all([listRecords(), listUsers(), listMedia(), getOptions(), getCustomAliases(), teamOptions('day0'), teamOptions('case')]);
  const uname = new Map(users.map((u) => [u.id, u.name])), files = new Map();
  for (const m of media) if (m.status === 'ready') files.set(m.recordId, (files.get(m.recordId) || 0) + 1);
  const rows = records.filter((r) => !owned || owned.has(r.opd)).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).map((r) => ({
    id: r.id, formType: r.formType, opd: r.opd, name: r.name, hairMethod: r.hairMethod, area: r.area, tool: r.tool, inj: r.inj, ct: r.ct,
    plant: r.formType === 'day0' ? r.date : r.plantDate, visit: r.formType === 'case' ? r.date : '',
    cell: r.cell, doc: r.doc, ph: r.ph, ck: r.ck, gender: r.gender, age: r.age, nat: r.nat, round: r.round, period: r.visitPeriod, seeDoctor: r.seeDoctor, note: r.note,
    sent: bkk(r.createdAt).slice(0, 16), by: uname.get(r.createdBy) || '', source: String(r.requestId || '').startsWith('IMP-') ? 'import' : 'form', files: files.get(r.id) || 0,
  }));
  const team = Object.fromEntries(['tCell', 'tDoc', 'tPh', 'tCk'].map((k) => [k, [...new Set([...(t0[k] || []), ...(t1[k] || [])])]]));
  return { rows, options, team, aliases: { builtin: BUILTIN_ALIASES, custom } };
});
