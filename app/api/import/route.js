import { route, audit } from '../../../lib/api.js';
import { AppError } from '../../../lib/errors.js';
import { addRecords, getCustomAliases, listRecords, listUsers } from '../../../lib/db.js';
import { buildAliasMap } from '../../../lib/aliases.js';
import { getFormOptions } from '../../../lib/records.js';
import { parseCsv } from '../../../lib/csv.js';
import { readXlsx } from '../../../lib/xlsx.js';
import { MAP_FIELDS, mapColumns, parseImport } from '../../../lib/dataio.js';
import { withMediaLock } from '../../../lib/media.js';

// Vercel รับ body ได้ราว 4.5 MB — ไทยใน UTF-8 ใช้ 3 ไบต์/ตัว จึงนับเป็นไบต์ (ฝั่งเบราว์เซอร์เช็กเพดานเดียวกันก่อนส่ง)
const MAX_BYTES = 4_000_000;

// POST { csv: "<ข้อความ CSV>" หรือ xlsx: "<ไฟล์ .xlsx แบบ base64>", commit: false|true, formType: 'day0'|'case'|'', map?: { รหัสช่อง: เลขคอลัมน์ | -1 } }
// commit=false → ตรวจสอบอย่างเดียว (ไม่เขียนอะไร) ส่งสรุปให้ดูก่อน · commit=true → บันทึกเฉพาะแถวที่ผ่าน (แถวผิดพลาด/ซ้ำถูกข้าม)
export const POST = route({ perm: 'importData' }, async ({ req, user, body }) => {
  const xlsx = typeof body?.xlsx === 'string' ? body.xlsx : '';
  const text = xlsx || (typeof body?.csv === 'string' ? body.csv : '');
  if (!text.trim()) throw new AppError(400, 'ไม่พบข้อมูลในไฟล์');
  if (Buffer.byteLength(text) > MAX_BYTES) throw new AppError(400, 'ไฟล์ใหญ่เกินไป — กรุณาแบ่งไฟล์');
  const rows = xlsx ? readXlsx(Buffer.from(xlsx, 'base64')) : parseCsv(text);
  const commit = body.commit === true;
  const formType = ['day0', 'case'].includes(body.formType) ? body.formType : '';
  const map = body.map && typeof body.map === 'object' && !Array.isArray(body.map) ? body.map : undefined;
  if (!rows.length) throw new AppError(400, 'ไฟล์ว่างเปล่า');
  // ส่งหัวตาราง + การจับคู่กลับไปทุกครั้ง ให้หน้าเว็บย้ายคอลัมน์ที่ตั้งชื่อต่าง/วางผิดช่องได้เอง
  const cols = mapColumns(rows[0], map, formType);
  const mapping = { headers: rows[0].map((h) => String(h ?? '').trim()), fields: MAP_FIELDS, idx: cols.idx, missing: cols.missing };
  if (cols.missing.length) {
    if (commit) throw new AppError(400, 'ยังจับคู่คอลัมน์ที่จำเป็นไม่ครบ');
    return { commit, total: rows.length - 1, create: 0, duplicate: 0, error: 0, created: 0, ignored: cols.ignored, unknownPeople: [], dateNote: '', warned: 0, issues: [], mapping };
  }
  const run = async () => {
    const [existing, users, options, custom] = await Promise.all([listRecords(), listUsers(), getFormOptions('day0'), getCustomAliases()]);
    const parsed = parseImport(rows, { options, users, existing, importer: user, formType, aliases: buildAliasMap(custom), map });
    const ok = parsed.results.filter((r) => r.status === 'ok');
    if (commit && ok.length) await addRecords(ok.map((r) => r.rec));
    const count = (s) => parsed.results.filter((r) => r.status === s).length;
    return {
      commit, total: parsed.results.length, create: ok.length, duplicate: count('duplicate'), error: count('error'),
      created: commit ? ok.length : 0, ignored: parsed.ignored, unknownPeople: parsed.unknownPeople, dateNote: parsed.dateNote,
      // ส่งเฉพาะแถวที่ต้องดู (ข้าม/ผิดพลาด/มีคำเตือน) ไม่ส่งข้อมูลคนไข้ของแถวปกติกลับไป
      mapping,
      warned: parsed.results.filter((r) => r.status === 'ok' && r.warn.length).length,
      issues: parsed.results.filter((r) => r.status !== 'ok' || r.warn.length).slice(0, 300).map((r) => ({ row: r.row, status: r.status === 'ok' ? 'warn' : r.status, opd: r.opd, name: r.name, message: r.message || r.warn.join(' · ') })),
    };
  };
  const out = commit ? await withMediaLock(run) : await run(); // บันทึกจริงทีละคำขอ กันนำเข้าไฟล์เดียวกันซ้อนกันแล้วเกิดแถวซ้ำ
  audit(req, user, commit ? 'import_csv' : 'import_preview', 'records', `${formType ? (formType === 'case' ? 'F/U · ' : 'Day 0 · ') : ''}${out.total} แถว · ใหม่ ${out.create} · ซ้ำ ${out.duplicate} · ผิดพลาด ${out.error}`);
  return out;
});
