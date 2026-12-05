'use strict';
/**
 * เพิ่ม ADP Palliative (เงื่อนไขฟิกตายตัว ไม่มี template)
 *
 * vn ที่มี ICD10 Z515 และ Z718 ทั้งคู่ ต้องมี ADP ครบ 4 ตัว:
 *   - Cons01 (ให้คำแนะนำในการดูแลผู้ป่วย Palliative)
 *   - 55911  (ให้คำปรึกษาโดยพยาบาล > 30 นาที)
 *   - Eva001 (ประเมินอาการผู้ป่วย Palliative)
 *   - 30001  (เยี่ยมบ้าน Palliative care)
 * ขาดตัวไหนเพิ่มตัวนั้น ขาดหลายตัวเพิ่มทุกตัวที่ขาด · มีแล้วไม่เพิ่มซ้ำ
 * ไม่ทำกลุ่มข้าราชการ (OFC, LGO, BKK หรือสิทธิต้นสังกัดข้าราชการ)
 *
 * รอบอัตโนมัติตรวจทุก 1 นาที เฉพาะ visit ตั้งแต่ "วันที่เริ่มดีดอัตโนมัติ" เป็นต้นไป
 * การกดเองบนหน้าจอใช้ช่วงวันที่ที่เลือก
 */
const store = require('./store');
const dbm = require('./db');
const schema = require('./schema');

const CHECK_MIN = 1;
const CHECK_MS = CHECK_MIN * 60 * 1000;
const BATCH = 500;
const MAX_BATCH = 100;
const SP_USE = 'ADD_pc';                 // opitemrece.sp_use ยาวได้ 7 ตัว
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TARGET = '55911';

/** vn นี้มีรหัสโรคนี้หรือยัง (alias ของ ovst ต้องเป็น o) */
function dx(code) {
  return "EXISTS (SELECT 1 FROM ovstdiag d WHERE d.vn = o.vn AND d.icd10 = '" + code + "')";
}
/** vn นี้มี ADP รหัสนี้ใน opitemrece หรือยัง (ไม่สนตัวพิมพ์เล็กใหญ่ เพราะ Cons01 สะกดผสม) */
function adp(code) {
  return 'EXISTS (SELECT 1 FROM opitemrece x JOIN nondrugitems nx ON nx.icode = x.icode' +
    " WHERE x.vn = o.vn AND UPPER(nx.nhso_adp_code) = '" + code.toUpperCase() + "')";
}
const CONS = 'CONS01';
const HAS_Z515 = dx('Z515');
const HAS_Z718 = dx('Z718');
const HAS_CONS = adp(CONS);
const HAS_TARGET = adp(TARGET);
// visit ที่แสดงในทะเบียน / เป็นผู้ป่วย Palliative: ต้องมีรหัสโรค Z515 และ Z718 ทั้งคู่ มีตัวเดียวไม่แสดง
const RELATED = '(' + HAS_Z515 + ' AND ' + HAS_Z718 + ')';
// ADP ที่ vn ต้องมีครบ เรียงตามลำดับการเพิ่ม (Cons01 ก่อน เพราะตัวอื่นใช้แพทย์/ห้องตามแถว Cons01)
const CODES = [
  { code: CONS, label: 'Cons01' },
  { code: TARGET, label: '55911' },
  { code: 'EVA001', label: 'Eva001' },
  { code: '30001', label: '30001' }
];
CODES.forEach(c => { c.has = adp(c.code); });
// มี ADP ครบทุกตัวแล้ว
const HAS_ALL = '(' + CODES.map(c => c.has).join(' AND ') + ')';
const HAS_BOTH = HAS_ALL;
const COND = RELATED;
// ไม่ทำกลุ่มข้าราชการ: hipdata_code OFC / LGO / BKK หรือชื่อสิทธิมี "ข้าราชการ" / "ต้นสังกัด"
// (บางสิทธิต้นสังกัดข้าราชการในฐานไม่ได้ตั้ง hipdata_code จึงต้องดูชื่อด้วย)
const IS_GOV =
  'EXISTS (SELECT 1 FROM pttype pg WHERE pg.pttype = o.pttype AND (' +
  "pg.hipdata_code IN ('OFC', 'LGO', 'BKK') OR pg.name LIKE '%ข้าราชการ%' OR pg.name LIKE '%ต้นสังกัด%'))";
// vn ที่ระบบจะเพิ่มให้จริง: Z515 + Z718 ไม่ใช่ข้าราชการ และยังขาด ADP อย่างน้อย 1 ตัว
const COND_ADD = '(' + RELATED + ' AND NOT ' + IS_GOV + ' AND NOT ' + HAS_ALL + ')';

let timer = null;
let running = false;
let lastRun = null;
let nextCheck = 0;

function pad2(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function stampOf(d) { return ymd(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
function nowStamp() { return stampOf(new Date()); }

function conf() {
  const c = store.load().palliative || {};
  return {
    enabled: !!c.enabled,
    officerId: String(c.officerId || ''),
    fromDate: DATE_RE.test(c.fromDate || '') ? c.fromDate : '',
    lastSummary: c.lastSummary || null
  };
}

function dateWhere(from, to) {
  const sql = [];
  const params = [];
  if (DATE_RE.test(from || '')) { sql.push(' AND o.vstdate >= ?'); params.push(from); }
  if (DATE_RE.test(to || '')) { sql.push(' AND o.vstdate <= ?'); params.push(to); }
  return { sql: sql.join(''), params: params };
}

/** จำนวน vn ที่มี Z515 + Z718 แต่ยังขาด Cons01 หรือ 55911 */
async function pending(from, to) {
  const db = await dbm.getShared();
  const d = dateWhere(from, to);
  const r = await db.query(
    'SELECT COUNT(*) AS n FROM ovst o WHERE ' + COND_ADD + d.sql, d.params);
  return Number((r[0] && r[0].n) || 0);
}

async function writeLog(db, rec) {
  try {
    await db.exec(
      'INSERT INTO ' + db.q('adp_auto_log') +
      ' (log_time, vn, hn, fee_schedule_id, room_code, icode, qty, status, message) VALUES (?,?,?,?,?,?,?,?,?)',
      [nowStamp(), rec.vn || '', rec.hn || '', 'PALLIATIVE', rec.depcode || '',
        String(rec.icode || '').slice(0, 30), rec.qty || 0, rec.status, String(rec.message || '').slice(0, 500)]);
  } catch (e) { /* เขียนประวัติไม่ได้ ไม่ควรทำให้รอบล้ม */ }
}

/**
 * เพิ่ม ADP 1 รหัสให้ vn (ถ้ายังไม่มีรหัสนี้) ภายใน transaction ที่ส่งมา
 * src = SQL ของแถวต้นแบบ (doctor, dep_code) สำหรับเลือกแพทย์/ห้อง ถ้าไม่มีใช้ของ visit
 */
async function insertCode(t, vn, code, src, officerId) {
  const ins = await t.query(
    'INSERT INTO opitemrece (hos_guid, vn, hn, icode, qty, unitprice, vstdate, vsttime,' +
    ' doctor, rxdate, rxtime, dep_code, pttype, income, staff, paidst, last_modified,' +
    ' sum_price, sp_use, idr)' +
    " SELECT '{' || UPPER(gen_random_uuid()::TEXT) || '}', o.vn, o.hn, n.icode, 1, n.price," +
    ' o.vstdate, o.vsttime, COALESCE(px.doctor, o.doctor), o.vstdate, LOCALTIME(0),' +
    ' COALESCE(px.dep_code, o.main_dep), o.pttype, n.income, COALESCE(px.doctor, o.doctor), p.paidst,' +
    " LOCALTIMESTAMP(0), n.price, '" + SP_USE + "', substr(n.name, 1, 30)" +
    ' FROM ovst o' +
    ' JOIN (SELECT icode, name, price, income FROM nondrugitems' +
    "       WHERE UPPER(nhso_adp_code) = '" + code + "' AND istatus = 'Y' ORDER BY icode LIMIT 1) n ON TRUE" +
    ' LEFT JOIN LATERAL (' + src + ') px ON TRUE' +
    ' LEFT OUTER JOIN pttype p ON p.pttype = o.pttype' +
    ' WHERE o.vn = ? AND ' + RELATED + ' AND NOT ' + IS_GOV + ' AND NOT ' + adp(code) +
    ' RETURNING hos_guid, vn, hn, icode, unitprice, dep_code',
    [vn]);
  if (!ins.length) return null;
  const row = ins[0];
  const log = await t.exec(
    'INSERT INTO officer_activity_log (officer_activity_log_id, officer_id,' +
    ' officer_activity_log_datetime, officer_activity_log_computer,' +
    ' officer_activity_log_table, officer_activity_log_operation,' +
    ' staff, depcode, officer_activity_log_parent_kv,' +
    ' active_screen_class, officer_activity_log_date)' +
    " SELECT get_serialnumber('officer_activity_log_id'), ?, LOCALTIMESTAMP(0), '" + SP_USE + "'," +
    " 'opitemrece', 'Add', x.staff, x.dep_code, x.vn, '" + SP_USE + "', x.vstdate" +
    ' FROM opitemrece x WHERE x.hos_guid = ?',
    [officerId, String(row.hos_guid)]);
  return { row: row, logged: log.affected || 0 };
}

// แพทย์/ห้องของ Cons01: แพทย์ที่ลง Z515 (ถ้าไม่มีใช้ของ visit)
const SRC_CONS =
  "SELECT d.doctor, NULL::varchar AS dep_code FROM ovstdiag d WHERE d.vn = o.vn AND d.icd10 IN ('Z515', 'Z718')" +
  " AND COALESCE(d.doctor, '') <> '' ORDER BY (d.icd10 = 'Z515') DESC, d.ovst_diag_id LIMIT 1";
// แพทย์/ห้องของ 55911, Eva001, 30001: ตามแถว Cons01 (ผู้ให้คำแนะนำ Palliative)
const SRC_TARGET =
  'SELECT x.doctor, x.dep_code FROM opitemrece x JOIN nondrugitems nx ON nx.icode = x.icode' +
  " WHERE x.vn = o.vn AND UPPER(nx.nhso_adp_code) = '" + CONS + "' ORDER BY x.rxdate, x.rxtime LIMIT 1";
CODES.forEach(c => { c.src = c.code === CONS ? SRC_CONS : SRC_TARGET; });

/**
 * เติม ADP ที่ขาดให้ vn เดียว ใน transaction เดียว
 * ไล่ตาม CODES: ตัวไหนยังไม่มีเพิ่มตัวนั้น (Cons01 ก่อน)
 * คืน { added: [{label, row}], logged } หรือ null ถ้าไม่ได้เพิ่มอะไร
 */
async function chargeVn(db, vn, officerId) {
  return db.tx(async (t) => {
    await t.query('SELECT pg_advisory_xact_lock(hashtext(?))', ['opi:' + vn]);
    const added = [];
    let logged = 0;
    for (const c of CODES) {
      const r = await insertCode(t, vn, c.code, c.src, officerId);
      if (r) { added.push({ label: c.label, row: r.row }); logged += r.logged; }
    }
    return added.length ? { added: added, logged: logged } : null;
  });
}

function emptyAdded() {
  const o = {};
  CODES.forEach(c => { o[c.label] = 0; });
  return o;
}

async function runOnce(opt) {
  opt = opt || {};
  if (running) throw new Error('รอบก่อนหน้ายังทำงานไม่เสร็จ กรุณารอสักครู่');
  running = true;
  const started = Date.now();
  const c = conf();
  const summary = {
    at: nowStamp(), trigger: opt.trigger || 'manual', from: opt.from || '', to: opt.to || '',
    scanned: 0, inserted: 0, added: emptyAdded(), skipped: 0, logged: 0, errors: 0, remain: 0,
    elapsedMs: 0, error: ''
  };
  try {
    const db = await dbm.getShared();
    if (db.driver !== 'pg') throw new Error('รองรับเฉพาะฐานข้อมูล PostgreSQL');
    await schema.ensureTables(db);
    const officerId = Number(opt.officerId || c.officerId || 0);
    if (!officerId) throw new Error('ยังไม่ได้กำหนดผู้ใช้ที่จะบันทึกลง officer_activity_log กรุณากดบันทึกการตั้งค่าอีกครั้งขณะเข้าสู่ระบบ');
    for (const c of CODES) {
      const it = await db.query("SELECT icode FROM nondrugitems WHERE UPPER(nhso_adp_code) = '" + c.code + "' AND istatus = 'Y' LIMIT 1");
      if (!it.length) throw new Error('ไม่พบรายการ nondrugitems ที่เปิดใช้งานของ ADP ' + c.label);
    }

    const d = dateWhere(opt.from, opt.to);
    let cursor = '';
    for (let b = 0; b < MAX_BATCH; b++) {
      const rows = await db.query(
        'SELECT o.vn FROM ovst o WHERE ' + COND_ADD + d.sql +
        ' AND o.vn > ? ORDER BY o.vn LIMIT ' + BATCH, d.params.concat([cursor]));
      if (!rows.length) break;
      cursor = String(rows[rows.length - 1].vn);
      for (const r of rows) {
        const vn = String(r.vn);
        summary.scanned++;
        try {
          const out = await chargeVn(db, vn, officerId);
          if (!out) { summary.skipped++; continue; }
          summary.inserted++;
          summary.logged += out.logged;
          const lacked = out.added.map(a => a.label).join(', ');
          for (const a of out.added) {
            summary.added[a.label] = (summary.added[a.label] || 0) + 1;
            await writeLog(db, {
              vn: vn, hn: a.row.hn, depcode: a.row.dep_code, icode: a.row.icode, qty: 1, status: 'insert',
              message: 'เพิ่ม ADP ' + a.label + ' (Palliative: Z515 + Z718 · ขาด ' + lacked + ') ' +
                Number(a.row.unitprice || 0) + ' บาท'
            });
          }
        } catch (e) {
          summary.errors++;
          await writeLog(db, { vn: vn, status: 'error', message: 'ADP Palliative: ' + e.message });
        }
      }
      if (rows.length < BATCH) break;
    }
    summary.remain = await pending(opt.from, opt.to);
  } catch (e) {
    summary.error = e.message;
  } finally {
    running = false;
    summary.elapsedMs = Date.now() - started;
    lastRun = summary;
    try { store.save({ palliative: { lastSummary: summary } }); } catch (e2) { /* ไม่สำคัญพอจะทำให้รอบล้ม */ }
  }
  return summary;
}

function addedText(a) {
  return CODES.map(c => c.label + ' ' + ((a && a[c.label]) || 0)).join(', ');
}

// ---------------------------------------------------------------- ตัวตรวจสอบอัตโนมัติ
function stop() {
  if (timer) { clearInterval(timer); timer = null; }
  nextCheck = 0;
}

async function tick() {
  const c = conf();
  if (!c.enabled) { stop(); return; }
  nextCheck = Date.now() + CHECK_MS;
  if (running) return;
  try {
    const s = await runOnce({ from: c.fromDate, trigger: 'auto' });
    if (s.error) console.error('[palliative] รอบอัตโนมัติล้มเหลว:', s.error);
    else if (s.inserted) console.log('[palliative] รอบอัตโนมัติ ' + s.at + ' · เติม ' + s.inserted + ' vn (' + addedText(s.added) + ') · ค้างอีก ' + s.remain);
  } catch (e) {
    console.error('[palliative] รอบอัตโนมัติล้มเหลว:', e.message);
  }
}

function start() {
  stop();
  if (!conf().enabled) return;
  nextCheck = Date.now() + CHECK_MS;
  timer = setInterval(() => { tick().catch(() => {}); }, CHECK_MS);
  timer.unref();
}

function saveSetting(patch) {
  store.save({ palliative: patch });
  start();
  return status();
}

function status() {
  const c = conf();
  return {
    enabled: c.enabled,
    checkEveryMin: CHECK_MIN,
    officerId: c.officerId,
    fromDate: c.fromDate,
    busy: running,
    nextCheckAt: c.enabled && nextCheck ? stampOf(new Date(nextCheck)) : '',
    lastRun: lastRun || c.lastSummary || null
  };
}

module.exports = {
  start, stop, status, runOnce, pending, saveSetting,
  HAS_Z515, HAS_Z718, HAS_CONS, HAS_TARGET, HAS_BOTH, HAS_ALL, CODES, COND, IS_GOV, COND_ADD, RELATED, TARGET, SP_USE,
  _test: { chargeVn, insertCode, SRC_CONS, SRC_TARGET }
};
