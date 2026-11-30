// ตารางคำเก่า → คำปัจจุบัน (เช่น Long Hair DHI → LH-DHI, Influencer → Influ)
// ไม่พึ่งโมดูลฝั่ง server จึงใช้ในหน้าเว็บ (ตารางแก้ไขข้อมูล) และฝั่ง server (นำเข้าไฟล์/แก้ไขเป็นชุด) ด้วยตรรกะเดียวกัน
import { MULTI_SEP } from './fields.js';

export const ALIAS_GROUPS = {
  hairMethod: 'ปลูกผมย้ายราก (วิธีปลูก)',
  area: 'บริเวณที่ทำ',
  tool: 'ปลูกด้วย Stem cell',
  inj: 'งานฉีดและอื่นๆ',
  ct: 'ประเภทเคส',
  nat: 'สัญชาติ',
};
export const MULTI_GROUPS = ['area', 'tool', 'inj']; // ช่องที่ใส่ได้หลายค่า (คั่นด้วย , )

// คำที่คลินิกเปลี่ยนมาใช้แบบย่อ — ผู้ดูแลเพิ่ม/แก้ได้เองในหน้าตารางข้อมูล (เก็บใน Sheet) รายการนี้เป็นค่าตั้งต้น
export const BUILTIN_ALIASES = {
  hairMethod: [
    ['Long Hair DHI', 'LH-DHI'], ['Wrong Hair DHI', 'LH-DHI'], ['Long Hair-DHI', 'LH-DHI'], ['LongHair DHI', 'LH-DHI'], ['LH DHI', 'LH-DHI'],
  ],
  ct: [
    ['Influencer', 'Influ'], ['อินฟลูเอนเซอร์', 'Influ'], ['อินฟลู', 'Influ'],
    ['Full Review', 'Full Rev.'], ['ฟูลรีวิว', 'Full Rev.'], ['Full Rev', 'Full Rev.'],
    ['Review', 'Rev.'], ['รีวิว', 'Rev.'], ['Rev', 'Rev.'],
  ],
  tool: [['Recall', 'ReCell'], ['Recall Plus3X', 'ReCell Plus3X']],
  inj: [], area: [], nat: [],
};

// ทำให้เทียบกันได้: ตัวพิมพ์เล็ก ตัดช่องว่าง/เครื่องหมาย (LH-DHI = lh dhi = LHDHI)
export const key = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, '');

// custom = { group: [[from, to], ...] } ที่ผู้ดูแลตั้ง (ทับค่าตั้งต้นของ from เดียวกัน) → { group: Map(key(from) → to) }
export function buildAliasMap(custom = {}) {
  const out = {};
  for (const g of Object.keys(ALIAS_GROUPS)) {
    const m = new Map();
    for (const [from, to] of [...(BUILTIN_ALIASES[g] || []), ...(Array.isArray(custom?.[g]) ? custom[g] : [])]) {
      if (key(from) && String(to ?? '').trim()) m.set(key(from), String(to).trim());
    }
    out[g] = m;
  }
  return out;
}
// ตรวจรูปแบบตารางคำที่ผู้ใช้ส่งมา → { group: [[from,to],...] } ที่สะอาด
export function cleanCustomAliases(input) {
  const out = {};
  let n = 0;
  for (const g of Object.keys(ALIAS_GROUPS)) {
    const seen = new Set(), list = [];
    for (const p of Array.isArray(input?.[g]) ? input[g] : []) {
      const from = String(p?.[0] ?? '').trim(), to = String(p?.[1] ?? '').trim();
      if (!from || !to) continue;
      if (from.length > 60 || to.length > 60) throw new Error('คำยาวเกิน 60 ตัวอักษร');
      if (/[,;|\n]/.test(from) || /[,;|\n]/.test(to)) throw new Error('คำห้ามมีเครื่องหมาย , ; |');
      if (seen.has(key(from))) continue;
      seen.add(key(from)); list.push([from, to]); n++;
    }
    out[g] = list;
  }
  if (n > 500) throw new Error('ตารางคำมากเกินไป (สูงสุด 500 รายการ)');
  return out;
}

// แปลงค่าเดียว: ตรงกับรายการตัวเลือก → ใช้ตัวสะกดของรายการ · ไม่ตรงแต่อยู่ในตารางคำ → แปลงเป็นคำปัจจุบัน · ไม่รู้จัก → คงไว้ตามที่พิมพ์
// how: 'empty' | 'option' (ตรงรายการ) | 'alias' (แปลงแล้วตรงรายการ) | 'alias-new' (แปลงแล้ว แต่คำใหม่ยังไม่อยู่ในรายการตัวเลือก) | 'unknown'
export function resolveOne(group, raw, options, aliasMap) {
  const v = String(raw ?? '').trim();
  if (!v) return { value: '', how: 'empty' };
  const list = options?.[group] || [];
  const hit = (s) => list.find((x) => key(x) === key(s));
  const to = aliasMap?.[group]?.get(key(v)), target = to && hit(to), direct = hit(v);
  // คำใหม่อยู่ในรายการแล้ว → ใช้คำใหม่ (แม้คำเก่ายังค้างอยู่ในรายการ) · คำใหม่ยังไม่อยู่ในรายการ → ไม่แปลงทับคำที่ตรงรายการเดิม
  if (target) return { value: target, how: target === v ? 'option' : 'alias', changed: target !== v };
  if (direct) return { value: direct, how: 'option', changed: direct !== v };
  if (to) return { value: to, how: 'alias-new', changed: to !== v };
  return { value: v, how: 'unknown', changed: false };
}
export const splitTokens = (v) => String(v ?? '').split(/[,;|\n、]+/).map((x) => x.trim()).filter(Boolean);

// แปลงทั้งช่อง (รองรับช่องหลายค่า) → { value, how (แย่สุดของทุกค่า), changed, tokens: [{value, how}] }
export function resolveCell(group, raw, options, aliasMap) {
  if (!MULTI_GROUPS.includes(group)) { const r = resolveOne(group, raw, options, aliasMap); return { ...r, tokens: [r] }; }
  const toks = splitTokens(raw).map((t) => resolveOne(group, t, options, aliasMap)), seen = new Set(), uniq = [];
  for (const t of toks) if (!seen.has(key(t.value))) { seen.add(key(t.value)); uniq.push(t); }
  const order = options?.[group] || [];
  const known = uniq.filter((t) => order.includes(t.value)).sort((a, b) => order.indexOf(a.value) - order.indexOf(b.value));
  const rest = uniq.filter((t) => !order.includes(t.value));
  const all = [...known, ...rest], value = all.map((t) => t.value).join(MULTI_SEP);
  const rank = { empty: 0, option: 1, alias: 2, 'alias-new': 3, unknown: 4 };
  const how = all.reduce((w, t) => (rank[t.how] > rank[w] ? t.how : w), 'empty');
  return { value, how, changed: value !== String(raw ?? '').trim(), tokens: all };
}
