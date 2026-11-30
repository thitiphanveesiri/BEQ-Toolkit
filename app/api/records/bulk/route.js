import { route, audit } from '../../../../lib/api.js';
import { AppError } from '../../../../lib/errors.js';
import { getCustomAliases, getOptions, listRecords, listUsers, updateRecords } from '../../../../lib/db.js';
import { buildAliasMap } from '../../../../lib/aliases.js';
import { MAX_EDITS, applyEdits } from '../../../../lib/tableedit.js';
import { ownedOpds } from '../../../../lib/scope.js';
import { withMediaLock } from '../../../../lib/media.js';

// POST { edits: [{ id, set: { hairMethod: 'LH-DHI', ct: 'Rev.' } }, ...] } — แก้ไขหลายเคสในคำขอเดียว (สูงสุด 500 เคส)
// ผิดช่องเดียว = แถวนั้นไม่ถูกบันทึก (บอกสาเหตุใน results) แถวอื่นบันทึกตามปกติ · เลข OPD แก้จากหน้านี้ไม่ได้ (ต้องย้ายไฟล์รูปด้วย — ใช้หน้าข้อมูลคนไข้)
export const POST = route({ perm: 'reviewData' }, async ({ req, user, body }) => {
  const edits = Array.isArray(body?.edits) ? body.edits : [];
  if (!edits.length) throw new AppError(400, 'ไม่มีรายการที่ต้องแก้ไข');
  if (edits.length > MAX_EDITS) throw new AppError(400, `แก้ไขได้ครั้งละไม่เกิน ${MAX_EDITS} เคส`);
  if (!edits.every((e) => typeof e?.id === 'string' && e.set && typeof e.set === 'object' && !Array.isArray(e.set))) throw new AppError(400, 'รูปแบบข้อมูลไม่ถูกต้อง');
  return withMediaLock(async () => {
    const [all, users, options, custom, owned] = await Promise.all([listRecords(), listUsers(), getOptions(), getCustomAliases(), ownedOpds(user)]);
    const scope = owned ? all.filter((r) => owned.has(r.opd)) : all;
    const { updates, results } = applyEdits(scope, edits, { options, aliasMap: buildAliasMap(custom), users });
    if (updates.length) await updateRecords(updates);
    const cols = [...new Set(edits.flatMap((e) => Object.keys(e.set)))].join(',');
    audit(req, user, 'records_bulk_update', 'records', `${updates.length} เคส · ผิดพลาด ${results.filter((r) => !r.ok).length} · คอลัมน์ ${cols}`.slice(0, 300));
    return { updated: updates.length, results };
  });
});
