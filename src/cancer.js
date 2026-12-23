'use strict';
/**
 * เพิ่ม ADP CANCER ตามรหัสโรค (เงื่อนไขฟิกตายตัว ไม่มี template)
 *
 * - visit ที่ลง ICD10 กลุ่ม C00-C979 หรือ D45, D471, D472, D473 ใน ovstdiag
 * - ถ้า vn นั้นยังไม่มีรายการใดใน opitemrece ที่ nondrugitems.nhso_adp_code = 'CANCER'
 *   ให้เพิ่ม nondrugitems ที่ nhso_adp_code = 'CANCER' (ที่เปิดใช้งาน) 1 รายการ
 * - ถ้ามีแล้ว ไม่ว่าจะคีย์มือ มาจาก fee_schedule 106 หรือรอบก่อน จะไม่เพิ่มซ้ำ
 *
 * รอบอัตโนมัติตรวจทุก 1 นาที เฉพาะ visit ตั้งแต่ "วันที่เริ่มดีดอัตโนมัติ" ที่ตั้งไว้ เป็นต้นไป
 * (ย้อนหลังมีเป็นหมื่น visit ถ้าไม่จำกัดจะดีดย้อนหลังทั้งหมด)
 * การกดเองบนหน้าจอใช้ช่วงวันที่ที่เลือก
 */
const store = require('./store');
const dbm = require('./db');
const schema = require('./schema');

const CHECK_MIN = 1;
const CHECK_MS = CHECK_MIN * 60 * 1000;
const BATCH = 500;
const MAX_BATCH = 100;
const SP_USE = 'ADD_ca';                 // opitemrece.sp_use ยาวได้ 7 ตัว
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// รหัสโรคที่เข้าเงื่อนไข (เก็บใน ovstdiag แบบไม่มีจุด เช่น C509)
const DIAG = "(LEFT(d.icd10, 3) BETWEEN 'C00' AND 'C97' OR d.icd10 IN ('D45', 'D471', 'D472', 'D473'))";
// OFFSET 0 กัน planner แปลงเป็น semi-join ที่ไล่ข้อมูลทุกปีก่อนกรองวันที่ (เคยช้าจนโดน statement timeout)
const HAS_DIAG = 'EXISTS (SELECT 1 FROM ovstdiag d WHERE d.vn = o.vn AND ' + DIAG + ' OFFSET 0)';
// vn นี้มี ADP CANCER แล้วหรือยัง ดูจากรหัส ADP ไม่ใช่ icode เพราะอาจมีหลาย icode ที่ผูก CANCER
const HAS_CA =
  'EXISTS (SELECT 1 FROM opitemrece x JOIN nondrugitems nx ON nx.icode = x.icode' +
  " WHERE x.vn = o.vn AND nx.nhso_adp_code = 'CANCER')";

let timer = null;
let running = false;
let lastRun = null;
let nextCheck = 0;

function pad2(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function stampOf(d) { return ymd(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
function nowStamp() { return stampOf(new Date()); }

function conf() {
  const c = store.load().cancer || {};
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

/** จำนวน vn ที่ยังรอเพิ่ม */
async function pending(from, to) {
  const db = await dbm.getShared();
  const d = dateWhere(from, to);
  const r = await db.query(
    'SELECT COUNT(*) AS n FROM ovst o WHERE ' + HAS_DIAG + ' AND NOT ' + HAS_CA + d.sql, d.params);
  return Number((r[0] && r[0].n) || 0);
}

async function writeLog(db, rec) {
  try {
    await db.exec(
      'INSERT INTO ' + db.q('adp_auto_log') +
      ' (log_time, vn, hn, fee_schedule_id, room_code, icode, qty, status, message) VALUES (?,?,?,?,?,?,?,?,?)',
      [nowStamp(), rec.vn || '', rec.hn || '', 'CANCER-ICD', rec.depcode || '',
        String(rec.icode || '').slice(0, 30), rec.qty || 0, rec.status, String(rec.message || '').slice(0, 500)]);
  } catch (e) { /* เขียนประวัติไม่ได้ ไม่ควรทำให้รอบล้ม */ }
}

/** เพิ่ม ADP CANCER ให้ vn เดียว ใน transaction เดียว พร้อม officer_activity_log */
async function chargeVn(db, vn, officerId) {
  return db.tx(async (t) => {
    // กันชนกับตัวดีด fee_schedule ที่อาจกำลังเพิ่ม CANCER ให้ vn เดียวกัน (106)
    await t.query('SELECT pg_advisory_xact_lock(hashtext(?))', ['opi:' + vn]);
    const ins = await t.query(
      'INSERT INTO opitemrece (hos_guid, vn, hn, icode, qty, unitprice, vstdate, vsttime,' +
      ' doctor, rxdate, rxtime, dep_code, pttype, income, staff, paidst, last_modified,' +
      ' sum_price, sp_use, idr)' +
      " SELECT '{' || UPPER(gen_random_uuid()::TEXT) || '}', o.vn, o.hn, n.icode, 1, n.price," +
      ' o.vstdate, o.vsttime, dr.doctor, o.vstdate, LOCALTIME(0), o.main_dep, o.pttype,' +
      " n.income, dr.doctor, p.paidst, LOCALTIMESTAMP(0), n.price, '" + SP_USE + "', substr(n.name, 1, 30)" +
      ' FROM ovst o' +
      ' JOIN (SELECT icode, name, price, income FROM nondrugitems' +
      "       WHERE nhso_adp_code = 'CANCER' AND istatus = 'Y' ORDER BY icode LIMIT 1) n ON TRUE" +
      // แพทย์ผู้ลงรหัสโรคมะเร็ง ถ้าไม่มีใช้แพทย์ของ visit
      ' LEFT JOIN LATERAL (SELECT COALESCE((SELECT d.doctor FROM ovstdiag d WHERE d.vn = o.vn AND ' + DIAG +
      '   AND d.doctor IS NOT NULL ORDER BY d.diagtype, d.ovst_diag_id LIMIT 1), o.doctor) AS doctor) dr ON TRUE' +
      ' LEFT OUTER JOIN pttype p ON p.pttype = o.pttype' +
      ' WHERE o.vn = ? AND ' + HAS_DIAG + ' AND NOT ' + HAS_CA +
      ' RETURNING hos_guid, vn, hn, icode, unitprice, dep_code',
      [vn]);
    if (!ins.length) return null;

    const g = String(ins[0].hos_guid);
    const log = await t.exec(
      'INSERT INTO officer_activity_log (officer_activity_log_id, officer_id,' +
      ' officer_activity_log_datetime, officer_activity_log_computer,' +
      ' officer_activity_log_table, officer_activity_log_operation,' +
      ' staff, depcode, officer_activity_log_parent_kv,' +
      ' active_screen_class, officer_activity_log_date)' +
      " SELECT get_serialnumber('officer_activity_log_id'), ?, LOCALTIMESTAMP(0), '" + SP_USE + "'," +
      " 'opitemrece', 'Add', x.staff, x.dep_code, x.vn, '" + SP_USE + "', x.vstdate" +
      ' FROM opitemrece x WHERE x.hos_guid = ?',
      [officerId, g]);
    return { row: ins[0], logged: log.affected || 0 };
  });
}

/**
 * ตรวจและเพิ่มหนึ่งรอบ
 * @param {{from?:string,to?:string,officerId?:string,trigger?:string}} opt
 */
async function runOnce(opt) {
  opt = opt || {};
  if (running) throw new Error('รอบก่อนหน้ายังทำงานไม่เสร็จ กรุณารอสักครู่');
  running = true;
  const started = Date.now();
  const c = conf();
  const summary = {
    at: nowStamp(), trigger: opt.trigger || 'manual', from: opt.from || '', to: opt.to || '',
    scanned: 0, inserted: 0, skipped: 0, logged: 0, errors: 0, remain: 0, elapsedMs: 0, error: ''
  };
  try {
    const db = await dbm.getShared();
    if (db.driver !== 'pg') throw new Error('รองรับเฉพาะฐานข้อมูล PostgreSQL');
    await schema.ensureTables(db);
    const officerId = Number(opt.officerId || c.officerId || 0);
    if (!officerId) throw new Error('ยังไม่ได้กำหนดผู้ใช้ที่จะบันทึกลง officer_activity_log กรุณากดบันทึกการตั้งค่าอีกครั้งขณะเข้าสู่ระบบ');

    const ca = await db.query("SELECT icode FROM nondrugitems WHERE nhso_adp_code = 'CANCER' AND istatus = 'Y' LIMIT 1");
    if (!ca.length) throw new Error("ไม่พบรายการ nondrugitems ที่ nhso_adp_code = 'CANCER' และเปิดใช้งาน");

    const d = dateWhere(opt.from, opt.to);
    let cursor = '';
    for (let b = 0; b < MAX_BATCH; b++) {
      const rows = await db.query(
        'SELECT o.vn FROM ovst o WHERE ' + HAS_DIAG + ' AND NOT ' + HAS_CA + d.sql +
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
          await writeLog(db, {
            vn: vn, hn: out.row.hn, depcode: out.row.dep_code, icode: out.row.icode, qty: 1, status: 'insert',
            message: 'เพิ่ม ADP CANCER ตามรหัสโรค ' + Number(out.row.unitprice || 0) + ' บาท'
          });
        } catch (e) {
          summary.errors++;
          await writeLog(db, { vn: vn, status: 'error', message: 'ADP CANCER: ' + e.message });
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
    try { store.save({ cancer: { lastSummary: summary } }); } catch (e2) { /* ไม่สำคัญพอจะทำให้รอบล้ม */ }
  }
  return summary;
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
    if (s.error) console.error('[cancer] รอบอัตโนมัติล้มเหลว:', s.error);
    else if (s.inserted) console.log('[cancer] รอบอัตโนมัติ ' + s.at + ' · เพิ่ม ADP CANCER ' + s.inserted + ' vn · ค้างอีก ' + s.remain);
  } catch (e) {
    console.error('[cancer] รอบอัตโนมัติล้มเหลว:', e.message);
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
  store.save({ cancer: patch });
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

module.exports = { start, stop, status, runOnce, pending, saveSetting, DIAG, HAS_DIAG, HAS_CA, SP_USE, _test: { chargeVn } };
