import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAliasMap, cleanCustomAliases, resolveCell } from '../lib/aliases.js';
import { applyEdits } from '../lib/tableedit.js';
import { swapEdits, cellState, convertEdits, dropRedundant, filterRows, replaceEdits, rowFlags, stage, toApiEdits, unknownSummary, colOf } from '../lib/tablecols.js';
import { DEFAULT_OPTIONS, PROC } from '../lib/fields.js';

// รายการตัวเลือกปัจจุบันของคลินิก (คำย่อใหม่) — คำเก่าในข้อมูลที่นำเข้ามาต้องถูกแปลงเป็นคำเหล่านี้
const options = { ...DEFAULT_OPTIONS, hairMethod: ['FUE', 'FUT', 'DHI', 'LH-DHI'], ct: ['Influ', 'Full Rev.', 'Rev.', 'ขอใช้ภาพ'], tool: ['iStemz', 'ReCell'], inj: ['PRP'], area: ['ผม', 'คิ้ว', 'หนวด'] };
const amap = buildAliasMap();
const users = [{ id: 'U-sale', name: 'สมศรี เซลล์', role: 'sales', active: 'TRUE' }];
const rec = (o) => ({ id: 'R-' + o.n, formType: 'day0', opd: 'HN-11111-1-111111', name: 'สมชาย ใจดี', fname: 'สมชาย', mname: '', lname: 'ใจดี', gender: 'ชาย', age: '35', nat: 'ไทย', round: 'ครั้งที่ 1', date: '2026-11-20', plantDate: '', hairMethod: '', area: '', tool: '', inj: '', ct: '', cell: '', doc: '', ph: '', ck: '', cellId: '', visitPeriod: '', seeDoctor: '', note: '', procType: '', createdAt: '2026-11-20T03:00:00.000Z', ...o });
const row = (r) => ({ id: r.id, formType: r.formType, opd: r.opd, name: r.name, hairMethod: r.hairMethod, area: r.area, tool: r.tool, inj: r.inj, ct: r.ct, plant: r.formType === 'day0' ? r.date : r.plantDate, visit: r.formType === 'case' ? r.date : '', cell: r.cell, doc: r.doc, ph: r.ph, ck: r.ck, gender: r.gender, age: r.age, nat: r.nat, round: r.round, period: r.visitPeriod, seeDoctor: r.seeDoctor, note: r.note, source: r.source || 'import' });

test('ตารางคำ: ผู้ดูแลตั้งเองทับค่าตั้งต้นได้ และตรวจรูปแบบก่อนบันทึก', () => {
  const m = buildAliasMap({ ct: [['Influencer', 'Influ.']] });
  assert.equal(resolveCell('ct', 'influencer', { ct: ['Influ.'] }, m).value, 'Influ.');
  assert.deepEqual(cleanCustomAliases({ ct: [[' เก่า ', ' ใหม่ '], ['เก่า', 'ซ้ำ'], ['', 'x']] }).ct, [['เก่า', 'ใหม่']]);
  assert.throws(() => cleanCustomAliases({ ct: [['a,b', 'c']] }), /ห้ามมี/);
  assert.throws(() => cleanCustomAliases({ ct: [['x'.repeat(61), 'c']] }), /60/);
});

test('สถานะของเซลล์ และค่าที่ต้องตรวจ (คำเก่า, ไม่รู้จัก, คำใหม่ที่ยังไม่อยู่ในรายการ)', () => {
  const hm = colOf('hairMethod'), ct = colOf('ct');
  assert.equal(cellState(hm, 'LH-DHI', options, amap), 'ok');
  assert.equal(cellState(hm, 'Wrong Hair DHI', options, amap), 'convert');   // แปลงเป็น LH-DHI ได้
  assert.equal(cellState(hm, 'lh-dhi', options, amap), 'convert');           // สะกดต่าง
  assert.equal(cellState(hm, 'Sapphire X', options, amap), 'unknown');
  assert.equal(cellState(ct, 'Influencer', { ...options, ct: ['Rev.'] }, amap), 'new'); // Influ ยังไม่อยู่ในรายการ
  assert.equal(cellState(ct, '', options, amap), 'empty');
  const rows = [row(rec({ n: 1, hairMethod: 'Wrong Hair DHI', ct: 'Full review' })), row(rec({ n: 2, hairMethod: 'FUE', ct: 'Rev.' })), row(rec({ n: 3, hairMethod: 'Zzz', ct: 'Influencer', tool: 'istemz, Recall' }))];
  assert.deepEqual(rowFlags(rows[0], {}, options, amap).map((f) => f.col + ':' + f.state), ['hairMethod:convert', 'ct:convert']);
  assert.deepEqual(rowFlags(rows[1], {}, options, amap), []);
  const sum = unknownSummary(rows, {}, options, amap);
  assert.ok(sum.some((x) => x.col === 'hairMethod' && x.value === 'Zzz' && x.state === 'unknown' && x.count === 1));
  assert.ok(sum.some((x) => x.col === 'hairMethod' && x.value === 'Wrong Hair DHI' && x.to === 'LH-DHI'));
  assert.ok(sum.some((x) => x.col === 'tool' && x.value === 'Recall' && x.to === 'ReCell'));
});

test('แปลงคำเก่า→ปัจจุบันทั้งตาราง: เตรียมการแก้ แล้วใช้กับข้อมูลได้ถูกต้อง', () => {
  const recs = [rec({ n: 1, hairMethod: 'Wrong Hair DHI', ct: 'Full review', tool: 'istemz, Recall' }), rec({ n: 2, opd: 'HN-22222-2-222222', hairMethod: 'FUE', ct: 'Rev.' }), rec({ n: 3, opd: 'HN-33333-3-333333', ct: 'Influencer', area: 'คิ้ว, ผม' })];
  const rows = recs.map(row);
  const e = convertEdits(rows, {}, options, amap);
  assert.deepEqual(e.map((x) => `${x.id}.${x.col}:${x.from}→${x.to}`).sort(), [
    'R-1.ct:Full review→Full Rev.', 'R-1.hairMethod:Wrong Hair DHI→LH-DHI', 'R-1.tool:istemz, Recall→iStemz, ReCell', 'R-3.area:คิ้ว, ผม→ผม, คิ้ว', 'R-3.ct:Influencer→Influ',
  ]);
  const staged = stage({}, e);
  assert.deepEqual(convertEdits(rows, staged, options, amap), [], 'แปลงแล้วไม่เหลืออะไรให้แปลงซ้ำ');
  const { updates, results } = applyEdits(recs, toApiEdits(staged), { options, aliasMap: amap, users });
  assert.ok(results.every((r) => r.ok));
  const by = Object.fromEntries(updates.map((u) => [u.id, u]));
  assert.deepEqual([by['R-1'].hairMethod, by['R-1'].ct, by['R-1'].tool], ['LH-DHI', 'Full Rev.', 'iStemz, ReCell']);
  assert.equal(by['R-1'].procType, [PROC.hair, PROC.stem].join(', ')); // หมวดหัตถการตามช่องที่มีค่า
  assert.equal(by['R-3'].ct, 'Influ'); assert.equal(by['R-3'].area, 'ผม, คิ้ว');
  assert.equal(by['R-2'], undefined, 'แถวที่ไม่เปลี่ยนไม่ถูกเขียน');
});

test('ค้นหา-แทนที่ทั้งคอลัมน์ (ตรงทั้งคำ ไม่สนตัวพิมพ์) รวมช่องหลายค่า', () => {
  const rows = [row(rec({ n: 1, ct: 'ฟรีรีวิว' })), row(rec({ n: 2, ct: 'ฟรี รีวิว' })), row(rec({ n: 3, ct: 'รีวิว' })), row(rec({ n: 4, area: 'ผม, ใต้ตา' })), row(rec({ n: 5, area: 'ใต้ตา' }))];
  assert.deepEqual(replaceEdits(rows, {}, 'ct', 'ฟรีรีวิว', 'Full Rev.').map((x) => x.id), ['R-1', 'R-2']);
  assert.deepEqual(replaceEdits(rows, {}, 'area', 'ใต้ตา', 'ผม').map((x) => [x.id, x.to]), [['R-4', 'ผม'], ['R-5', 'ผม']]); // ซ้ำกับค่าเดิม → ไม่ซ้ำคำ
  assert.deepEqual(replaceEdits(rows, {}, 'opd', 'x', 'y'), [], 'คอลัมน์อ่านอย่างเดียวแก้ไม่ได้');
});

test('กรอง: ค้นหา ชนิดฟอร์ม ที่มา เฉพาะที่ต้องตรวจ และตามค่าในคอลัมน์', () => {
  const rows = [row(rec({ n: 1, name: 'สมชาย ใจดี', hairMethod: 'Wrong Hair DHI' })), row(rec({ n: 2, opd: 'HN-22222-2-222222', name: 'สมหญิง', hairMethod: 'FUE', source: 'form' })), row(rec({ n: 3, opd: 'HN-33333-3-333333', formType: 'case', date: '2026-12-01', plantDate: '2026-11-20', hairMethod: 'Wrong Hair DHI' }))];
  const f = (x) => filterRows(rows, x, {}, options, amap).map((r) => r.id);
  assert.deepEqual(f({ q: '222222' }), ['R-2']); assert.deepEqual(f({ q: 'สมหญิง' }), ['R-2']);
  assert.deepEqual(f({ formType: 'case' }), ['R-3']); assert.deepEqual(f({ source: 'form' }), ['R-2']);
  assert.deepEqual(f({ review: true }), ['R-1', 'R-3']);
  assert.deepEqual(f({ col: 'hairMethod', val: 'wrong hair dhi' }), ['R-1', 'R-3']);
});

test('บันทึกการแก้ไข: ตรวจรูปแบบรายช่อง — ผิดช่องเดียว แถวนั้นไม่ถูกบันทึก แถวอื่นผ่าน', () => {
  const recs = [rec({ n: 1 }), rec({ n: 2, opd: 'HN-22222-2-222222' })];
  const { updates, results } = applyEdits(recs, [
    { id: 'R-1', set: { ct: 'Rev.', age: '999' } },          // อายุผิด → ทั้งแถวไม่บันทึก
    { id: 'R-2', set: { ct: 'รีวิว', plant: '31/02/2026' } }, // วันที่ไม่มีจริง
    { id: 'R-2', set: { ct: 'รีวิว', plant: '21/11/2569', note: 'ทดสอบ' } }, // ถูกต้อง (พ.ศ.)
    { id: 'R-9', set: { ct: 'x' } },                           // ไม่พบ
    { id: 'R-1', set: { opd: 'HN-99999-9-999999' } },          // แก้ OPD จากหน้านี้ไม่ได้
  ], { options, aliasMap: amap, users });
  assert.deepEqual(results.map((r) => r.ok), [false, false, true, false, false]);
  assert.match(results[0].error, /อายุ/); assert.match(results[1].error, /วันที่/); assert.match(results[3].error, /ไม่พบ/); assert.match(results[4].error, /ไม่รองรับ/);
  assert.equal(updates.length, 1);
  assert.deepEqual([updates[0].ct, updates[0].date, updates[0].note], ['Rev.', '2026-11-21', 'ทดสอบ']);
});

test('แก้ชื่อ/เพศ/อายุ/สัญชาติ ซิงก์ให้ทุกเคสของ HN เดียวกัน · แก้วันที่ปลูก Day 0 → วันที่ปลูกของ F/U ย้ายตาม · เปลี่ยนเซลล์ → cellId', () => {
  const d0 = rec({ n: 1, cell: 'เก่า' }), fu = rec({ n: 2, formType: 'case', date: '2026-12-20', plantDate: '2026-11-20', createdAt: '2026-12-20T03:00:00.000Z' }), other = rec({ n: 3, opd: 'HN-22222-2-222222', name: 'คนอื่น' });
  const { updates } = applyEdits([d0, fu, other], [{ id: 'R-1', set: { name: 'นายสมชาย  ดีมาก', age: '36', plant: '2026-11-22', cell: 'สมศรี เซลล์' } }], { options, aliasMap: amap, users });
  const by = Object.fromEntries(updates.map((u) => [u.id, u]));
  assert.deepEqual([by['R-1'].name, by['R-1'].fname, by['R-1'].lname, by['R-1'].age, by['R-1'].date, by['R-1'].cellId], ['นายสมชาย ดีมาก', 'นายสมชาย', 'ดีมาก', '36', '2026-11-22', 'U-sale']);
  assert.deepEqual([by['R-2'].name, by['R-2'].age, by['R-2'].plantDate, by['R-2'].date], ['นายสมชาย ดีมาก', '36', '2026-11-22', '2026-12-20']); // F/U: ชื่อ/อายุตาม, วันที่ปลูกตาม Day 0, วันที่เข้ามารับบริการเดิม
  assert.equal(by['R-3'], undefined);
});

test('คงหมวดหัตถการที่นำเข้าแบบ “ทำแต่ไม่ระบุรายการ” เมื่อแก้ช่องอื่น และเพิ่ม/ลบหมวดตามช่องที่แก้', () => {
  const r1 = rec({ n: 1, procType: PROC.hair }); // นำเข้าเป็น ✓ ไม่มีวิธี/บริเวณ
  const a = applyEdits([r1], [{ id: 'R-1', set: { ct: 'Rev.' } }], { options, aliasMap: amap, users }).updates[0];
  assert.equal(a.procType, PROC.hair);
  const b = applyEdits([r1], [{ id: 'R-1', set: { tool: 'iStemz', inj: 'PRP' } }], { options, aliasMap: amap, users }).updates[0];
  assert.equal(b.procType, [PROC.hair, PROC.stem, PROC.inject].join(', '));
  const c = applyEdits([rec({ n: 2, procType: PROC.stem, tool: 'iStemz' })], [{ id: 'R-2', set: { tool: '' } }], { options, aliasMap: amap, users }).updates[0];
  assert.equal(c.procType, '');
});

test('ทิ้งค่าที่แก้แล้วกลับเท่าเดิม', () => {
  const rows = [row(rec({ n: 1, ct: 'Rev.' }))];
  assert.deepEqual(dropRedundant({ 'R-1': { ct: 'Rev.', note: 'x' }, 'R-X': { ct: 'y' } }, rows), { 'R-1': { note: 'x' } });
});

test('สลับคอลัมน์: วันที่ปลูก↔วันที่มา F/U เฉพาะแถวที่สลับกัน แล้วบันทึกถูกฟิลด์', () => {
  const bad = rec({ n: 7, formType: 'case', date: '2026-01-01', plantDate: '2026-02-01' });
  const good = rec({ n: 8, formType: 'case', date: '2026-03-01', plantDate: '2026-01-01' });
  const d0 = rec({ n: 9 });
  const rows = [bad, good, d0].map(row);
  const e = swapEdits(rows, {}, 'plant', 'visit', true);
  assert.deepEqual(e.map((x) => x.id), ['R-7', 'R-7']);
  assert.equal(swapEdits(rows, {}, 'plant', 'visit', false).length, 4); // Day 0 ข้ามเสมอ
  const { updates } = applyEdits([bad, good, d0], toApiEdits(stage({}, e)), { options, aliasMap: amap, users });
  assert.equal(updates[0].plantDate, '2026-01-01'); assert.equal(updates[0].date, '2026-02-01');
  assert.equal(swapEdits(rows, {}, 'name', 'note').length, 6);
});
