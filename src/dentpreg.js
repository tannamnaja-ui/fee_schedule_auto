'use strict';
/**
 * เพิ่ม ADP ทันตกรรมหญิงตั้งครรภ์ (เงื่อนไขฟิกตายตัว ไม่มี template)
 *
 * ADP ที่ต้องมีคู่กันใน vn เดียว
 *   30008 = ANC ตรวจสุขภาพช่องปาก, 30009 = ANC ขัด/ขูดหินน้ำลาย ทำความสะอาดฟัน
 * - visit ที่มีอย่างใดอย่างหนึ่งใน opitemrece (ดูจาก nondrugitems.nhso_adp_code) แต่ยังไม่ครบคู่
 *   ให้เพิ่มตัวที่ขาด (nondrugitems ที่เปิดใช้งานของรหัสนั้น 1 รายการ)
 * - ครบทั้งคู่แล้ว ไม่เพิ่ม
 * - ทำเฉพาะสิทธิ UCS / WEL และผู้ป่วยสัญชาติไทยเท่านั้น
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
const SP_USE = 'ADD_dp';                 // opitemrece.sp_use ยาวได้ 7 ตัว
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CODES = ['30008', '30009'];
const CODE_NAME = { '30008': 'ตรวจสุขภาพช่องปาก', '30009': 'ขัดทำความสะอาดฟัน' };

/** vn นี้มี ADP รหัสนี้แล้วหรือยัง (alias ของ ovst ต้องเป็น o) */
function has(code) {
  return 'EXISTS (SELECT 1 FROM opitemrece x JOIN nondrugitems nx ON nx.icode = x.icode' +
    " WHERE x.vn = o.vn AND nx.nhso_adp_code = '" + code + "')";
}
const HAS_ANY = '(' + has('30008') + ' OR ' + has('30009') + ')';
const HAS_BOTH = '(' + has('30008') + ' AND ' + has('30009') + ')';
// ทำเฉพาะสิทธิ UCS / WEL (pttype.hipdata_code) และเป็นคนไทย (patient.citizenship = 99 สัญชาติไทย)
const RIGHT_OK = "EXISTS (SELECT 1 FROM pttype pe WHERE pe.pttype = o.pttype AND pe.hipdata_code IN ('UCS', 'WEL') OFFSET 0)";
const THAI_OK = "EXISTS (SELECT 1 FROM patient pq WHERE pq.hn = o.hn AND TRIM(pq.citizenship) = '99' OFFSET 0)";
// OFFSET 0 กัน planner แปลงเป็น semi-join ที่ไล่ข้อมูลทุกปีก่อนกรองวันที่ (เคยช้าจนโดน statement timeout)
const ELIG = '(' + RIGHT_OK + ' AND ' + THAI_OK + ')';

let timer = null;
let running = false;
let lastRun = null;
let nextCheck = 0;

function pad2(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function stampOf(d) { return ymd(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
function nowStamp() { return stampOf(new Date()); }

function conf() {
  const c = store.load().dentpreg || {};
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

/** จำนวน vn ที่ยังไม่ครบคู่ */
async function pending(from, to) {
  const db = await dbm.getShared();
  const d = dateWhere(from, to);
  const r = await db.query(
    'SELECT COUNT(*) AS n FROM ovst o WHERE ' + HAS_ANY + ' AND NOT ' + HAS_BOTH + ' AND ' + ELIG + d.sql, d.params);
  return Number((r[0] && r[0].n) || 0);
}

async function writeLog(db, rec) {
  try {
    await db.exec(
      'INSERT INTO ' + db.q('adp_auto_log') +
      ' (log_time, vn, hn, fee_schedule_id, room_code, icode, qty, status, message) VALUES (?,?,?,?,?,?,?,?,?)',
      [nowStamp(), rec.vn || '', rec.hn || '', 'DENT-ANC', rec.depcode || '',
        String(rec.icode || '').slice(0, 30), rec.qty || 0, rec.status, String(rec.message || '').slice(0, 500)]);
  } catch (e) { /* เขียนประวัติไม่ได้ ไม่ควรทำให้รอบล้ม */ }
}

/**
 * เพิ่มตัวที่ขาดของ vn เดียว ใน transaction เดียว
 * แพทย์/ห้อง/ผู้บันทึก ใช้ตามแถวของอีกรหัสที่มีอยู่แล้วใน vn นั้น (ทันตแพทย์คนเดียวกัน) ถ้าไม่มีใช้ของ visit
 */
async function chargeVn(db, vn, officerId) {
  return db.tx(async (t) => {
    await t.query('SELECT pg_advisory_xact_lock(hashtext(?))', ['opi:' + vn]);
    const added = [];
    for (const code of CODES) {
      const other = code === '30008' ? '30009' : '30008';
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
        "       WHERE nhso_adp_code = ? AND istatus = 'Y' ORDER BY icode LIMIT 1) n ON TRUE" +
        ' LEFT JOIN LATERAL (SELECT x.doctor, x.dep_code FROM opitemrece x JOIN nondrugitems nx ON nx.icode = x.icode' +
        '   WHERE x.vn = o.vn AND nx.nhso_adp_code = ? ORDER BY x.rxdate, x.rxtime LIMIT 1) px ON TRUE' +
        ' LEFT OUTER JOIN pttype p ON p.pttype = o.pttype' +
        ' WHERE o.vn = ? AND ' + has(other) + ' AND NOT ' + has(code) + ' AND ' + ELIG +
        ' RETURNING hos_guid, vn, hn, icode, unitprice, dep_code',
        [code, other, vn]);
      if (!ins.length) continue;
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
      added.push({ code: code, row: row, logged: log.affected || 0 });
    }
    return added;
  });
}

async function runOnce(opt) {
  opt = opt || {};
  if (running) throw new Error('รอบก่อนหน้ายังทำงานไม่เสร็จ กรุณารอสักครู่');
  running = true;
  const started = Date.now();
  const c = conf();
  const summary = {
    at: nowStamp(), trigger: opt.trigger || 'manual', from: opt.from || '', to: opt.to || '',
    scanned: 0, vns: 0, inserted: 0, added30008: 0, added30009: 0, skipped: 0, logged: 0,
    errors: 0, remain: 0, elapsedMs: 0, error: ''
  };
  try {
    const db = await dbm.getShared();
    if (db.driver !== 'pg') throw new Error('รองรับเฉพาะฐานข้อมูล PostgreSQL');
    await schema.ensureTables(db);
    const officerId = Number(opt.officerId || c.officerId || 0);
    if (!officerId) throw new Error('ยังไม่ได้กำหนดผู้ใช้ที่จะบันทึกลง officer_activity_log กรุณากดบันทึกการตั้งค่าอีกครั้งขณะเข้าสู่ระบบ');

    const items = await db.query(
      "SELECT DISTINCT nhso_adp_code AS c FROM nondrugitems WHERE nhso_adp_code IN ('30008','30009') AND istatus = 'Y'");
    const okCodes = items.map(r => String(r.c));
    const lack = CODES.filter(x => okCodes.indexOf(x) < 0);
    if (lack.length) throw new Error('ไม่พบรายการ nondrugitems ที่เปิดใช้งานของ ADP ' + lack.join(', '));

    const d = dateWhere(opt.from, opt.to);
    let cursor = '';
    for (let b = 0; b < MAX_BATCH; b++) {
      const rows = await db.query(
        'SELECT o.vn FROM ovst o WHERE ' + HAS_ANY + ' AND NOT ' + HAS_BOTH + ' AND ' + ELIG + d.sql +
        ' AND o.vn > ? ORDER BY o.vn LIMIT ' + BATCH, d.params.concat([cursor]));
      if (!rows.length) break;
      cursor = String(rows[rows.length - 1].vn);
      for (const r of rows) {
        const vn = String(r.vn);
        summary.scanned++;
        try {
          const added = await chargeVn(db, vn, officerId);
          if (!added.length) { summary.skipped++; continue; }
          summary.vns++;
          for (const a of added) {
            summary.inserted++;
            summary['added' + a.code]++;
            summary.logged += a.logged;
            await writeLog(db, {
              vn: vn, hn: a.row.hn, depcode: a.row.dep_code, icode: a.row.icode, qty: 1, status: 'insert',
              message: 'เพิ่ม ADP ' + a.code + ' ' + CODE_NAME[a.code] + ' (ทันตกรรมหญิงตั้งครรภ์ ที่ขาด) ' +
                Number(a.row.unitprice || 0) + ' บาท'
            });
          }
        } catch (e) {
          summary.errors++;
          await writeLog(db, { vn: vn, status: 'error', message: 'ADP ทันตกรรมหญิงตั้งครรภ์: ' + e.message });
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
    try { store.save({ dentpreg: { lastSummary: summary } }); } catch (e2) { /* ไม่สำคัญพอจะทำให้รอบล้ม */ }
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
    if (s.error) console.error('[dentpreg] รอบอัตโนมัติล้มเหลว:', s.error);
    else if (s.inserted) console.log('[dentpreg] รอบอัตโนมัติ ' + s.at + ' · เพิ่ม ' + s.inserted + ' รายการ ใน ' + s.vns + ' vn · ค้างอีก ' + s.remain);
  } catch (e) {
    console.error('[dentpreg] รอบอัตโนมัติล้มเหลว:', e.message);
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
  store.save({ dentpreg: patch });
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
  has, HAS_ANY, HAS_BOTH, RIGHT_OK, THAI_OK, ELIG, CODES, CODE_NAME, SP_USE, _test: { chargeVn }
};
