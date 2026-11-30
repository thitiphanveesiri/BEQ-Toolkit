// นำเข้า/ส่งออกข้อมูลเคสเป็นตาราง (CSV / Excel) — ใช้ฝั่ง server
// คอลัมน์ 1–17 ตามที่ใช้งานจริง ส่วน "ข้อมูลเพิ่มเติม" ท้ายตารางเป็นช่องไม่บังคับ (ใส่เพื่อให้ส่งออก → แก้ → นำเข้ากลับได้ครบ ลบทิ้งได้)
import crypto from 'node:crypto';
import { GENDERS, MULTI_SEP, OPD_ERR, OPD_RE, PERIOD_RE, PROC, ROUNDS, SEE_DOCTOR, canonOpd, normLegacy, roundNo, splitMulti } from './fields.js';
import { csvUnguard } from './csv.js';
import { AppError } from './errors.js';
import { activeReservation } from './media.js';
import { recordFolderKeys } from './drive.js';
import { cellIdFromUsers } from './records.js';
import { buildAliasMap, resolveCell, resolveOne } from './aliases.js';

export const MAX_IMPORT_ROWS = 2000;
// id: รหัสภายใน · label: หัวคอลัมน์ที่ส่งออก · alias: ชื่อหัวคอลัมน์อื่นที่ยอมรับตอนนำเข้า · req: จำเป็นตอนนำเข้า · ro: ส่งออกอย่างเดียว (นำเข้าแล้วไม่สนใจ)
export const COLUMNS = [
  { id: 'sent', label: 'เวลาที่ส่ง', w: 20, alias: ['timestamp', 'ประทับเวลา', 'วันที่ส่ง'] },
  { id: 'opd', label: 'เลข OPD', w: 20, req: 1, alias: ['opd', 'hn', 'เลขhn', 'เลขopd(hn)'] },
  { id: 'name', label: 'ชื่อคนไข้', w: 28, req: 1, alias: ['ชื่อนามสกุล', 'ชื่อ-นามสกุล', 'ชื่อ'] },
  { id: 'hairMethod', label: 'ปลูกผมย้ายราก', w: 16, alias: ['วิธีการปลูก', 'วิธีปลูก'] },
  { id: 'area', label: 'บริเวณที่ทำ', w: 18, alias: ['บริเวณ'] },
  { id: 'tool', label: 'ปลูกด้วย Stem cell', w: 20, alias: ['ปลูกด้วย', 'stemcell'] },
  { id: 'inj', label: 'งานฉีดและอื่นๆ', w: 20, alias: ['งานฉีด', 'rejuvenation'] },
  { id: 'tools', label: 'ปลูกด้วย stem cell งานฉีดและอื่นๆ', legacy: 1 }, // ไฟล์เก่าที่รวมสองหมวดไว้ช่องเดียว: ยังนำเข้าได้ แต่ไม่ส่งออก
  { id: 'plant', label: 'วันที่ปลูก', w: 14, req: 1, alias: ['วันที่มาปลูก', 'วันที่มาปลูกday0', 'วันปลูก', 'วันที่ทำ', 'วันที่ทำหัตถการ', 'day0', 'วันที่day0'] },
  { id: 'ct', label: 'ประเภทเคส', w: 14 },
  { id: 'cell', label: 'เซลล์', w: 18 },
  { id: 'doc', label: 'แพทย์', w: 22, alias: ['แพทย์เจ้าของเคส'] },
  { id: 'ph', label: 'ผู้ถ่าย', w: 18, alias: ['ใครถ่าย', 'ผู้ถ่ายภาพ'] },
  { id: 'ck', label: 'ตรวจสอบโดย', w: 18, alias: ['ตรวจสอบโดยใคร', 'ผู้ตรวจสอบ'] },
  { id: 'by', label: 'ผู้ส่ง', w: 18 },
  { id: 'files', label: 'จำนวนไฟล์', w: 12, ro: 1 },
  { id: 'status', label: 'สถานะ', w: 22, ro: 1 },
  { id: 'source', label: 'ที่มา', w: 20 },
  { id: 'folder', label: 'โฟลเดอร์ภาพ', w: 40, ro: 1 },
  // ---- ข้อมูลเพิ่มเติม (ไม่บังคับ) ----
  { id: 'gender', label: 'เพศ', w: 8, extra: 1 },
  { id: 'age', label: 'อายุ', w: 8, extra: 1 },
  { id: 'nat', label: 'สัญชาติ', w: 12, extra: 1 },
  { id: 'round', label: 'ครั้งที่เข้ารับหัตถการ', w: 20, extra: 1, alias: ['ครั้งที่', 'round'] },
  { id: 'visit', label: 'วันที่เข้ามารับบริการ (F/U)', w: 24, extra: 1, alias: ['วันที่เข้ามารับบริการ', 'วันที่มาfu', 'วันที่fu', 'วันที่มาตรวจ', 'วันที่ตรวจ', 'วันที่ติดตามผล', 'วันที่followup', 'วันที่มาติดตามผล'] },
  { id: 'period', label: 'ระยะที่เข้ามาตรวจ', w: 18, extra: 1 },
  { id: 'seeDoctor', label: 'การพบแพทย์', w: 14, extra: 1 },
  { id: 'note', label: 'หมายเหตุ', w: 30, extra: 1 },
];
const OUT = COLUMNS.filter((c) => !c.legacy);
export const HEADERS = OUT.map((c) => c.label);
// ตัวทำให้หัวคอลัมน์เทียบกันได้: ตัวพิมพ์เล็ก ตัดช่องว่าง/เครื่องหมาย
const key = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, '');
const COL_KEYS = new Map(COLUMNS.flatMap((c) => [c.id, c.label, ...(c.alias || [])].map((a) => [key(a), c.id])));

export const bkk = (iso) => { const t = Date.parse(iso); return Number.isNaN(t) ? '' : new Date(t + 7 * 3600000).toISOString().replace('T', ' ').slice(0, 19); };
export const bkkDate = (iso) => bkk(iso).slice(0, 10);
// เทมเพลตแยกตามชนิดไฟล์: Day 0 ไม่มีช่องที่ใช้เฉพาะ F/U
const FU_ONLY = ['visit', 'period', 'seeDoctor'];
export const templateHeaders = (formType) => OUT.filter((c) => formType !== 'day0' || !FU_ONLY.includes(c.id)).map((c) => c.label);
const sourceOf = (r) => (String(r.requestId || '').startsWith('IMP-') ? `นำเข้า CSV (${r.formType === 'case' ? 'F/U' : 'Day 0'})` : r.formType === 'case' ? 'ฟอร์ม F/U' : 'ฟอร์ม Day 0');

/* ------------------------------ ส่งออก ------------------------------ */
export function exportTable(records, { users = [], media = [], folders = [], google = false } = {}) {
  const uname = new Map(users.map((u) => [u.id, u.name]));
  const ready = new Map(), pending = new Map();
  for (const m of media) {
    if (m.status === 'ready') ready.set(m.recordId, (ready.get(m.recordId) || 0) + 1);
    else if (activeReservation(m)) pending.set(m.recordId, (pending.get(m.recordId) || 0) + 1);
  }
  const fmap = new Map(folders.map((f) => [f.key, f.driveId]));
  const rows = [...records].sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '')).map((r) => {
    const n = ready.get(r.id) || 0, p = pending.get(r.id) || 0;
    const fid = google ? recordFolderKeys(r).map((k) => fmap.get(k)).find(Boolean) : '';
    const v = {
      sent: bkk(r.createdAt), opd: r.opd, name: r.name, hairMethod: r.hairMethod, area: r.area,
      tool: r.tool, inj: r.inj, plant: r.formType === 'day0' ? r.date : r.plantDate,
      ct: r.ct, cell: r.cell, doc: r.doc, ph: r.ph, ck: r.ck, by: uname.get(r.createdBy) || '',
      files: n, status: n ? (p ? 'มีไฟล์ (บางไฟล์ค้างอัปโหลด)' : 'มีไฟล์แล้ว') : p ? 'ไฟล์ค้างอัปโหลด' : 'ยังไม่มีไฟล์',
      source: sourceOf(r), folder: fid ? `https://drive.google.com/drive/folders/${fid}` : '',
      gender: r.gender, age: r.age, nat: r.nat, round: r.round, visit: r.formType === 'case' ? r.date : '', period: r.visitPeriod, seeDoctor: r.seeDoctor, note: r.note,
    };
    return OUT.map((c) => v[c.id] ?? '');
  });
  return { headers: HEADERS, rows, widths: OUT.map((c) => c.w) };
}

/* ------------------------------ นำเข้า ------------------------------ */
const fail = (m) => { throw new Error(m); };
const pad = (n) => String(n).padStart(2, '0');
const yearCE = (y) => (y > 2400 ? y - 543 : y); // รองรับปี พ.ศ.
const DMY = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/;
function ymd(y, m, d) {
  y = yearCE(y);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}
const TH_MONTHS = [['มค', 'มกราคม', 'jan', 'january'], ['กพ', 'กุมภาพันธ์', 'feb', 'february'], ['มีค', 'มีนาคม', 'mar', 'march'], ['เมย', 'เมษายน', 'apr', 'april'], ['พค', 'พฤษภาคม', 'may'], ['มิย', 'มิถุนายน', 'jun', 'june'], ['กค', 'กรกฎาคม', 'jul', 'july'], ['สค', 'สิงหาคม', 'aug', 'august'], ['กย', 'กันยายน', 'sep', 'sept', 'september'], ['ตค', 'ตุลาคม', 'oct', 'october'], ['พย', 'พฤศจิกายน', 'nov', 'november'], ['ธค', 'ธันวาคม', 'dec', 'december']];
// รับ YYYY-MM-DD, D/M/YYYY (วัน/เดือน/ปี ค.ศ. หรือ พ.ศ.) หรือ M/D/YYYY เมื่อ mdy=true — คืน YYYY-MM-DD
const TH_DIGITS = (s) => String(s ?? '').replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0E50));
const yy = (y) => (y.length === 2 ? (+y >= 50 ? 2500 + +y : 2000 + +y) : +y); // ปี 2 หลัก: 50–99 = พ.ศ. 25xx, 00–49 = ค.ศ. 20xx
export function parseDate(s, mdy = false) {
  s = TH_DIGITS(s).trim();
  // เลขวันที่ของ Excel ที่หลุดมาเป็นตัวเลขใน CSV (เช่น 46353)
  if (/^\d{5}(\.\d+)?$/.test(s) && +s >= 20000 && +s <= 80000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 86400000).toISOString().slice(0, 10);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/.exec(s); if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:[ ,T].*)?$/.exec(s); if (m) return mdy ? ymd(yy(m[3]), +m[1], +m[2]) : ymd(yy(m[3]), +m[2], +m[1]);
  // ชื่อเดือนภาษาไทย (ข้อมูลเก่า): 27 พ.ย. 2569 · 27 พฤศจิกายน 69 — ปี 2 หลักถือเป็น พ.ศ. 25xx
  m = /^(\d{1,2})[\s/-]*([ก-๙a-z.]+)[\s/-]*(\d{4}|\d{2})(?:[ ,T].*)?$/i.exec(s);
  const mo = m && TH_MONTHS.findIndex((names) => names.includes(m[2].toLowerCase().replace(/\./g, '')));
  if (m && mo >= 0) return ymd(m[3].length === 2 && /[ก-๙]/.test(m[2]) ? 2500 + +m[3] : yy(m[3]), mo + 1, +m[1]);
  return null;
}
// เวลาที่ส่ง: ไม่ระบุเขตเวลา = เวลาไทย (UTC+7) — คืน ISO (UTC)
export function parseTimestamp(s, mdy = false) {
  s = String(s).trim();
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(s) || (() => {
    const q = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
    return q && (mdy ? [q[0], q[3], q[1], q[2], q[4], q[5], q[6], undefined] : [q[0], q[3], q[2], q[1], q[4], q[5], q[6], undefined]);
  })();
  if (!m) return null;
  const date = ymd(+m[1], +m[2], +m[3]); if (!date) return null;
  const [Y, M, D] = date.split('-').map(Number), h = +(m[4] || 0), mi = +(m[5] || 0), se = +(m[6] || 0);
  if (h > 23 || mi > 59 || se > 59) return null;
  let off = 7 * 60;
  if (m[7]) off = /^z$/i.test(m[7]) ? 0 : (m[7][0] === '-' ? -1 : 1) * (+m[7].slice(1, 3) * 60 + +m[7].slice(-2));
  return new Date(Date.UTC(Y, M - 1, D, h, mi, se) - off * 60000).toISOString();
}

const pickOne = (list, v) => { const k = key(v); return (list || []).find((x) => key(x) === k); };
const splitList = (v) => String(v || '').split(/[,;|\n、]+/).map((x) => x.trim()).filter(Boolean);
const sortLike = (list, items) => [...new Set(items)].sort((a, b) => list.indexOf(a) - list.indexOf(b));
const stripTitle = (n) => String(n || '').replace(/^(นายแพทย์|แพทย์หญิง|นพ\.|พญ\.|นาย|นางสาว|นาง)\s*/, '').trim().toLowerCase();
export function splitName(full) {
  const t = String(full).trim().split(/\s+/).filter(Boolean);
  if (!t.length) fail('กรุณากรอกชื่อคนไข้');
  return t.length === 1 ? { fname: t[0], mname: '', lname: '' } : { fname: t[0], mname: t.slice(1, -1).join(' '), lname: t[t.length - 1] };
}
const YES = /^(ใช่|yes|y|true|1|✓|✔|x|ทำ)$/i;
const isMarker = (v, names) => YES.test(String(v).trim()) || names.some((n) => key(n) === key(v));
const GENDER_ALIAS = { m: 'ชาย', male: 'ชาย', f: 'หญิง', female: 'หญิง' };

// ลำดับ วัน/เดือน ของทั้งไฟล์: ดูจากค่าที่ตัวแรก > 12 (ต้องเป็นวัน) หรือตัวที่สอง > 12 (ต้องเป็นวัน → ไฟล์เป็น เดือน/วัน)
function dateOrder(rows, idx) {
  let dmy = 0, mdy = 0, amb = 0;
  for (const line of rows.slice(1)) for (const id of ['plant', 'visit', 'sent']) {
    const m = id in idx && DMY.exec(csvUnguard(String(line[idx[id]] ?? '')).trim());
    if (!m) continue;
    if (+m[1] > 12) dmy++; else if (+m[2] > 12) mdy++; else if (m[1] !== m[2]) amb++;
  }
  if (dmy && mdy) throw new AppError(400, 'วันที่ในไฟล์ปนกันระหว่าง วัน/เดือน/ปี และ เดือน/วัน/ปี — กรุณาใช้รูปแบบเดียวกันทั้งไฟล์ (แนะนำ 2026-11-27)');
  const note = mdy ? 'ไฟล์นี้ใช้วันที่แบบ เดือน/วัน/ปี (เช่น 11/27/2026) — ระบบอ่านตามรูปแบบนี้ทั้งไฟล์'
    : amb && !dmy ? `มีวันที่ ${amb} ค่าที่อ่านได้ทั้ง วัน/เดือน และ เดือน/วัน (เช่น 3/4/2026) — ระบบอ่านเป็น วัน/เดือน/ปี ถ้าไฟล์เป็น เดือน/วัน ให้แก้เป็นรูปแบบ 2026-11-27 ก่อนนำเข้า` : '';
  return { mdy: mdy > 0, note };
}

const IS_FU = /f\s*\/?\s*u|follow|ติดตาม/i, IS_D0 = /day\s*0|\bd0\b/i;

// rows = ผลของ parseCsv (แถวแรกเป็นหัวตาราง)  ctx = { options, users, existing, importer, now, formType }
// formType: 'day0' | 'case' = ทั้งไฟล์เป็นชนิดนี้ · ว่าง = ดูจากคอลัมน์ “ที่มา” ทีละแถว
// คืน { results, ignored, unknownPeople, dateNote }: results[i] = { row, status: 'ok'|'duplicate'|'error', opd, name, message, warn: [...], rec }
// นำเข้าแบบไม่เข้มงวด: ดูว่าค่าอยู่ในคอลัมน์ไหนเป็นหลัก — ค่าในช่องตัวเลือกที่ไม่อยู่ในรายการ “ไม่ทำให้แถว error” แต่นำเข้าตามที่พิมพ์ (แปลงคำเก่า→ปัจจุบันตามตารางคำ) แล้วใส่ใน warn ให้ไปตรวจในหน้าตารางข้อมูล
// error เฉพาะข้อมูลที่ขาดแล้วระบุตัวตน/วันที่ไม่ได้: เลข OPD, ชื่อ, วันที่
// ช่องที่จับคู่กับคอลัมน์ในไฟล์ได้ (หน้า “นำเข้า” ให้ผู้ดูแลเลือกเองได้ เมื่อไฟล์เก่าตั้งหัวตารางต่างไป)
export const MAP_FIELDS = COLUMNS.filter((c) => !c.ro).map((c) => ({ id: c.id, label: c.label, req: !!c.req }));
// header = แถวแรกของไฟล์ · map = { รหัสช่อง: เลขคอลัมน์ในไฟล์ (-1 = ไม่ใช้) } ที่ผู้ใช้เลือกทับการเดาจากหัวตาราง
// คืน { idx: { รหัสช่อง: เลขคอลัมน์ }, ignored: [หัวคอลัมน์ที่ไม่ได้ใช้], missing: [รหัสช่องที่จำเป็นแต่ไม่มี] }
export function mapColumns(header, map, forced = '') {
  const idx = {};
  header.forEach((h, i) => { const id = COL_KEYS.get(key(csvUnguard(String(h)))); if (id && !(id in idx)) idx[id] = i; }); // หัวคอลัมน์ซ้ำ: ใช้ตัวแรก
  for (const [id, i] of Object.entries(map || {})) {
    if (!MAP_FIELDS.some((f) => f.id === id)) continue;
    if (Number.isInteger(i) && i >= 0 && i < header.length) idx[id] = i; else delete idx[id];
  }
  const used = new Set(Object.values(idx));
  const ignored = header.map((h, i) => (!used.has(i) && String(h).trim() ? String(h).trim() : '')).filter(Boolean);
  const missing = COLUMNS.filter((c) => c.req && !(c.id in idx)).map((c) => c.id);
  if (forced === 'case' && !('visit' in idx)) missing.push('visit');
  return { idx, ignored, missing };
}

export function parseImport(rows, { options, users = [], existing = [], importer, now = new Date().toISOString(), formType: forced = '', aliases, map }) {
  const amap = aliases?.hairMethod instanceof Map ? aliases : buildAliasMap(aliases);
  if (!rows.length) throw new AppError(400, 'ไฟล์ว่างเปล่า');
  const { idx, ignored, missing } = mapColumns(rows[0], map, forced);
  if (missing.some((id) => id !== 'visit')) throw new AppError(400, `ไม่พบคอลัมน์ที่จำเป็น: ${missing.filter((id) => id !== 'visit').map((id) => COLUMNS.find((c) => c.id === id).label).join(', ')} — ดาวน์โหลดเทมเพลตเพื่อดูหัวตารางที่ถูกต้อง`);
  if (missing.includes('visit')) throw new AppError(400, 'ไฟล์ F/U ต้องมีคอลัมน์ “วันที่เข้ามารับบริการ (F/U)” — ดาวน์โหลดเทมเพลต F/U');
  if (rows.length - 1 > MAX_IMPORT_ROWS) throw new AppError(400, `ไฟล์มี ${rows.length - 1} แถว เกินกำหนด ${MAX_IMPORT_ROWS} แถวต่อครั้ง — กรุณาแบ่งไฟล์`);
  const { mdy, note: dateNote } = dateOrder(rows, idx);

  const active = users.filter((u) => u.active === 'TRUE');
  const people = new Set(active.map((u) => stripTitle(u.name))), unknownPeople = new Set();
  const byName = new Map(), byUser = new Map();
  for (const u of users) { if (!byName.has(stripTitle(u.name))) byName.set(stripTitle(u.name), u.id); byUser.set(String(u.username || '').toLowerCase(), u.id); }

  const dupKey = (r) => (r.formType === 'day0' ? `d|${r.opd}|${roundNo(r.round)}` : `c|${r.opd}|${r.date}|${r.visitPeriod || ''}|${roundNo(r.round)}`);
  const have = new Set(existing.map(dupKey));
  const nameOf = new Map(), basics = new Map();
  for (const r of [...existing].sort((a, b) => (b.date || '').localeCompare(a.date || ''))) {
    if (!nameOf.has(r.opd) && r.name) nameOf.set(r.opd, r.name);
    const b = basics.get(r.opd) || {}; for (const k of ['gender', 'age', 'nat']) if (!b[k] && r[k]) b[k] = r[k]; basics.set(r.opd, b);
  }
  const seen = new Set();
  // วันที่ปลูกของแต่ละ HN: Day 0 ก่อน ไม่มีค่อยใช้วันที่ปลูกที่ F/U อื่นของ HN เดียวกันบันทึกไว้
  const day0Of = new Map(existing.filter((r) => r.formType === 'case' && r.plantDate).map((r) => [r.opd, r.plantDate]));
  for (const r of existing) if (r.formType === 'day0' && r.date) day0Of.set(r.opd, r.date);

  const results = rows.slice(1).map((line, i) => {
    const row = i + 2; // เลขแถวตามที่เห็นใน Excel (แถว 1 = หัวตาราง)
    const get = (id) => (id in idx ? csvUnguard(String(line[idx[id]] ?? '')).trim() : '');
    const out = { row, status: 'error', opd: get('opd'), name: get('name'), message: '', warn: [], rec: null };
    const warn = (m) => out.warn.push(m);
    // ช่องตัวเลือก: แปลงตามตารางคำ ไม่รู้จัก = คงไว้ตามที่พิมพ์ + เตือน (ไม่ error)
    const soft = (group, raw, label) => {
      const r = resolveCell(group, raw, options, amap);
      for (const t of r.tokens) {
        if (t.how === 'unknown') warn(`${label} “${t.value}” ไม่อยู่ในรายการตัวเลือก`);
        else if (t.how === 'alias-new') warn(`${label} “${t.value}” (แปลงจากคำเก่า) ยังไม่อยู่ในรายการตัวเลือก — เพิ่มได้ในหน้าตารางข้อมูล`);
      }
      return r.value;
    };
    try {
      let opd = TH_DIGITS(get('opd')), rawName = get('name');
      // ข้อมูลเก่ากรอกสลับช่อง (ชื่ออยู่ช่อง OPD, OPD อยู่ช่องชื่อ): สลับให้เองแล้วเตือน
      if (!OPD_RE.test(canonOpd(opd)) && OPD_RE.test(canonOpd(rawName))) { [opd, rawName] = [rawName, opd]; warn('เลข OPD กับชื่อกรอกสลับช่อง — ระบบสลับให้แล้ว'); }
      if (!opd) fail('กรุณากรอกเลข OPD');
      if (/^\d(\.\d+)?e\+?\d+$/i.test(opd)) fail('เลข OPD ถูก Excel แปลงเป็นเลขวิทยาศาสตร์ — ตั้งคอลัมน์เป็นรูปแบบ “ข้อความ” แล้วกรอกใหม่');
      opd = canonOpd(opd); out.opd = opd;
      if (!OPD_RE.test(opd)) fail(OPD_ERR);
      const nm = splitName(rawName), name = [nm.fname, nm.mname, nm.lname].filter(Boolean).join(' '); out.name = name;

      const src = get('source');
      const said = IS_FU.test(src) ? 'case' : IS_D0.test(src) ? 'day0' : '';
      if (forced && said && said !== forced) fail(`ที่มา “${src}” ไม่ตรงกับชนิดไฟล์ที่เลือก (${forced === 'case' ? 'F/U' : 'Day 0'})`);
      const formType = forced || (said === 'case' ? 'case' : 'day0');
      let plant = get('plant') ? parseDate(get('plant'), mdy) || fail(`วันที่ปลูก “${get('plant')}” อ่านไม่ได้ (ใช้รูปแบบ 2026-11-27 หรือ 27/11/2026)`) : '';
      // เวลาที่ส่ง (วันที่ตามเวลาไทย) ใช้แทนวันที่ที่ขาดได้: ฟอร์มเก่ามักส่งวันเดียวกับที่คนไข้มา
      const sentIso = get('sent') ? parseTimestamp(TH_DIGITS(get('sent')), mdy) : null, sentDay = sentIso ? bkkDate(sentIso) : '';
      if (!plant && formType === 'case' && day0Of.get(opd)) { plant = day0Of.get(opd); warn(`ไม่มีวันที่ปลูก — ใช้วันที่ปลูกของ HN นี้ที่มีในระบบ (${plant})`); } // ฟอร์ม F/U แบบเก่าไม่ได้เก็บวันที่ปลูก
      if (!plant && formType === 'day0' && sentDay) { plant = sentDay; warn(`ไม่มีวันที่ปลูก — ใช้วันที่ส่งฟอร์ม (${plant}) ตรวจในหน้าตรวจสอบ/แก้ไขข้อมูล`); }
      if (!plant && formType === 'day0') fail('กรุณากรอกวันที่ปลูก');
      if (!plant) warn('ไม่มีวันที่ปลูก และไม่พบ Day 0 ของ HN นี้ — นำเข้าโดยเว้นว่าง กรอกเพิ่มได้ในหน้าตรวจสอบ/แก้ไขข้อมูล');
      let date = plant, plantDate = '';
      if (formType === 'case') {
        plantDate = plant;
        date = get('visit') ? parseDate(get('visit'), mdy) || fail(`วันที่เข้ามารับบริการ (F/U) “${get('visit')}” อ่านไม่ได้`) : '';
        if (!date && sentDay) { date = sentDay; warn(`ไม่มีวันที่เข้ามารับบริการ (F/U) — ใช้วันที่ส่งฟอร์ม (${date}) ตรวจในหน้าตรวจสอบ/แก้ไขข้อมูล`); }
        if (!date) fail('แถว F/U ต้องกรอก “วันที่เข้ามารับบริการ (F/U)” (ไม่มีเวลาที่ส่งให้ใช้แทน)');
        // วันที่มา F/U ต้องไม่ก่อนวันที่ปลูก — ไฟล์เก่ากรอกสองช่องนี้สลับกัน: สลับให้แล้วเตือน
        if (plantDate && date < plantDate) { [date, plantDate] = [plantDate, date]; warn(`วันที่ปลูกกับวันที่เข้ามารับบริการกรอกสลับช่อง — ระบบสลับให้แล้ว (ปลูก ${plantDate} · มา F/U ${date})`); }
      }
      // เวลาที่ส่งไม่ใช่ข้อมูลหลัก: อ่านไม่ได้ = ใช้เวลาที่นำเข้า + เตือน (ไม่ทิ้งทั้งแถว)
      let createdAt = get('sent') ? parseTimestamp(TH_DIGITS(get('sent')), mdy) : now;
      if (!createdAt) { warn(`เวลาที่ส่ง “${get('sent')}” อ่านไม่ได้ — ใช้เวลาที่นำเข้าแทน`); createdAt = now; }

      const hairMark = isMarker(get('hairMethod'), ['ปลูกผมย้ายราก', 'ปลูกย้ายราก', 'Hair Transplantation']); // ใส่แค่ ✓/ชื่อหมวด = ทำหมวดนี้ แต่ไม่ระบุวิธี
      const hairMethod = get('hairMethod') && !hairMark ? soft('hairMethod', get('hairMethod'), 'วิธีปลูก') : '';
      const area = soft('area', get('area'), 'บริเวณที่ทำ');
      let stemMark = false, injMark = false;
      const column = (id, label, names) => splitList(get(id)).filter((t) => { if (isMarker(t, names)) { if (id === 'tool') stemMark = true; else injMark = true; return false; } return true; });
      const toolTokens = column('tool', 'Stem cell', ['ปลูก Stem Cell', 'ปลูกด้วย Stem Cell', 'Cell Therapy']);
      const injTokens = column('inj', 'งานฉีด', ['งานฉีด', 'งานฉีดและอื่นๆ', 'Rejuvenation']);
      for (const t of splitList(get('tools'))) { // คอลัมน์รวมแบบเก่า: แยกให้ตามรายการตัวเลือก (ไม่รู้ว่าของกลุ่มไหน → ใส่ Stem cell + เตือน)
        const a1 = resolveOne('tool', t, options, amap), b1 = resolveOne('inj', t, options, amap);
        if (a1.how === 'option' || a1.how === 'alias') toolTokens.push(t); else if (b1.how === 'option' || b1.how === 'alias') injTokens.push(t); else toolTokens.push(t);
      }
      const tool = soft('tool', toolTokens.join(MULTI_SEP), 'ปลูกด้วย Stem cell');
      const inj = soft('inj', injTokens.join(MULTI_SEP), 'งานฉีดและอื่นๆ');
      const ct = soft('ct', get('ct'), 'ประเภทเคส');

      const prior = basics.get(opd) || {};
      let gender = get('gender'); if (gender) { const g = GENDER_ALIAS[gender.toLowerCase()] || pickOne(GENDERS, gender); if (g) gender = g; else warn(`เพศ “${gender}” ไม่ใช่ ชาย/หญิง`); }
      let age = get('age'); if (age) { const m = /^(\d{1,3})\s*(ปี)?$/.exec(age); if (m && +m[1] <= 120) age = String(+m[1]); else { warn(`อายุ “${age}” ไม่ใช่ตัวเลข 0–120 (ไม่ได้บันทึก)`); age = ''; } }
      const nat = soft('nat', get('nat'), 'สัญชาติ');
      let round = ROUNDS[0];
      if (get('round')) { const n = parseInt(get('round').replace(/\D/g, ''), 10); if (n >= 1 && n <= ROUNDS.length) round = ROUNDS[n - 1]; else warn(`ครั้งที่เข้ารับหัตถการ “${get('round')}” ไม่ถูกต้อง — ใช้ “${ROUNDS[0]}”`); }
      const visitPeriod = normLegacy({ visitPeriod: get('period').replace(/\s+/g, ' ') }).visitPeriod;
      if (visitPeriod && !(PERIOD_RE.test(visitPeriod) && Number(visitPeriod.split(' ')[0]) > 0)) warn(`ระยะที่เข้ามาตรวจ “${visitPeriod}” ควรเป็นตัวเลขและหน่วย เช่น 13 วัน, 5 เดือน`);
      let seeDoctor = get('seeDoctor'); if (seeDoctor) { const sd = pickOne(SEE_DOCTOR, seeDoctor); if (sd) seeDoctor = sd; else warn(`การพบแพทย์ “${seeDoctor}” ไม่ใช่ พบแพทย์/ไม่พบแพทย์`); }

      // ชื่อไม่ตรงกับที่มีของ HN นี้ (ในระบบ/แถวก่อนหน้าในไฟล์): นำเข้าแต่เตือน — ตรวจในหน้าตารางข้อมูลว่าเป็นคนละคนหรือสะกดต่างกัน
      const known = nameOf.get(opd);
      if (known && key(known) !== key(name)) warn(`ชื่อไม่ตรงกับข้อมูลเดิมของ HN นี้ (ที่มีอยู่: ${known})`);

      const team = {};
      for (const k of ['cell', 'doc', 'ph', 'ck']) { team[k] = get(k).slice(0, 120); if (team[k] && !people.has(stripTitle(team[k]))) unknownPeople.add(team[k]); }
      const sender = get('by');
      const createdBy = (sender && (byName.get(stripTitle(sender)) || byUser.get(sender.toLowerCase()))) || importer?.id || '';
      const notes = [get('note'), sender && !(byName.get(stripTitle(sender)) || byUser.get(sender.toLowerCase())) ? `ผู้ส่งเดิม: ${sender}` : ''].filter(Boolean).join(' | ').slice(0, 1000);

      const procType = [(hairMethod || area || hairMark) && PROC.hair, (tool || stemMark) && PROC.stem, (inj || injMark) && PROC.inject].filter(Boolean).join(MULTI_SEP);
      const rec = {
        formType, opd, name, ...nm, gender: gender || prior.gender || '', age: age || prior.age || '', nat: nat || prior.nat || '',
        date, plantDate, hairMethod, area, tool, inj,
        ct, visitPeriod, round, seeDoctor, procType, ...team, cellId: cellIdFromUsers(users, team.cell), note: notes, createdBy, createdAt, updatedAt: now,
        requestBy: '', requestHash: '',
      };
      rec.requestId = 'IMP-' + crypto.createHash('sha1').update(dupKey(rec)).digest('hex').slice(0, 24);

      const k = dupKey(rec);
      if (have.has(k)) { out.status = 'duplicate'; out.message = 'มีข้อมูลนี้ในระบบแล้ว (ข้าม)'; return out; }
      if (seen.has(k)) { out.status = 'duplicate'; out.message = 'ซ้ำกับแถวก่อนหน้าในไฟล์ (ข้าม)'; return out; }
      seen.add(k); nameOf.set(opd, name);
      if (formType === 'day0' || (plantDate && !day0Of.has(opd))) day0Of.set(opd, formType === 'day0' ? date : plantDate);
      const b = basics.get(opd) || {}; for (const f of ['gender', 'age', 'nat']) if (!b[f] && rec[f]) b[f] = rec[f]; basics.set(opd, b);
      out.status = 'ok'; out.rec = rec;
    } catch (e) { out.message = e.message; }
    return out;
  });
  return { results, ignored: [...new Set(ignored)], unknownPeople: [...unknownPeople], dateNote };
}
