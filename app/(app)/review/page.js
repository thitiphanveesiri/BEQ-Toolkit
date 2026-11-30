'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMe, useToast, Denied } from '../../../components/Ctx.js';
import { api, clearApiCache } from '../../../lib/client.js';
import { ALIAS_GROUPS, BUILTIN_ALIASES, buildAliasMap, resolveCell } from '../../../lib/aliases.js';
import { TABLE_COLS, cellState, colOf, convertEdits, displayValue, dropRedundant, filterRows, isDateSwapped, replaceEdits, rowFlags, stage, swapEdits, toApiEdits, unknownSummary, valueOf } from '../../../lib/tablecols.js';

const PAGE = 100;
const MULTI = ['area', 'tool', 'inj'];
const STATE_TXT = { unknown: 'ไม่อยู่ในรายการ', convert: 'แปลงได้', new: 'คำใหม่ยังไม่อยู่ในรายการ' };

export default function ReviewPage() {
  const { perms } = useMe();
  const [d, setD] = useState(null), [err, setErr] = useState('');
  const load = useCallback(async () => { try { setD(await api('/api/records/table')); setErr(''); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { if (perms.reviewData) load(); }, [perms.reviewData, load]);
  const toast = useToast();
  if (!perms.reviewData) return <Denied />;
  return (
    <>
      <h1>ตรวจสอบ / แก้ไขข้อมูล</h1>
      <p className="mu">ข้อมูลเคสทั้งหมดเป็นตาราง — คลิกช่องเพื่อแก้ได้เลย แล้วกด “บันทึก” · ช่องสีส้ม = ค่าไม่อยู่ในรายการตัวเลือก · ช่องสีฟ้า = แปลงเป็นคำปัจจุบันได้</p>
      {err && <div className="banner" role="alert" style={{ color: 'var(--dn)' }}>{err}</div>}
      {!d && !err && <p className="mu">กำลังโหลด...</p>}
      {d && <Grid d={d} reload={load} toast={toast} canManage={!!perms.manage} />}
    </>
  );
}

function Cell({ row, col, staged, options, amap, onChange }) {
  const v = valueOf(row, staged, col.id), st = cellState(col, v, options, amap), dirty = !!staged[row.id] && col.id in staged[row.id];
  const sug = st === 'convert' || st === 'new' ? resolveCell(col.group, v, options, amap).value : '';
  const list = col.group && !MULTI.includes(col.id) ? 'dl-' + col.group : col.team ? 'dl-' + col.team : undefined;
  const title = st === 'unknown' ? 'ไม่อยู่ในรายการตัวเลือก' : sug ? `แปลงเป็น “${sug}”${st === 'new' ? ' (คำนี้ยังไม่อยู่ในรายการตัวเลือก)' : ''}` : undefined;
  return <input className={(dirty ? 'dirty ' : '') + (st === 'unknown' || st === 'convert' || st === 'new' ? st : '')} value={v} list={list} title={title} aria-label={`${col.label} ${row.opd}`}
    disabled={col.id === 'visit' && row.formType !== 'case'} onChange={(e) => onChange(row, col.id, e.target.value)} style={{ minWidth: col.w - 12 }} />;
}

function Grid({ d, reload, toast, canManage }) {
  const rows = d.rows, options = d.options;
  const [staged, setStaged] = useState({}), [f, setF] = useState({ q: '', formType: '', source: '', review: false, col: '', val: '' });
  const [page, setPage] = useState(0), [showX, setShowX] = useState(false), [panel, setPanel] = useState(''), [busy, setBusy] = useState(false), [errs, setErrs] = useState({});
  const [custom, setCustom] = useState(d.aliases.custom || {});
  const [rp, setRp] = useState({ col: 'ct', from: '', to: '', scope: 'filtered' });
  const [sw, setSw] = useState({ a: 'plant', b: 'visit', scope: 'filtered', onlyBad: true });
  const amap = useMemo(() => buildAliasMap(custom), [custom]);

  const filtered = useMemo(() => filterRows(rows, f, staged, options, amap), [rows, f, staged, options, amap]);
  const flagged = useMemo(() => rows.filter((r) => rowFlags(r, staged, options, amap).length).length, [rows, staged, options, amap]);
  const convertible = useMemo(() => convertEdits(rows, staged, options, amap), [rows, staged, options, amap]);
  const unknown = useMemo(() => unknownSummary(rows, staged, options, amap), [rows, staged, options, amap]);
  const clean = useMemo(() => dropRedundant(staged, rows), [staged, rows]);
  const dirty = Object.keys(clean).length;
  const cols = TABLE_COLS.filter((c) => showX || !c.x);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE)), cur = Math.min(page, pages - 1), slice = filtered.slice(cur * PAGE, cur * PAGE + PAGE);

  useEffect(() => { // เตือนก่อนออกจากหน้าถ้ายังมีการแก้ที่ไม่ได้บันทึก
    if (!dirty) return undefined;
    const h = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const setFilter = (patch) => { setF((x) => ({ ...x, ...patch })); setPage(0); };
  const setCell = (row, col, v) => setStaged((s) => {
    const set = { ...(s[row.id] || {}) };
    if (String(v) === String(row[col] ?? '')) delete set[col]; else set[col] = v;
    const n = { ...s }; if (Object.keys(set).length) n[row.id] = set; else delete n[row.id];
    return n;
  });
  const apply = (edits) => setStaged((s) => dropRedundant(stage(s, edits), rows));

  function convertAll() { if (!convertible.length) return; apply(convertible); toast(`เตรียมแปลง ${convertible.length} ช่อง — ตรวจแล้วกด “บันทึก”`); }

  const rpRows = rp.scope === 'all' ? rows : filtered;
  const rpEdits = useMemo(() => (rp.from.trim() && rp.to.trim() ? replaceEdits(rpRows, staged, rp.col, rp.from, rp.to) : []), [rp, rpRows, staged]);
  const rpValues = useMemo(() => { const m = new Map(); for (const r of rows) m.set(String(r[rp.col] ?? ''), (m.get(String(r[rp.col] ?? '')) || 0) + 1); return [...m.keys()].filter(Boolean).slice(0, 300); }, [rows, rp.col]);

  const swRows = sw.scope === 'all' ? rows : filtered;
  const swEdits = useMemo(() => swapEdits(swRows, staged, sw.a, sw.b, sw.onlyBad), [sw, swRows, staged]);
  const badDates = useMemo(() => rows.filter((r) => isDateSwapped(r, staged)).length, [rows, staged]);

  async function save() {
    const edits = toApiEdits(clean);
    if (!edits.length) return;
    setBusy(true);
    try {
      const failed = {}; let updated = 0;
      for (let i = 0; i < edits.length; i += 200) {
        const r = await api('/api/records/bulk', { method: 'POST', body: { edits: edits.slice(i, i + 200) } });
        updated += r.updated; for (const x of r.results) if (!x.ok) failed[x.id] = x.error;
      }
      clearApiCache();
      setStaged(Object.fromEntries(Object.entries(clean).filter(([id]) => failed[id]))); setErrs(failed);
      await reload();
      const bad = Object.keys(failed).length;
      toast(bad ? `บันทึก ${updated} เคส · ผิดพลาด ${bad} แถว (ดูรายการด้านล่าง)` : `บันทึก ${updated} เคสแล้ว`);
    } catch (e) { toast(e.message); }
    setBusy(false);
  }
  async function addOption(group, value) {
    setBusy(true);
    try { await api('/api/options', { method: 'PUT', body: { key: group, list: [...(options[group] || []), value] } }); clearApiCache(); await reload(); toast(`เพิ่ม “${value}” ในรายการตัวเลือกแล้ว`); }
    catch (e) { toast(e.message); }
    setBusy(false);
  }
  const openReplace = (col, from, to = '') => { setRp({ col, from, to, scope: 'all' }); setPanel('replace'); };

  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const sel = (v, set, opts, label) => <select aria-label={label} value={v} onChange={(e) => set(e.target.value)}>{opts.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>;

  return (
    <>
      {Object.entries(options).map(([g, l]) => <datalist key={g} id={'dl-' + g}>{l.map((x) => <option key={x} value={x} />)}</datalist>)}
      {['tCell', 'tDoc', 'tPh', 'tCk'].map((k) => <datalist key={k} id={'dl-' + k}>{(d.team[k] || []).map((x) => <option key={x} value={x} />)}</datalist>)}

      <div className="card">
        <div className="gtbar">
          <div><label htmlFor="rq">ค้นหา (OPD / ชื่อ / หมายเหตุ)</label><input id="rq" value={f.q} onChange={(e) => setFilter({ q: e.target.value })} placeholder="เช่น 123456 หรือ สมชาย" /></div>
          <div><label htmlFor="rf">ฟอร์ม</label>{sel(f.formType, (v) => setFilter({ formType: v }), [['', 'ทั้งหมด'], ['day0', 'Day 0'], ['case', 'F/U']], 'ฟอร์ม')}</div>
          <div><label htmlFor="rs">ที่มา</label>{sel(f.source, (v) => setFilter({ source: v }), [['', 'ทั้งหมด'], ['import', 'นำเข้า'], ['form', 'ฟอร์มในระบบ']], 'ที่มา')}</div>
          <div><label><input type="checkbox" checked={f.review} onChange={(e) => setFilter({ review: e.target.checked })} /> เฉพาะแถวที่ต้องตรวจ ({flagged})</label><label><input type="checkbox" checked={showX} onChange={(e) => setShowX(e.target.checked)} /> แสดงคอลัมน์เพิ่มเติม</label></div>
        </div>
        {f.col && f.val && <p className="mu">กรองตาม {colOf(f.col)?.label} = “{f.val}” <button className="btn s" onClick={() => setFilter({ col: '', val: '' })}>ล้างตัวกรอง</button></p>}
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="btn s" onClick={convertAll} disabled={!convertible.length || busy}>แปลงคำเก่า→คำปัจจุบันทั้งตาราง ({convertible.length} ช่อง)</button>
          <button className={'btn s'} onClick={() => setPanel(panel === 'replace' ? '' : 'replace')}>ค้นหา/แทนที่</button>
          <button className="btn s" onClick={() => setPanel(panel === 'swap' ? '' : 'swap')}>สลับคอลัมน์{badDates ? ` (วันที่สลับ ${badDates})` : ''}</button>
          <button className="btn s" onClick={() => setPanel(panel === 'unknown' ? '' : 'unknown')}>ค่าที่ต้องตรวจ ({unknown.length})</button>
          <button className="btn s" onClick={() => setPanel(panel === 'alias' ? '' : 'alias')}>ตารางคำเก่า→ใหม่</button>
          <span style={{ flex: 1 }} />
          <span className="mu">แสดง {filtered.length.toLocaleString()} จาก {rows.length.toLocaleString()} แถว</span>
          <button className="btn s" onClick={() => { setStaged({}); setErrs({}); }} disabled={!dirty || busy}>ยกเลิกการแก้</button>
          <button className="btn" onClick={save} disabled={!dirty || busy}>{busy ? 'กำลังบันทึก...' : `บันทึก (${dirty} แถว)`}</button>
        </div>
      </div>

      {panel === 'replace' && (
        <div className="card">
          <h2>ค้นหา / แทนที่ทั้งคอลัมน์</h2>
          <div className="gtbar">
            <div><label htmlFor="rpc">คอลัมน์</label>{sel(rp.col, (v) => setRp({ ...rp, col: v, from: '', to: '' }), TABLE_COLS.filter((c) => !c.ro).map((c) => [c.id, c.label]), 'คอลัมน์')}</div>
            <div><label htmlFor="rpf">เปลี่ยนจากคำ</label><input id="rpf" list="rp-values" value={rp.from} onChange={(e) => setRp({ ...rp, from: e.target.value })} /><datalist id="rp-values">{rpValues.map((v) => <option key={v} value={v} />)}</datalist></div>
            <div><label htmlFor="rpt">เป็นคำ</label><input id="rpt" list={colOf(rp.col)?.group ? 'dl-' + colOf(rp.col).group : undefined} value={rp.to} onChange={(e) => setRp({ ...rp, to: e.target.value })} /></div>
            <div><label htmlFor="rps">ขอบเขต</label>{sel(rp.scope, (v) => setRp({ ...rp, scope: v }), [['filtered', 'เฉพาะแถวที่กรองอยู่'], ['all', 'ทั้งตาราง']], 'ขอบเขต')}</div>
            <button className="btn" disabled={!rpEdits.length} onClick={() => { apply(rpEdits); toast(`เตรียมแก้ ${rpEdits.length} แถว — กด “บันทึก” เพื่อยืนยัน`); }}>เตรียมแก้ {rpEdits.length} แถว</button>
          </div>
          <p className="mu" style={{ marginBottom: 0 }}>เทียบทั้งคำ ไม่สนตัวพิมพ์/ช่องว่าง/เครื่องหมาย (LH-DHI = lh dhi) · ช่องหลายค่า (บริเวณ/Stem cell/งานฉีด) แทนทีละค่า · ยังไม่บันทึกจนกว่าจะกด “บันทึก”</p>
        </div>
      )}

      {panel === 'swap' && (
        <div className="card">
          <h2>สลับค่าระหว่างสองคอลัมน์</h2>
          <div className="gtbar">
            <div><label>คอลัมน์ A</label>{sel(sw.a, (v) => setSw({ ...sw, a: v }), TABLE_COLS.filter((c) => !c.ro).map((c) => [c.id, c.label]), 'คอลัมน์ A')}</div>
            <div><label>คอลัมน์ B</label>{sel(sw.b, (v) => setSw({ ...sw, b: v }), TABLE_COLS.filter((c) => !c.ro).map((c) => [c.id, c.label]), 'คอลัมน์ B')}</div>
            <div><label>ขอบเขต</label>{sel(sw.scope, (v) => setSw({ ...sw, scope: v }), [['filtered', 'เฉพาะแถวที่กรองอยู่'], ['all', 'ทั้งตาราง']], 'ขอบเขต')}</div>
            {[sw.a, sw.b].sort().join() === 'plant,visit' && <div><label><input type="checkbox" checked={sw.onlyBad} onChange={(e) => setSw({ ...sw, onlyBad: e.target.checked })} /> เฉพาะแถวที่วันที่มา F/U อยู่ก่อนวันที่ปลูก ({badDates})</label></div>}
            <button className="btn" disabled={!swEdits.length} onClick={() => { apply(swEdits); toast(`เตรียมสลับ ${swEdits.length / 2} แถว — กด “บันทึก” เพื่อยืนยัน`); }}>เตรียมสลับ {swEdits.length / 2} แถว</button>
          </div>
          <p className="mu" style={{ marginBottom: 0 }}>ใช้แก้ข้อมูลเก่าที่กรอกสลับช่อง · ถ้าสลับเฉพาะบางแถว ให้กรองหรือค้นหาแถวนั้นก่อนแล้วเลือก “เฉพาะแถวที่กรองอยู่” · เลข OPD แก้จากหน้านี้ไม่ได้ (ถ้า OPD กับชื่อสลับกัน ระบบสลับให้ตอนนำเข้าแล้ว) · ยังไม่บันทึกจนกว่าจะกด “บันทึก”</p>
        </div>
      )}

      {panel === 'unknown' && (
        <div className="card">
          <h2>ค่าที่ต้องตรวจ</h2>
          {!unknown.length ? <p className="mu">ไม่มี — ทุกค่าตรงกับรายการตัวเลือกแล้ว</p> : (
            <div className="tw rw"><table className="rl">
              <thead><tr><th>คอลัมน์</th><th>ค่า</th><th>สถานะ</th><th>จำนวน</th><th /></tr></thead>
              <tbody>{unknown.slice(0, 80).map((u) => (
                <tr key={u.col + u.value}>
                  <td>{colOf(u.col).label}</td><td><b>{u.value}</b>{u.to && <> → {u.to}</>}</td><td><span className={'tag ' + (u.state === 'unknown' ? 'w' : '')}>{STATE_TXT[u.state]}</span></td><td>{u.count}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn s" onClick={() => { setFilter({ col: u.col, val: u.value }); }}>ดูแถว</button>{' '}
                    {u.to && <button className="btn s" onClick={() => { apply(replaceEdits(rows, staged, u.col, u.value, u.to)); }}>แปลงเป็น “{u.to}”</button>}{' '}
                    {!u.to && <button className="btn s" onClick={() => openReplace(u.col, u.value)}>แทนที่…</button>}{' '}
                    {canManage && (u.state === 'unknown' || u.state === 'new') && <button className="btn s" disabled={busy} onClick={() => addOption(colOf(u.col).group, u.state === 'new' ? u.to : u.value)}>เพิ่ม “{u.state === 'new' ? u.to : u.value}” ในรายการตัวเลือก</button>}
                  </td>
                </tr>))}</tbody>
            </table></div>
          )}
          {unknown.length > 80 && <p className="mu">แสดง 80 รายการแรกจาก {unknown.length}</p>}
        </div>
      )}

      {panel === 'alias' && <AliasPanel custom={custom} setCustom={setCustom} canManage={canManage} toast={toast} />}

      {!!Object.keys(errs).length && (
        <div className="banner" role="alert" style={{ color: 'var(--dn)' }}>
          <b>บันทึกไม่สำเร็จ {Object.keys(errs).length} แถว</b> (แก้แล้วกดบันทึกอีกครั้ง):
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{Object.entries(errs).slice(0, 20).map(([id, m]) => <li key={id}>{byId.get(id)?.opd} {byId.get(id)?.name} — {m}</li>)}</ul>
        </div>
      )}

      <div className="tw rw" style={{ maxHeight: '68vh', overflow: 'auto' }}>
        <table className="gt">
          <thead><tr>{cols.map((c) => <th key={c.id} style={{ minWidth: c.w }}>{c.label}</th>)}</tr></thead>
          <tbody>{slice.map((r) => (
            <tr key={r.id} className={(rowFlags(r, staged, options, amap).length ? 'flag ' : '') + (errs[r.id] ? 'err' : '')} title={errs[r.id]}>
              {cols.map((c) => c.ro
                ? <td key={c.id} className="ro">{c.id === 'opd' ? <Link href={'/patient/' + encodeURIComponent(r.opd)}>{r.opd}</Link> : displayValue(r, c.id)}</td>
                : <td key={c.id}><Cell row={r} col={c} staged={staged} options={options} amap={amap} onChange={setCell} /></td>)}
            </tr>))}
            {!slice.length && <tr><td colSpan={cols.length} className="ro">ไม่พบข้อมูลตามตัวกรอง</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ gap: 10, alignItems: 'center', marginTop: 10 }}>
        <button className="btn s" onClick={() => setPage(Math.max(0, cur - 1))} disabled={cur === 0}>‹ ก่อนหน้า</button>
        <span className="mu">หน้า {cur + 1} / {pages}</span>
        <button className="btn s" onClick={() => setPage(Math.min(pages - 1, cur + 1))} disabled={cur >= pages - 1}>ถัดไป ›</button>
      </div>
    </>
  );
}

// ตารางคำเก่า→คำปัจจุบัน: ทุกคนดูได้ · ผู้ดูแลระบบเพิ่ม/ลบ/แก้ได้ (ค่าตั้งต้นของระบบแสดงไว้ให้ดู)
function AliasPanel({ custom, setCustom, canManage, toast }) {
  const [draft, setDraft] = useState(() => Object.fromEntries(Object.keys(ALIAS_GROUPS).map((g) => [g, (custom[g] || []).map((p) => [...p])])));
  const [busy, setBusy] = useState(false);
  const edit = (g, i, j, v) => setDraft((x) => ({ ...x, [g]: x[g].map((p, k) => (k === i ? p.map((c, m) => (m === j ? v : c)) : p)) }));
  const swRows = sw.scope === 'all' ? rows : filtered;
  const swEdits = useMemo(() => swapEdits(swRows, staged, sw.a, sw.b, sw.onlyBad), [sw, swRows, staged]);
  const badDates = useMemo(() => rows.filter((r) => isDateSwapped(r, staged)).length, [rows, staged]);

  async function save() {
    setBusy(true);
    try { const r = await api('/api/aliases', { method: 'PUT', body: { custom: draft } }); setCustom(r.custom); toast('บันทึกตารางคำแล้ว'); }
    catch (e) { toast(e.message); }
    setBusy(false);
  }
  return (
    <div className="card">
      <h2>ตารางคำเก่า → คำปัจจุบัน</h2>
      <p className="mu">ใช้ตอนนำเข้าไฟล์ และปุ่ม “แปลงคำเก่า→คำปัจจุบันทั้งตาราง” · คำปัจจุบันควรมีอยู่ในรายการตัวเลือก (Settings) · เทียบไม่สนตัวพิมพ์/ช่องว่าง/เครื่องหมาย{!canManage && ' · เฉพาะผู้ดูแลระบบที่แก้ได้'}</p>
      {Object.entries(ALIAS_GROUPS).map(([g, label]) => (
        <div key={g} style={{ marginBottom: 12 }}>
          <b>{label}</b>
          <div style={{ margin: '4px 0' }}>{(BUILTIN_ALIASES[g] || []).map(([a, b]) => <span key={a} className="tag" style={{ marginRight: 6 }}>{a} → {b}</span>)}{!(BUILTIN_ALIASES[g] || []).length && <span className="mu">ไม่มีค่าตั้งต้น</span>}</div>
          {draft[g].map((p, i) => (
            <div key={i} className="row" style={{ gap: 6, marginBottom: 4, alignItems: 'center' }}>
              <input aria-label={`${label} คำเก่า`} value={p[0]} disabled={!canManage} onChange={(e) => edit(g, i, 0, e.target.value)} placeholder="คำเก่า" />
              <span>→</span>
              <input aria-label={`${label} คำปัจจุบัน`} value={p[1]} disabled={!canManage} onChange={(e) => edit(g, i, 1, e.target.value)} placeholder="คำปัจจุบัน" />
              {canManage && <button className="btn d" onClick={() => setDraft((x) => ({ ...x, [g]: x[g].filter((_, k) => k !== i) }))} aria-label="ลบ">ลบ</button>}
            </div>
          ))}
          {canManage && <button className="btn s" onClick={() => setDraft((x) => ({ ...x, [g]: [...x[g], ['', '']] }))}>+ เพิ่มคำ</button>}
        </div>
      ))}
      {canManage && <button className="btn" onClick={save} disabled={busy}>{busy ? 'กำลังบันทึก...' : 'บันทึกตารางคำ'}</button>}
    </div>
  );
}
