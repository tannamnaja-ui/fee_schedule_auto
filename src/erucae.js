'use strict';
/**
 * เพิ่ม ucae_type_code ของ ER คุณภาพ (เงื่อนไขฟิกตายตัว ไม่มี template)
 *
 * visit ที่เข้าเงื่อนไข
 *   - มี visit_pttype สิทธิ UCS หรือ WEL (pttype.hipdata_code)
 *   - ovst.pt_priority IN (4, 5) (Semi-Urgent / Non-Urgent)
 *   - vsttime อยู่ในช่วงเวลา ER คุณภาพ (ตั้งค่าได้ ค่าเริ่มต้น)
 *       จันทร์-ศุกร์        16:30-20:30
 *       เสาร์-อาทิตย์ รอบ 1  08:00-12:30
 *       เสาร์-อาทิตย์ รอบ 2  16:30-20:30
 *     (นอกช่วงเวลาไม่ทำ)
 *
 * สิ่งที่ทำ
 *   1) visit_pttype.nhso_ucae_type_code (เฉพาะแถวสิทธิ UCS/WEL ที่ยังว่าง)
 *        โรคหลัก (ovstdiag diagtype 1) ขึ้นต้น S หรือ T -> 'A' อุบัติเหตุ
 *        นอกนั้น                                    -> 'E' ฉุกเฉิน
 *      ยังไม่ลงโรคหลักจะรอก่อน · มีค่าอยู่แล้วไม่ทับ
 *   2) ADP ER คุณภาพ (nhso_adp_code 'ER-EXT') ใน opitemrece ถ้ายังไม่มี
 *   3) ถ้ามี ADP WALKIN ใน opitemrece ให้ลบออก (ใช้ ER-EXT แทน)
 *      ไม่เพิ่มถ้าแถวสิทธิ UCS/WEL ถูกตั้ง UC/AE เป็นค่าอื่นที่ไม่ใช่ A/E ไว้แล้ว (เช่น O, I, C, -)
 *
 * รอบอัตโนมัติตรวจทุก 1 นาที เฉพาะ visit ตั้งแต่ "วันที่เริ่มดีดอัตโนมัติ" เป็นต้นไป
 */
const store = require('./store');
const dbm = require('./db');
const schema = require('./schema');

const CHECK_MIN = 1;
const CHECK_MS = CHECK_MIN * 60 * 1000;
const BATCH = 500;
const MAX_BATCH = 100;
const SP_USE = 'ADD_er';                 // opitemrece.sp_use ยาวได้ 7 ตัว
const LOG_ID = 'ER-UCAE';
const ADP_CODE = 'ER-EXT';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const DEFAULT_TIMES = {
  wdFrom: '16:30', wdTo: '20:30',      // จันทร์-ศุกร์
  we1From: '08:00', we1To: '12:30',    // เสาร์-อาทิตย์ รอบ 1
  we2From: '16:30', we2To: '20:30'     // เสาร์-อาทิตย์ รอบ 2
};

/** ตรวจและเติมค่าเวลาให้ครบ (ค่าไม่ถูกต้องใช้ค่าเริ่มต้น) */
function normTimes(t) {
  t = t || {};
  const out = {};
  for (const k of Object.keys(DEFAULT_TIMES)) out[k] = TIME_RE.test(String(t[k] || '')) ? String(t[k]) : DEFAULT_TIMES[k];
  return out;
}

/** ตรวจค่าเวลาที่ผู้ใช้ส่งมา คืนข้อความผิดพลาด หรือ '' ถ้าใช้ได้ */
function validateTimes(t) {
  const names = {
    wd: 'จันทร์-ศุกร์', we1: 'เสาร์-อาทิตย์ รอบที่ 1', we2: 'เสาร์-อาทิตย์ รอบที่ 2'
  };
  for (const g of ['wd', 'we1', 'we2']) {
    const a = String((t || {})[g + 'From'] || ''), b = String((t || {})[g + 'To'] || '');
    if (!TIME_RE.test(a) || !TIME_RE.test(b)) return 'กรุณาระบุเวลา ' + names[g] + ' ให้ครบ (ชั่วโมง:นาที)';
    if (a > b) return 'เวลาเริ่มของ ' + names[g] + ' ต้องไม่เกินเวลาสิ้นสุด';
  }
  return '';
}

// ---------------------------------------------------------------- SQL (alias ของ ovst ต้องเป็น o)
const RIGHT_CODES = "('UCS', 'WEL')";
// มีแถว visit_pttype สิทธิ UCS/WEL
// OFFSET 0 กัน planner แปลงเป็น semi-join ที่ไล่ข้อมูลทุกปีก่อนกรองวันที่ (เคยช้าจนโดน statement timeout)
const HAS_RIGHT =
  'EXISTS (SELECT 1 FROM visit_pttype vr JOIN pttype pr ON pr.pttype = vr.pttype' +
  ' WHERE vr.vn = o.vn AND pr.hipdata_code IN ' + RIGHT_CODES + ' OFFSET 0)';
// แถวสิทธิ UCS/WEL ที่ UC/AE ยังว่าง
const NEED_UCAE =
  'EXISTS (SELECT 1 FROM visit_pttype vr JOIN pttype pr ON pr.pttype = vr.pttype' +
  ' WHERE vr.vn = o.vn AND pr.hipdata_code IN ' + RIGHT_CODES +
  " AND COALESCE(TRIM(vr.nhso_ucae_type_code), '') = '')";
// แถวสิทธิ UCS/WEL ที่ถูกตั้งเป็นค่าอื่นไว้ (ไม่ใช่ A/E) -> ไม่ใช่ ER คุณภาพ ไม่เพิ่ม ADP
const OTHER_UCAE =
  'EXISTS (SELECT 1 FROM visit_pttype vr JOIN pttype pr ON pr.pttype = vr.pttype' +
  ' WHERE vr.vn = o.vn AND pr.hipdata_code IN ' + RIGHT_CODES +
  " AND COALESCE(TRIM(vr.nhso_ucae_type_code), '') NOT IN ('', 'A', 'E'))";
// โรคหลักของ visit
const PDX = "(SELECT d.icd10 FROM ovstdiag d WHERE d.vn = o.vn AND TRIM(d.diagtype) = '1' ORDER BY d.ovst_diag_id LIMIT 1)";
const HAS_PDX = "EXISTS (SELECT 1 FROM ovstdiag d WHERE d.vn = o.vn AND TRIM(d.diagtype) = '1')";
const WANT = "(CASE WHEN UPPER(LEFT(" + PDX + ", 1)) IN ('S', 'T') THEN 'A' ELSE 'E' END)";
const HAS_ADP =
  'EXISTS (SELECT 1 FROM opitemrece x JOIN nondrugitems nx ON nx.icode = x.icode' +
  " WHERE x.vn = o.vn AND UPPER(nx.nhso_adp_code) = '" + ADP_CODE + "')";
// ADP WALKIN (OP Anywhere 101/102) ต้องเอาออกเมื่อเป็น ER คุณภาพ แล้วใช้ ER-EXT แทน
const WALKIN_CODE = 'WALKIN';
const HAS_WALKIN =
  'EXISTS (SELECT 1 FROM opitemrece x JOIN nondrugitems nx ON nx.icode = x.icode' +
  " WHERE x.vn = o.vn AND UPPER(nx.nhso_adp_code) = '" + WALKIN_CODE + "')";

/** เงื่อนไขช่วงเวลา จากค่าที่ผ่าน normTimes แล้ว (เป็น HH:MM ล้วน จึงฝังลง SQL ได้) */
function timeOk(t) {
  const hm = "to_char(o.vsttime, 'HH24:MI')";
  const dow = 'EXTRACT(ISODOW FROM o.vstdate)';
  return '((' + dow + " BETWEEN 1 AND 5 AND " + hm + " BETWEEN '" + t.wdFrom + "' AND '" + t.wdTo + "')" +
    ' OR (' + dow + ' IN (6, 7) AND (' +
    hm + " BETWEEN '" + t.we1From + "' AND '" + t.we1To + "' OR " +
    hm + " BETWEEN '" + t.we2From + "' AND '" + t.we2To + "')))";
}

// ระดับความเร่งด่วน (ovst.pt_priority) 4 = Semi-Urgent, 5 = Non-Urgent
const PRIORITY_OK = 'o.pt_priority IN (4, 5)';

/** visit ที่เข้าเงื่อนไข ER คุณภาพ (สิทธิ + ระดับความเร่งด่วน + เวลา) */
function base(t) { return '(' + HAS_RIGHT + ' AND ' + PRIORITY_OK + ' AND ' + timeOk(t) + ')'; }
/** ยังมีงานให้ทำ: ใส่ UC/AE ได้ (มีโรคหลักแล้ว) หรือยังไม่มี ER-EXT หรือยังมี WALKIN ค้าง */
function todo(t) {
  return '(' + base(t) + ' AND ((' + NEED_UCAE + ' AND ' + HAS_PDX + ') OR (NOT ' + OTHER_UCAE +
    ' AND (NOT ' + HAS_ADP + ' OR ' + HAS_WALKIN + '))))';
}

let timer = null;
let running = false;
let lastRun = null;
let nextCheck = 0;

function pad2(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function stampOf(d) { return ymd(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
function nowStamp() { return stampOf(new Date()); }

function conf() {
  const c = store.load().erucae || {};
  return {
    enabled: !!c.enabled,
    officerId: String(c.officerId || ''),
    fromDate: DATE_RE.test(c.fromDate || '') ? c.fromDate : '',
    times: normTimes(c.times),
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

/** จำนวน vn ที่ยังมีงานให้ทำ */
async function pending(from, to) {
  const db = await dbm.getShared();
  const d = dateWhere(from, to);
  const r = await db.query('SELECT COUNT(*) AS n FROM ovst o WHERE ' + todo(conf().times) + d.sql, d.params);
  return Number((r[0] && r[0].n) || 0);
}

async function writeLog(db, rec) {
  try {
    await db.exec(
      'INSERT INTO ' + db.q('adp_auto_log') +
      ' (log_time, vn, hn, fee_schedule_id, room_code, icode, qty, status, message) VALUES (?,?,?,?,?,?,?,?,?)',
      [nowStamp(), rec.vn || '', rec.hn || '', LOG_ID, rec.depcode || '',
        String(rec.icode || '').slice(0, 30), rec.qty || 0, rec.status, String(rec.message || '').slice(0, 500)]);
  } catch (e) { /* เขียนประวัติไม่ได้ ไม่ควรทำให้รอบล้ม */ }
}

async function activityLog(t, officerId, table, op, vn) {
  const r = await t.exec(
    'INSERT INTO officer_activity_log (officer_activity_log_id, officer_id,' +
    ' officer_activity_log_datetime, officer_activity_log_computer,' +
    ' officer_activity_log_table, officer_activity_log_operation,' +
    ' staff, depcode, officer_activity_log_parent_kv,' +
    ' active_screen_class, officer_activity_log_date)' +
    " SELECT get_serialnumber('officer_activity_log_id'), ?, LOCALTIMESTAMP(0), '" + SP_USE + "'," +
    " ?, ?, o.doctor, o.main_dep, o.vn, '" + SP_USE + "', o.vstdate" +
    ' FROM ovst o WHERE o.vn = ?',
    [officerId, table, op, vn]);
  return r.affected || 0;
}

/**
 * ทำงานให้ vn เดียวใน transaction เดียว
 * คืน { ucae: 'A'|'E'|'', ucaeRows, adp: row|null, hn, depcode, logged } หรือ null ถ้าไม่ได้ทำอะไร
 */
async function chargeVn(db, vn, officerId, times) {
  const t0 = normTimes(times);
  return db.tx(async (t) => {
    await t.query('SELECT pg_advisory_xact_lock(hashtext(?))', ['opi:' + vn]);
    let logged = 0;

    // 1) UC/AE ของแถวสิทธิ UCS/WEL ที่ยังว่าง
    const up = await t.query(
      'UPDATE visit_pttype vp SET nhso_ucae_type_code = ' + WANT + ', update_datetime = LOCALTIMESTAMP(0)' +
      ' FROM ovst o, pttype pr' +
      ' WHERE vp.vn = o.vn AND o.vn = ? AND pr.pttype = vp.pttype AND pr.hipdata_code IN ' + RIGHT_CODES +
      " AND COALESCE(TRIM(vp.nhso_ucae_type_code), '') = ''" +
      ' AND ' + HAS_PDX + ' AND ' + timeOk(t0) +
      ' RETURNING vp.pttype, vp.nhso_ucae_type_code, o.hn, o.main_dep',
      [vn]);
    if (up.length) logged += await activityLog(t, officerId, 'visit_pttype', 'Edit', vn);

    // 2) ADP ER คุณภาพ ถ้ายังไม่มี (สิทธิของรายการใช้แถว UCS/WEL)
    const ins = await t.query(
      'INSERT INTO opitemrece (hos_guid, vn, hn, icode, qty, unitprice, vstdate, vsttime,' +
      ' doctor, rxdate, rxtime, dep_code, pttype, income, staff, paidst, last_modified,' +
      ' sum_price, sp_use, idr)' +
      " SELECT '{' || UPPER(gen_random_uuid()::TEXT) || '}', o.vn, o.hn, n.icode, 1, n.price," +
      ' o.vstdate, o.vsttime, dr.doctor, o.vstdate, LOCALTIME(0), o.main_dep, rt.pttype,' +
      " n.income, dr.doctor, p.paidst, LOCALTIMESTAMP(0), n.price, '" + SP_USE + "', substr(n.name, 1, 30)" +
      ' FROM ovst o' +
      ' JOIN (SELECT icode, name, price, income FROM nondrugitems' +
      "       WHERE UPPER(nhso_adp_code) = '" + ADP_CODE + "' AND istatus = 'Y' ORDER BY icode LIMIT 1) n ON TRUE" +
      ' JOIN LATERAL (SELECT vr.pttype FROM visit_pttype vr JOIN pttype pr ON pr.pttype = vr.pttype' +
      '   WHERE vr.vn = o.vn AND pr.hipdata_code IN ' + RIGHT_CODES + ' ORDER BY vr.pttype_number LIMIT 1) rt ON TRUE' +
      // แพทย์ผู้ลงโรคหลัก ถ้าไม่มีใช้แพทย์ของ visit
      " LEFT JOIN LATERAL (SELECT COALESCE((SELECT d.doctor FROM ovstdiag d WHERE d.vn = o.vn AND d.doctor IS NOT NULL" +
      "   ORDER BY (TRIM(d.diagtype) = '1') DESC, d.ovst_diag_id LIMIT 1), o.doctor) AS doctor) dr ON TRUE" +
      ' LEFT OUTER JOIN pttype p ON p.pttype = rt.pttype' +
      ' WHERE o.vn = ? AND ' + base(t0) + ' AND NOT ' + HAS_ADP + ' AND NOT ' + OTHER_UCAE +
      ' RETURNING hos_guid, vn, hn, icode, unitprice, dep_code',
      [vn]);
    if (ins.length) logged += await activityLog(t, officerId, 'opitemrece', 'Add', vn);

    // 3) ลบ ADP WALKIN เมื่อ vn มี ER-EXT แล้ว (เพิ่งเพิ่มในขั้น 2 หรือมีอยู่ก่อน)
    //    ไม่แตะ ovst_fee_schedule: guid เดิมยังผูกอยู่ ตัวดีด fee_schedule จึงไม่เพิ่ม WALKIN กลับ
    const del = await t.query(
      'DELETE FROM opitemrece x USING nondrugitems nx, ovst o' +
      " WHERE nx.icode = x.icode AND UPPER(nx.nhso_adp_code) = '" + WALKIN_CODE + "'" +
      ' AND x.vn = ? AND o.vn = x.vn AND ' + base(t0) + ' AND NOT ' + OTHER_UCAE + ' AND ' + HAS_ADP +
      ' RETURNING x.hos_guid, x.icode, x.qty, x.sum_price, x.sp_use, x.dep_code, x.hn',
      [vn]);
    if (del.length) logged += await activityLog(t, officerId, 'opitemrece', 'Delete', vn);

    if (!up.length && !ins.length && !del.length) return null;
    return {
      ucae: up.length ? String(up[0].nhso_ucae_type_code || '').trim() : '',
      ucaeRows: up.length,
      adp: ins.length ? ins[0] : null,
      walkin: del,
      hn: String((up[0] && up[0].hn) || (ins[0] && ins[0].hn) || (del[0] && del[0].hn) || ''),
      depcode: String((up[0] && up[0].main_dep) || (ins[0] && ins[0].dep_code) || (del[0] && del[0].dep_code) || ''),
      logged: logged
    };
  });
}

/**
 * ตรวจและทำหนึ่งรอบ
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
    scanned: 0, done: 0, setA: 0, setE: 0, addedAdp: 0, removedWalkin: 0, skipped: 0, logged: 0, errors: 0, remain: 0,
    elapsedMs: 0, error: ''
  };
  try {
    const db = await dbm.getShared();
    if (db.driver !== 'pg') throw new Error('รองรับเฉพาะฐานข้อมูล PostgreSQL');
    await schema.ensureTables(db);
    const officerId = Number(opt.officerId || c.officerId || 0);
    if (!officerId) throw new Error('ยังไม่ได้กำหนดผู้ใช้ที่จะบันทึกลง officer_activity_log กรุณากดบันทึกการตั้งค่าอีกครั้งขณะเข้าสู่ระบบ');
    const it = await db.query("SELECT icode FROM nondrugitems WHERE UPPER(nhso_adp_code) = '" + ADP_CODE + "' AND istatus = 'Y' LIMIT 1");
    if (!it.length) throw new Error('ไม่พบรายการ nondrugitems ที่เปิดใช้งานของ ADP ' + ADP_CODE);

    const d = dateWhere(opt.from, opt.to);
    const cond = todo(c.times);
    let cursor = '';
    for (let b = 0; b < MAX_BATCH; b++) {
      const rows = await db.query(
        'SELECT o.vn FROM ovst o WHERE ' + cond + d.sql + ' AND o.vn > ? ORDER BY o.vn LIMIT ' + BATCH,
        d.params.concat([cursor]));
      if (!rows.length) break;
      cursor = String(rows[rows.length - 1].vn);
      for (const r of rows) {
        const vn = String(r.vn);
        summary.scanned++;
        try {
          const out = await chargeVn(db, vn, officerId, c.times);
          if (!out) { summary.skipped++; continue; }
          summary.done++;
          summary.logged += out.logged;
          if (out.ucae === 'A') summary.setA++;
          if (out.ucae === 'E') summary.setE++;
          if (out.ucae) {
            await writeLog(db, {
              vn: vn, hn: out.hn, depcode: out.depcode, icode: '', qty: 0, status: 'update',
              message: 'ER คุณภาพ: ใส่ UC/AE = ' + out.ucae + (out.ucae === 'A' ? ' (อุบัติเหตุ)' : ' (ฉุกเฉิน)') +
                ' ใน visit_pttype ' + out.ucaeRows + ' แถว'
            });
          }
          if (out.adp) {
            summary.addedAdp++;
            await writeLog(db, {
              vn: vn, hn: out.adp.hn, depcode: out.adp.dep_code, icode: out.adp.icode, qty: 1, status: 'insert',
              message: 'ER คุณภาพ: เพิ่ม ADP ' + ADP_CODE + ' ' + Number(out.adp.unitprice || 0) + ' บาท'
            });
          }
          for (const w of out.walkin || []) {
            summary.removedWalkin++;
            // เก็บ hos_guid / sp_use เดิมไว้ในประวัติ เผื่อต้องตรวจย้อนหลัง
            await writeLog(db, {
              vn: vn, hn: w.hn, depcode: w.dep_code, icode: w.icode, qty: Number(w.qty || 0), status: 'delete',
              message: 'ER คุณภาพ: ลบ ADP ' + WALKIN_CODE + ' (ใช้ ' + ADP_CODE + ' แทน) hos_guid ' + w.hos_guid +
                ' sp_use ' + (w.sp_use || '-') + ' ' + Number(w.sum_price || 0) + ' บาท'
            });
          }
        } catch (e) {
          summary.errors++;
          await writeLog(db, { vn: vn, status: 'error', message: 'ER คุณภาพ: ' + e.message });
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
    try { store.save({ erucae: { lastSummary: summary } }); } catch (e2) { /* ไม่สำคัญพอจะทำให้รอบล้ม */ }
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
    if (s.error) console.error('[erucae] รอบอัตโนมัติล้มเหลว:', s.error);
    else if (s.done) {
      console.log('[erucae] รอบอัตโนมัติ ' + s.at + ' · ทำ ' + s.done + ' vn (A ' + s.setA + ', E ' + s.setE +
        ', ADP ' + s.addedAdp + ', ลบ WALKIN ' + s.removedWalkin + ') · ค้างอีก ' + s.remain);
    }
  } catch (e) {
    console.error('[erucae] รอบอัตโนมัติล้มเหลว:', e.message);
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
  store.save({ erucae: patch });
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
    times: c.times,
    busy: running,
    nextCheckAt: c.enabled && nextCheck ? stampOf(new Date(nextCheck)) : '',
    lastRun: lastRun || c.lastSummary || null
  };
}

module.exports = {
  start, stop, status, runOnce, pending, saveSetting, conf,
  DEFAULT_TIMES, normTimes, validateTimes, timeOk, base, todo, PRIORITY_OK,
  HAS_RIGHT, NEED_UCAE, OTHER_UCAE, PDX, HAS_PDX, WANT, HAS_ADP, HAS_WALKIN, RIGHT_CODES, ADP_CODE, SP_USE,
  _test: { chargeVn }
};
