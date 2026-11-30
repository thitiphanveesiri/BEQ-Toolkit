// ตรรกะของหน้า “ตรวจสอบ/แก้ไขข้อมูล” (ฝั่งเบราว์เซอร์ แต่เป็นฟังก์ชันล้วน ทดสอบด้วย node ได้)
import { resolveCell, splitTokens, key } from './aliases.js';

// group = ช่องที่เทียบกับรายการตัวเลือก/ตารางคำ · team = ชื่อทีมงาน (datalist) · ro = อ่านอย่างเดียว · x = คอลัมน์เพิ่มเติม (ซ่อนไว้ก่อน)
export const TABLE_COLS = [
  { id: 'sent', label: 'เวลาที่ส่ง', w: 128, ro: 1 },
  { id: 'opd', label: 'เลข OPD', w: 150, ro: 1 },
  { id: 'formType', label: 'ฟอร์ม', w: 64, ro: 1 },
  { id: 'name', label: 'ชื่อคนไข้', w: 170 },
  { id: 'hairMethod', label: 'ปลูกผมย้ายราก', w: 130, group: 'hairMethod' },
  { id: 'area', label: 'บริเวณที่ทำ', w: 130, group: 'area' },
  { id: 'tool', label: 'ปลูกด้วย Stem cell', w: 140, group: 'tool' },
  { id: 'inj', label: 'งานฉีดและอื่นๆ', w: 130, group: 'inj' },
  { id: 'plant', label: 'วันที่ปลูก', w: 108, type: 'date' },
  { id: 'visit', label: 'วันที่เข้ามารับบริการ (F/U)', w: 118, type: 'date' },
  { id: 'ct', label: 'ประเภทเคส', w: 110, group: 'ct' },
  { id: 'cell', label: 'เซลล์', w: 130, team: 'tCell' },
  { id: 'doc', label: 'แพทย์', w: 140, team: 'tDoc' },
  { id: 'ph', label: 'ผู้ถ่าย', w: 120, team: 'tPh' },
  { id: 'ck', label: 'ตรวจสอบโดย', w: 130, team: 'tCk' },
  { id: 'by', label: 'ผู้ส่ง', w: 120, ro: 1 },
  { id: 'files', label: 'ไฟล์', w: 54, ro: 1 },
  { id: 'source', label: 'ที่มา', w: 70, ro: 1 },
  { id: 'gender', label: 'เพศ', w: 64, x: 1 },
  { id: 'age', label: 'อายุ', w: 54, x: 1 },
  { id: 'nat', label: 'สัญชาติ', w: 90, x: 1, group: 'nat' },
  { id: 'round', label: 'ครั้งที่', w: 100, x: 1 },
  { id: 'period', label: 'ระยะที่เข้ามาตรวจ', w: 110, x: 1 },
  { id: 'seeDoctor', label: 'การพบแพทย์', w: 100, x: 1 },
  { id: 'note', label: 'หมายเหตุ', w: 200, x: 1 },
];
export const colOf = (id) => TABLE_COLS.find((c) => c.id === id);
export const GROUP_COLS = TABLE_COLS.filter((c) => c.group);

export const valueOf = (row, staged, col) => (staged?.[row.id] && col in staged[row.id] ? staged[row.id][col] : row[col] ?? '');
export const displayValue = (row, col) => (col === 'formType' ? (row.formType === 'case' ? 'F/U' : 'Day 0') : col === 'source' ? (row.source === 'import' ? 'นำเข้า' : 'ฟอร์ม') : row[col] ?? '');

// สถานะของค่าในช่อง: empty | ok | convert (สะกดต่าง/คำเก่า แปลงเป็นคำปัจจุบันได้) | unknown (ไม่อยู่ในรายการตัวเลือก และไม่มีในตารางคำ) | new (แปลงได้ แต่คำใหม่ยังไม่อยู่ในรายการตัวเลือก)
export function cellState(col, value, options, aliasMap) {
  if (!col.group) return 'empty';
  const r = resolveCell(col.group, value, options, aliasMap);
  if (r.how === 'empty') return 'empty';
  if (r.how === 'unknown') return 'unknown';
  if (r.how === 'alias-new') return 'new';
  return r.changed ? 'convert' : 'ok';
}
export function rowFlags(row, staged, options, aliasMap) {
  const out = [];
  for (const c of GROUP_COLS) { const s = cellState(c, valueOf(row, staged, c.id), options, aliasMap); if (s === 'unknown' || s === 'convert' || s === 'new') out.push({ col: c.id, state: s }); }
  return out;
}

export function filterRows(rows, f, staged, options, aliasMap) {
  const q = key(f.q || ''), raw = String(f.q || '').trim().toLowerCase();
  return rows.filter((r) => {
    if (f.formType && r.formType !== f.formType) return false;
    if (f.source && r.source !== f.source) return false;
    if (q || raw) { const hay = `${r.opd} ${r.name} ${r.note || ''}`; if (!(key(hay).includes(q) || hay.toLowerCase().includes(raw))) return false; }
    if (f.review && !rowFlags(r, staged, options, aliasMap).length) return false;
    if (f.col && f.val !== undefined && f.val !== '') { // กรองตามค่าในคอลัมน์ (จากรายการ “ค่าที่ต้องตรวจ”)
      const toks = colOf(f.col)?.group && ['area', 'tool', 'inj'].includes(f.col) ? splitTokens(valueOf(r, staged, f.col)) : [String(valueOf(r, staged, f.col))];
      if (!toks.some((t) => key(t) === key(f.val))) return false;
    }
    return true;
  });
}

// แปลงคำเก่า→คำปัจจุบัน (และสะกดให้ตรงรายการ) ทุกเซลล์ที่แปลงได้ → staged edits ใหม่
export function convertEdits(rows, staged, options, aliasMap) {
  const edits = [];
  for (const r of rows) for (const c of GROUP_COLS) {
    const cur = valueOf(r, staged, c.id);
    if (!String(cur).trim()) continue;
    const x = resolveCell(c.group, cur, options, aliasMap);
    if ((x.how === 'alias' || x.how === 'alias-new' || x.how === 'option') && x.changed && x.value !== cur) edits.push({ id: r.id, col: c.id, from: cur, to: x.value });
  }
  return edits;
}

// ค้นหา-แทนที่ในคอลัมน์ (ตรงทั้งคำ ไม่สนตัวพิมพ์/ช่องว่าง/เครื่องหมาย) — ช่องหลายค่าแทนทีละค่า
export function replaceEdits(rows, staged, colId, from, to) {
  const c = colOf(colId), edits = [];
  if (!c || c.ro || !String(from).trim()) return edits;
  const multi = ['area', 'tool', 'inj'].includes(colId);
  for (const r of rows) {
    const cur = String(valueOf(r, staged, colId));
    let next;
    if (multi) { const toks = splitTokens(cur); if (!toks.some((t) => key(t) === key(from))) continue; next = [...new Set(toks.map((t) => (key(t) === key(from) ? String(to).trim() : t)).filter(Boolean))].join(', '); }
    else { if (key(cur) !== key(from)) continue; next = String(to).trim(); }
    if (next !== cur) edits.push({ id: r.id, col: colId, from: cur, to: next });
  }
  return edits;
}

// สลับค่าระหว่างสองคอลัมน์ (ข้อมูลเก่าที่กรอกสลับช่อง) · onlyBad: วันที่ปลูก↔วันที่มา F/U เฉพาะแถวที่วันที่มา F/U ก่อนวันที่ปลูก
export const isDateSwapped = (r, staged) => { const p = String(valueOf(r, staged, 'plant')), v = String(valueOf(r, staged, 'visit')); return r.formType === 'case' && !!p && !!v && v < p; };
export function swapEdits(rows, staged, a, b, onlyBad = false) {
  const ca = colOf(a), cb = colOf(b), edits = [];
  if (!ca || !cb || ca.ro || cb.ro || a === b) return edits;
  const dates = [a, b].sort().join() === 'plant,visit';
  for (const r of rows) {
    if ((a === 'visit' || b === 'visit') && r.formType !== 'case') continue; // Day 0 ไม่มีวันที่มา F/U
    if (onlyBad && dates && !isDateSwapped(r, staged)) continue;
    const va = String(valueOf(r, staged, a)), vb = String(valueOf(r, staged, b));
    if (va === vb) continue;
    edits.push({ id: r.id, col: a, from: va, to: vb }, { id: r.id, col: b, from: vb, to: va });
  }
  return edits;
}

// ค่าที่ต้องตรวจ: รวมตามคำ (ช่องหลายค่าแยกทีละคำ) พร้อมจำนวนแถว
export function unknownSummary(rows, staged, options, aliasMap) {
  const m = new Map();
  for (const r of rows) for (const c of GROUP_COLS) {
    const v = valueOf(r, staged, c.id);
    for (const t of splitTokens(v).length && ['area', 'tool', 'inj'].includes(c.id) ? splitTokens(v) : [String(v).trim()]) {
      if (!t) continue;
      const x = resolveCell(c.group, t, options, aliasMap), st = x.how === 'unknown' ? 'unknown' : x.how === 'alias-new' ? 'new' : x.changed ? 'convert' : 'ok';
      if (st === 'ok') continue;
      const k = `${c.id}|${key(t)}`, e = m.get(k) || { col: c.id, value: t, state: st, to: x.changed ? x.value : '', count: 0 };
      e.count++; m.set(k, e);
    }
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}

// staged edits (รายการแบน) → โครงที่ใช้ซ้อนใน state และโครงที่ส่ง API
export function stage(staged, edits) {
  const next = { ...staged };
  for (const e of edits) next[e.id] = { ...(next[e.id] || {}), [e.col]: e.to };
  return next;
}
export function dropRedundant(staged, rows) { // ทิ้งค่าที่แก้แล้วกลับเท่าเดิม
  const byId = new Map(rows.map((r) => [r.id, r])), out = {};
  for (const [id, set] of Object.entries(staged)) {
    const r = byId.get(id); if (!r) continue;
    const keep = Object.fromEntries(Object.entries(set).filter(([c, v]) => String(v ?? '').trim() !== String(r[c] ?? '').trim()));
    if (Object.keys(keep).length) out[id] = keep;
  }
  return out;
}
export const toApiEdits = (staged) => Object.entries(staged).map(([id, set]) => ({ id, set }));
