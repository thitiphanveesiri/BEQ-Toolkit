// แก้ไขข้อมูลเคสเป็นชุดจากหน้าตารางข้อมูล (ฝั่ง server) — ตรรกะล้วน ไม่แตะฐานข้อมูล จึงทดสอบได้
// ไม่เข้มงวดกับค่าในช่องตัวเลือก (ใส่คำใหม่ได้ แปลงตามตารางคำให้) แต่เข้มงวดกับรูปแบบที่ระบบต้องใช้คำนวณ: วันที่ อายุ ครั้งที่
import { MULTI_SEP, PROC, ROUNDS, GENDERS } from './fields.js';
import { resolveCell } from './aliases.js';
import { parseDate, splitName } from './dataio.js';
import { cellIdFromUsers } from './records.js';

export const MAX_EDITS = 500;
const BASIC = ['fname', 'mname', 'lname', 'name', 'gender', 'age', 'nat']; // ซิงก์ให้ทุกเคสของ HN เดียวกัน (เหมือนหน้าแก้ไขข้อมูลคนไข้)
const TEXT = { cell: 'เซลล์', doc: 'แพทย์', ph: 'ผู้ถ่าย', ck: 'ตรวจสอบโดย', note: 'หมายเหตุ', visitPeriod: 'ระยะที่เข้ามาตรวจ', seeDoctor: 'การพบแพทย์', gender: 'เพศ' };
const GROUP = { hairMethod: 'hairMethod', area: 'area', tool: 'tool', inj: 'inj', ct: 'ct', nat: 'nat' };
export const EDIT_COLS = ['name', 'hairMethod', 'area', 'tool', 'inj', 'ct', 'plant', 'visit', 'cell', 'doc', 'ph', 'ck', 'gender', 'age', 'nat', 'round', 'period', 'seeDoctor', 'note'];

function setCol(rec, col, raw, ctx) {
  const v = String(raw ?? '').trim();
  if (col === 'name') {
    if (!v) throw new Error('กรุณากรอกชื่อ');
    const n = splitName(v); Object.assign(rec, n, { name: [n.fname, n.mname, n.lname].filter(Boolean).join(' ') }); return;
  }
  if (col in GROUP) {
    if (v.length > 300) throw new Error('ยาวเกินไป');
    rec[col] = resolveCell(GROUP[col], v, ctx.options, ctx.aliasMap).value; return;
  }
  if (col === 'plant' || col === 'visit') {
    const d = parseDate(v, false);
    if (!d) throw new Error('วันที่ไม่ถูกต้อง (ใช้รูปแบบ 2026-11-27 หรือ 27/11/2026)');
    if (col === 'visit') { if (rec.formType !== 'case') throw new Error('มีเฉพาะเคส F/U'); rec.date = d; }
    else if (rec.formType === 'case') rec.plantDate = d; else rec.date = d;
    return;
  }
  if (col === 'age') { if (v && !(/^\d{1,3}$/.test(v) && Number(v) <= 120)) throw new Error('อายุต้องเป็นตัวเลข 0–120'); rec.age = v; return; }
  if (col === 'round') {
    const n = parseInt(v.replace(/\D/g, ''), 10);
    if (!(n >= 1 && n <= ROUNDS.length)) throw new Error(`ต้องเป็น 1–${ROUNDS.length}`);
    rec.round = ROUNDS[n - 1]; return;
  }
  const field = col === 'period' ? 'visitPeriod' : col;
  if (field in TEXT) {
    if (v.length > (field === 'note' ? 1000 : 120)) throw new Error('ยาวเกินไป');
    if (field === 'gender' && v && !GENDERS.includes(v)) { /* ไม่เข้มงวด: คงตามที่พิมพ์ */ }
    rec[field] = v; return;
  }
  throw new Error('ไม่รองรับคอลัมน์นี้');
}
const LABEL = { name: 'ชื่อ', hairMethod: 'ปลูกผมย้ายราก', area: 'บริเวณที่ทำ', tool: 'ปลูกด้วย Stem cell', inj: 'งานฉีดและอื่นๆ', ct: 'ประเภทเคส', plant: 'วันที่ปลูก', visit: 'วันที่เข้ามารับบริการ', age: 'อายุ', nat: 'สัญชาติ', round: 'ครั้งที่', period: 'ระยะที่เข้ามาตรวจ', ...TEXT };

// all = เคสทั้งหมดที่มีสิทธิ์แก้ (ใช้หาเคสอื่นของ HN เดียวกัน) · edits = [{ id, set: { คอลัมน์: ค่า } }]
// ctx = { options, aliasMap, users }  คืน { updates: [เคสที่เปลี่ยนจริง], results: [{ id, ok, changed?, error? }] }
export function applyEdits(all, edits, ctx) {
  const orig = new Map(all.map((r) => [r.id, r]));
  const work = new Map(all.map((r) => [r.id, { ...r }]));
  const dirty = new Set(), results = [], basicPatch = new Map(), plantMoves = [];
  for (const e of edits) {
    const rec = work.get(e?.id);
    if (!rec) { results.push({ id: e?.id, ok: false, error: 'ไม่พบข้อมูล' }); continue; }
    const next = { ...rec }, errs = [], changed = [];
    for (const [col, raw] of Object.entries(e.set || {})) {
      if (!EDIT_COLS.includes(col)) { errs.push(`${col}: ไม่รองรับคอลัมน์นี้`); continue; }
      try { setCol(next, col, raw, ctx); } catch (err) { errs.push(`${LABEL[col] || col}: ${err.message}`); }
    }
    if (errs.length) { results.push({ id: e.id, ok: false, error: errs.join(' · ') }); continue; } // ผิดช่องเดียว = ไม่บันทึกทั้งแถว
    // หมวดหัตถการ: เปลี่ยนเฉพาะหมวดที่ช่องของมันถูกแก้ (คงหมวดที่นำเข้าแบบ “ทำแต่ไม่ระบุรายการ”)
    const cats = new Set(String(rec.procType || '').split(MULTI_SEP).filter(Boolean));
    const touch = (cols, cat, on) => { if (cols.some((c) => next[c] !== rec[c])) { if (on) cats.add(cat); else cats.delete(cat); } };
    touch(['hairMethod', 'area'], PROC.hair, !!(next.hairMethod || next.area));
    touch(['tool'], PROC.stem, !!next.tool);
    touch(['inj'], PROC.inject, !!next.inj);
    next.procType = [PROC.hair, PROC.stem, PROC.inject].filter((c) => cats.has(c)).join(MULTI_SEP);
    if (next.cell !== rec.cell) next.cellId = cellIdFromUsers(ctx.users || [], next.cell);
    for (const k of Object.keys(next)) if (next[k] !== rec[k]) changed.push(k);
    const b = Object.fromEntries(BASIC.filter((k) => next[k] !== rec[k]).map((k) => [k, next[k]]));
    if (Object.keys(b).length) basicPatch.set(rec.opd, { ...(basicPatch.get(rec.opd) || {}), ...b });
    if (rec.formType === 'day0' && next.date !== rec.date) plantMoves.push({ opd: rec.opd, from: rec.date, to: next.date, round: rec.round });
    work.set(e.id, next); dirty.add(e.id);
    results.push({ id: e.id, ok: true, changed });
  }
  // ข้อมูลพื้นฐานของคนไข้เดียวกันต้องตรงกันทุกเคส
  for (const [opd, patch] of basicPatch) for (const r of work.values()) if (r.opd === opd) { for (const [k, v] of Object.entries(patch)) if (r[k] !== v) { r[k] = v; dirty.add(r.id); } }
  // วันที่ปลูกของเคส F/U ล็อกตาม Day 0: ย้ายวันที่ Day 0 → วันที่ปลูกของ F/U ที่เคยตรงกับวันเดิมย้ายตาม
  for (const m of plantMoves) for (const r of work.values()) if (r.opd === m.opd && r.formType === 'case' && r.plantDate === m.from) { r.plantDate = m.to; dirty.add(r.id); }
  const updates = [...dirty].map((id) => work.get(id)).filter((r) => Object.keys(r).some((k) => r[k] !== orig.get(r.id)[k]));
  return { updates, results };
}
