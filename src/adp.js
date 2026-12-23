'use strict';
/**
 * ตัวดีดค่าใช้จ่าย ADP อัตโนมัติ
 *
 * แนวคิด: เปิดสวิตช์ไว้ครั้งเดียว ระบบจะตรวจให้ทุก 3 นาที เจอที่ยังไม่ได้ดีดเมื่อไหร่ก็ดีดทันที
 *   - ไม่จำกัดวันที่ ยึดตามเงื่อนไขของคิวรี่อย่างเดียว คือทุกแถวที่ auto_opi_guid_1 ยังว่าง
 *     รวมถึง visit ของวันปัจจุบันด้วย
 *   - แต่ละรอบจะกวาดทุก vn ที่ยังไม่มีค่าใช้จ่าย ไม่จำกัดว่าเก่าแค่ไหน
 *     ไล่ทีละชุดจนหมดคิว ไม่ใช่แค่ชุดเดียวแล้วจบ
 *
 * ทำงาน 2 ขั้นตอนต่อ 1 แถวของ ovst_fee_schedule ภายใน transaction เดียว
 * (1 visit เลือก fee_schedule ได้หลายชนิด จึงคิดเป็นแถวไม่ใช่ vn มิฉะนั้น guid จะไปทับชนิดที่ไม่ได้ดีด)
 *   1. INSERT opitemrece ตามรายการ nondrugitems ที่ผูกกับ adp_code ของ fee_schedule นั้น
 *      นับเฉพาะรายการที่ยังเปิดใช้งาน (nondrugitems.istatus = 'Y') รายการที่ถูกปิดจะไม่ถูกดีด
 *      แล้วนำ hos_guid ที่ได้ไปเขียนกลับที่ ovst_fee_schedule.auto_opi_guid_1 / auto_opi_guid_2
 *   2. INSERT officer_activity_log ให้ตรงกับแถว opitemrece ที่เพิ่งเพิ่ม
 *
 * ovst_fee_schedule.auto_opi_guid_1 ที่ยังว่างคือด่านกันดีดซ้ำ พอเขียน guid ลงไปแล้ว
 * แถวนั้นจะไม่เข้าเงื่อนไขในรอบถัดไปอีก
 */
const store = require('./store');
const dbm = require('./db');
const schema = require('./schema');

// เงื่อนไขคัดเลือก visit ที่ยังไม่ได้ดีดค่าใช้จ่าย
// ใช้ JOIN ตรง ๆ แทน LEFT JOIN + IS NOT NULL ของคิวรี่ต้นฉบับ ผลลัพธ์เท่ากันแต่ planner ทำงานดีกว่า
const SRC =
  ' FROM ovst o' +
  ' JOIN ovst_fee_schedule f ON f.vn = o.vn' +
  ' JOIN nhso_fee_schedule_type fs ON fs.nhso_fee_schedule_type_id = f.nhso_fee_schedule_type_id' +
  ' JOIN nondrugitems n ON n.nhso_adp_code = fs.adp_code' +
  ' LEFT OUTER JOIN pttype p ON p.pttype = o.pttype' +
  " WHERE f.auto_opi_guid_1 IS NULL AND n.icode IS NOT NULL AND n.istatus = 'Y'";

/**
 * แหล่งที่ 2 ใช้เฉพาะตอนกด "ดีดเฉพาะช่วงวันที่ที่เลือก" เท่านั้น รอบอัตโนมัติไม่แตะ
 * ชนิด 101-108 (ยกเว้น 104) ปกติ HOSxP ดีดเอง แต่ถ้า HOSxP ตรวจแล้วไม่ผ่าน (ovst_fee_schedule_summary.data_ok = 'N')
 * เพราะ "ไม่พบรหัสค่าบริการ ... ADP Code X" ให้ดีด nondrugitems ที่ nhso_adp_code = X ให้แทน
 * รหัส X ส่งเป็นพารามิเตอร์ชุดแรก (อยู่ใน JOIN จึงต้องมาก่อนพารามิเตอร์ของ WHERE)
 */
function progSrc(codes) {
  return {
    sql:
      ' FROM ovst o' +
      ' JOIN ovst_fee_schedule f ON f.vn = o.vn' +
      ' JOIN nondrugitems n ON n.nhso_adp_code IN (' + codes.map(() => '?').join(',') + ')' +
      ' LEFT OUTER JOIN pttype p ON p.pttype = o.pttype' +
      " WHERE f.auto_opi_guid_1 IS NULL AND n.icode IS NOT NULL AND n.istatus = 'Y'",
    params: codes.slice()
  };
}
const PROG_TYPES = 'f.nhso_fee_schedule_type_id BETWEEN 101 AND 108 AND f.nhso_fee_schedule_type_id <> 104';

/** ดึงรหัส ADP ที่ HOSxP แจ้งว่าไม่พบ เช่น "ไม่พบรหัสค่าบริการ ประเภท ADP Type 5 ,ADP Code WALKIN" */
function missingCodes(desc) {
  const out = [];
  const re = /ไม่พบรหัสค่าบริการ[^"]*?ADP Code\s*([A-Za-z0-9_-]+)/g;
  let m;
  while ((m = re.exec(String(desc || '')))) if (out.indexOf(m[1]) < 0) out.push(m[1]);
  return out;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const CHECK_MIN = 3;                       // รอบตรวจสอบ คงที่ 3 นาที ไม่ให้ตั้งค่า
const CHECK_MS = CHECK_MIN * 60 * 1000;
const MAX_BATCH = 200;                     // เพดานจำนวนชุดต่อรอบกวาด กันวนไม่รู้จบถ้าฐานมีปัญหา

let timer = null;
let running = false;
let lastRun = null;
let nextCheck = 0;

function pad2(n) { return String(n).padStart(2, '0'); }

function ymd(d) {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function stampOf(d) {
  return ymd(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}

function nowStamp() { return stampOf(new Date()); }

function conf() {
  const c = store.load().adp || {};
  return {
    enabled: !!c.enabled,
    officerId: String(c.officerId || ''),
    maxVnPerRun: Math.max(1, Math.min(2000, Number(c.maxVnPerRun) || 500)),
    lastSummary: c.lastSummary || null
  };
}

/**
 * เงื่อนไขวันที่ของคิวรี่ มีเฉพาะช่วงที่ผู้ใช้เลือกเอง
 * ถ้าไม่ส่งมาจะตรวจทุก visit ที่ auto_opi_guid_1 ยังว่าง ตามคิวรี่ต้นฉบับ ไม่จำกัดวัน
 */
function dateWhere(from, to) {
  const sql = [];
  const params = [];
  if (DATE_RE.test(from || '')) { sql.push(' AND o.vstdate >= ?'); params.push(from); }
  if (DATE_RE.test(to || '')) { sql.push(' AND o.vstdate <= ?'); params.push(to); }
  return { sql: sql.join(''), params: params };
}

/** จำนวนที่ยังรอดีด ใช้โชว์บนหน้าจอโดยไม่ต้องเขียนอะไรลงฐาน */
async function pending(from, to) {
  const db = await dbm.getShared();
  const d = dateWhere(from, to);
  const r = await db.query(
    'SELECT COUNT(*) AS rows, COUNT(DISTINCT f.ovst_fee_schedule_id) AS fsrows, COUNT(DISTINCT o.vn) AS vns' +
    SRC + d.sql, d.params);
  return {
    rows: Number((r[0] && r[0].rows) || 0),
    fsRows: Number((r[0] && r[0].fsrows) || 0),
    vns: Number((r[0] && r[0].vns) || 0)
  };
}

async function writeLog(db, rec) {
  try {
    await db.exec(
      'INSERT INTO ' + db.q('adp_auto_log') +
      ' (log_time, vn, hn, fee_schedule_id, room_code, icode, qty, status, message) VALUES (?,?,?,?,?,?,?,?,?)',
      [nowStamp(), rec.vn || '', rec.hn || '', rec.fsName || '', rec.depcode || '',
        String(rec.icode || '').slice(0, 30), rec.qty || 0, rec.status, String(rec.message || '').slice(0, 500)]);
  } catch (e) { /* เขียนประวัติไม่ได้ ไม่ควรทำให้การดีดล้มทั้งรอบ */ }
}

/** ดีดค่าใช้จ่ายของ fee_schedule หนึ่งแถว ทั้งหมดอยู่ใน transaction เดียว */
async function chargeOne(db, fsid, vn, officerId, summary, src) {
  const from = src || { sql: SRC, params: [] };
  const out = await db.tx(async (t) => {
    // กันชนกับตัวเพิ่ม ADP CANCER ตามรหัสโรค (cancer.js) ที่อาจเพิ่มรายการให้ vn เดียวกันพร้อมกัน
    await t.query('SELECT pg_advisory_xact_lock(hashtext(?))', ['opi:' + vn]);
    // ---- รายการที่ fee_schedule แถวนี้ต้องดีด (icode ไม่ซ้ำกัน เพราะ nondrugitems.icode เป็นค่าเดี่ยว)
    const targets = await t.query(
      'SELECT DISTINCT n.icode' + from.sql + ' AND f.ovst_fee_schedule_id = ? ORDER BY 1', from.params.concat([fsid]));
    if (!targets.length) return { skipped: true };
    const icodes = targets.map(r => String(r.icode));

    // ---- step 1: เพิ่มค่าใช้จ่ายลง opitemrece
    // NOT EXISTS กันรายการเดียวกันซ้ำใน vn เดิม ไม่ว่าจะคีย์มือไว้ก่อนหรือมาจากรอบก่อนหน้า
    const ins = await t.query(
      'INSERT INTO opitemrece (hos_guid, vn, hn, icode, qty, unitprice, vstdate, vsttime,' +
      ' doctor, rxdate, rxtime, dep_code, pttype, income, staff, paidst, last_modified,' +
      ' sum_price, sp_use, idr)' +
      " SELECT '{' || UPPER(gen_random_uuid()::TEXT) || '}', o.vn, o.hn, n.icode, 1, n.price," +
      ' o.vstdate, o.vsttime, f.doctor_code, o.vstdate, LOCALTIME(0), f.depcode, o.pttype,' +
      " n.income, f.doctor_code, p.paidst, LOCALTIMESTAMP(0), n.price, 'ADD_fs', substr(n.name, 1, 30)" +
      from.sql + ' AND f.ovst_fee_schedule_id = ?' +
      ' AND NOT EXISTS (SELECT 1 FROM opitemrece x WHERE x.vn = o.vn AND x.icode = n.icode)' +
      // vn ที่เป็น ER คุณภาพ (มี ER-EXT แล้ว) ไม่ต้องมี WALKIN — กล่อง ER คุณภาพลบ WALKIN ออก ห้ามเพิ่มกลับ
      " AND NOT (UPPER(n.nhso_adp_code) = 'WALKIN' AND EXISTS (SELECT 1 FROM opitemrece xe" +
      " JOIN nondrugitems ne ON ne.icode = xe.icode WHERE xe.vn = o.vn AND UPPER(ne.nhso_adp_code) = 'ER-EXT'))" +
      ' RETURNING hos_guid, vn, hn, icode, unitprice',
      from.params.concat([fsid]));

    // ---- หา hos_guid ของทุกรายการเป้าหมาย เรียงตาม icode ให้ผลคงที่ทุกครั้ง
    // รายการที่มีอยู่แล้วจะผูก guid กับแถวเดิม ไม่เพิ่มซ้ำ
    const marksIc = icodes.map(() => '?').join(',');
    const found = await t.query(
      'SELECT DISTINCT ON (icode) icode, hos_guid FROM opitemrece' +
      ' WHERE vn = ? AND icode IN (' + marksIc + ') AND hos_guid IS NOT NULL' +
      " ORDER BY icode, (CASE WHEN sp_use = 'ADD_fs' THEN 0 ELSE 1 END), hos_guid",
      [vn].concat(icodes));
    const guids = found.map(r => String(r.hos_guid));
    if (!guids.length) return { skipped: true };

    // ---- นำ hos_guid กลับไปผูกที่แถว fee_schedule นั้น
    // ovst_fee_schedule มีช่องเก็บแค่ 2 ช่อง ถ้าเกินนั้นแถวยังถูกเพิ่มแต่ไม่มีที่เก็บ guid
    const upd = guids.length >= 2
      ? await t.exec('UPDATE ovst_fee_schedule SET auto_opi_guid_1 = ?, auto_opi_guid_2 = ?' +
        ' WHERE ovst_fee_schedule_id = ? AND auto_opi_guid_1 IS NULL', [guids[0], guids[1], fsid])
      : await t.exec('UPDATE ovst_fee_schedule SET auto_opi_guid_1 = ?' +
        ' WHERE ovst_fee_schedule_id = ? AND auto_opi_guid_1 IS NULL', [guids[0], fsid]);
    if (!upd.affected) {
      // มีรอบอื่นชิงดีดไปก่อน ถอนการเพิ่มค่าใช้จ่ายของรอบนี้ทิ้งทั้งหมด
      throw new Error('__raced__');
    }

    // ---- step 2: บันทึก officer_activity_log เฉพาะแถวที่เพิ่งเพิ่มจริงในรอบนี้
    let logged = 0;
    if (ins.length) {
      const newGuids = ins.map(r => String(r.hos_guid));
      const marks = newGuids.map(() => '?').join(',');
      const log = await t.exec(
        'INSERT INTO officer_activity_log (officer_activity_log_id, officer_id,' +
        ' officer_activity_log_datetime, officer_activity_log_computer,' +
        ' officer_activity_log_table, officer_activity_log_operation,' +
        ' staff, depcode, officer_activity_log_parent_kv,' +
        ' active_screen_class, officer_activity_log_date)' +
        " SELECT get_serialnumber('officer_activity_log_id'), ?, LOCALTIMESTAMP(0), 'ADD_fs'," +
        " 'opitemrece', 'Add', o.staff, o.dep_code, o.vn, 'ADD_fs', o.vstdate" +
        ' FROM opitemrece o WHERE o.hos_guid IN (' + marks + ')',
        [officerId].concat(newGuids));
      logged = log.affected || 0;
    }

    ins.sort((a, b) => String(a.icode).localeCompare(String(b.icode)));
    return { rows: ins, linked: guids.length, dup: icodes.length - ins.length, logged: logged };
  });

  if (out.skipped) {
    await writeLog(db, { vn: vn, status: 'skip', message: 'ไม่มีรายการที่เข้าเงื่อนไข อาจถูกดีดไปแล้วระหว่างรอบ (fs_id ' + fsid + ')' });
    return;
  }

  summary.insertedRows += out.rows.length;
  summary.dupSkipped += out.dup;
  summary.guid1++;
  if (out.linked >= 2) summary.guid2++;
  if (out.linked > 2) summary.overflow++;
  summary.logged += out.logged;

  const note = out.dup
    ? ' · ข้าม ' + out.dup + ' รายการที่ vn นี้มีอยู่แล้ว ผูก guid กับแถวเดิม'
    : '';
  const over = out.linked > 2
    ? ' · เกิน 2 รายการ เก็บ guid ได้แค่ 2 แถวแรก'
    : '';
  if (!out.rows.length) {
    await writeLog(db, {
      vn: vn, qty: 0, status: 'skip',
      message: 'ทุกรายการมีอยู่ใน vn นี้แล้ว ไม่เพิ่มซ้ำ ผูก guid กับแถวเดิม (fs_id ' + fsid + ')' + over
    });
  } else {
    await writeLog(db, {
      vn: vn, hn: out.rows[0].hn, icode: out.rows.map(r => r.icode).join(','),
      qty: out.rows.length, status: 'insert',
      message: 'เพิ่ม ' + out.rows.length + ' รายการ รวม ' +
        out.rows.reduce((s, r) => s + Number(r.unitprice || 0), 0) + ' บาท' + note + over
    });
  }
}

/**
 * ดีดชนิด 101-108 ที่ HOSxP ดีดเองไม่สำเร็จ (ดู progSrc) ตามช่วงวันที่ที่เลือก
 * รหัสที่เป็น adp_code ของชนิด fee_schedule อื่นอยู่แล้ว (เช่น CANCER ของ 106) จะไม่หยิบมา
 * เพราะแถวของชนิดนั้นถูกดีดด้วยแหล่งหลักอยู่แล้ว ถ้าหยิบมาด้วย guid จะไปผูกผิดแถว
 */
async function runProgram(db, d, officerId, summary) {
  const own = await db.query('SELECT DISTINCT adp_code FROM nhso_fee_schedule_type WHERE adp_code IS NOT NULL');
  const ownSet = new Set(own.map(r => String(r.adp_code)));
  const rows = await db.query(
    'SELECT f.ovst_fee_schedule_id AS fsid, o.vn, s.data_error_desc AS err' +
    ' FROM ovst o JOIN ovst_fee_schedule f ON f.vn = o.vn' +
    ' JOIN ovst_fee_schedule_summary s ON s.vn = f.vn' +
    ' WHERE f.auto_opi_guid_1 IS NULL AND ' + PROG_TYPES +
    " AND s.data_ok = 'N'" + d.sql +
    ' ORDER BY 1 LIMIT 5000', d.params);
  for (const r of rows) {
    const codes = missingCodes(r.err).filter(c => !ownSet.has(c));
    if (!codes.length) continue;
    const fsid = Number(r.fsid);
    const vn = String(r.vn);
    summary.scanned++;
    summary.program = (summary.program || 0) + 1;
    try {
      await chargeOne(db, fsid, vn, officerId, summary, progSrc(codes));
    } catch (e) {
      if (e.message === '__raced__') {
        await writeLog(db, { vn: vn, status: 'skip', message: 'มีรอบอื่นดีดไปก่อนแล้ว ถอนรายการของรอบนี้ทิ้ง (fs_id ' + fsid + ')' });
        continue;
      }
      summary.errors++;
      await writeLog(db, { vn: vn, status: 'error', message: 'fs_id ' + fsid + ' (' + codes.join(',') + '): ' + e.message });
    }
  }
}

/**
 * ดีดค่าใช้จ่ายหนึ่งรอบ
 * @param {{from?:string,to?:string,officerId?:string,limitVn?:number,sweep?:boolean,trigger?:string}} opt
 *        sweep = ไล่ทีละชุดจนหมดคิว (ใช้กับรอบประจำวัน) ถ้าไม่ตั้งจะทำแค่ชุดเดียว
 */
async function runOnce(opt) {
  opt = opt || {};
  if (running) throw new Error('รอบก่อนหน้ายังทำงานไม่เสร็จ กรุณารอสักครู่');
  running = true;

  const started = Date.now();
  const c = conf();
  const summary = {
    at: nowStamp(), trigger: opt.trigger || 'manual', batches: 0,
    scanned: 0, insertedRows: 0, dupSkipped: 0, guid1: 0, guid2: 0,
    overflow: 0, logged: 0, errors: 0, remain: 0, elapsedMs: 0, error: ''
  };

  try {
    const db = await dbm.getShared();
    if (db.driver !== 'pg') {
      throw new Error('ตัวดีดค่าใช้จ่ายรองรับเฉพาะฐานข้อมูล PostgreSQL เพราะคิวรี่ใช้ gen_random_uuid() และ get_serialnumber()');
    }
    await schema.ensureTables(db);

    const officerId = Number(opt.officerId || c.officerId || 0);
    if (!officerId) {
      throw new Error('ยังไม่ได้กำหนดผู้ใช้ที่จะบันทึกลง officer_activity_log กรุณากดบันทึกการตั้งค่าอีกครั้งขณะเข้าสู่ระบบ');
    }

    const d = dateWhere(opt.from, opt.to);
    const cap = Math.max(1, Math.min(c.maxVnPerRun, Number(opt.limitVn) || c.maxVnPerRun));
    const maxBatch = opt.sweep ? MAX_BATCH : 1;

    // เดินหน้าด้วย cursor ของ ovst_fee_schedule_id แทนการค้นซ้ำจากต้นทุกชุด
    // แถวที่ดีดไม่สำเร็จจะยังค้างอยู่ในฐาน ถ้าไม่มี cursor รอบกวาดจะวนหยิบแถวเดิมไม่รู้จบ
    let cursor = 0;
    for (let b = 0; b < maxBatch; b++) {
      const fsRows = await db.query(
        'SELECT DISTINCT f.ovst_fee_schedule_id AS fsid, o.vn' + SRC + d.sql +
        ' AND f.ovst_fee_schedule_id > ?' +
        ' ORDER BY 1 LIMIT ' + cap, d.params.concat([cursor]));
      if (!fsRows.length) break;
      summary.batches = b + 1;
      cursor = Number(fsRows[fsRows.length - 1].fsid);

      for (const job of fsRows) {
        const fsid = Number(job.fsid);
        const vn = String(job.vn);
        summary.scanned++;
        try {
          await chargeOne(db, fsid, vn, officerId, summary);
        } catch (e) {
          if (e.message === '__raced__') {
            await writeLog(db, { vn: vn, status: 'skip', message: 'มีรอบอื่นดีดไปก่อนแล้ว ถอนรายการของรอบนี้ทิ้ง (fs_id ' + fsid + ')' });
            continue;
          }
          summary.errors++;
          await writeLog(db, { vn: vn, status: 'error', message: 'fs_id ' + fsid + ': ' + e.message });
        }
      }

      if (fsRows.length < cap) break;
    }

    if (opt.program) await runProgram(db, d, officerId, summary);

    const rest = await pending(opt.from, opt.to);
    summary.remain = rest.fsRows;
  } catch (e) {
    summary.error = e.message;
  } finally {
    running = false;
    summary.elapsedMs = Date.now() - started;
    lastRun = summary;
    // เก็บผลรอบล่าสุดไว้ในไฟล์ด้วย หน้าจอจะยังเห็นผลรอบเมื่อวานแม้เพิ่งรีสตาร์ตเซิร์ฟเวอร์
    try { store.save({ adp: { lastSummary: summary } }); } catch (e2) { /* ไม่สำคัญพอจะทำให้รอบล้ม */ }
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
  if (running) return;   // รอบก่อนยังกวาดไม่เสร็จ ปล่อยให้ทำต่อ ไม่ซ้อนรอบใหม่
  try {
    const s = await runOnce({ sweep: true, trigger: 'auto' });
    if (s.error) console.error('[adp] รอบอัตโนมัติล้มเหลว:', s.error);
    else if (s.scanned) {
      console.log('[adp] รอบอัตโนมัติ ' + s.at + ' · เพิ่ม opitemrece ' + s.insertedRows +
        ' แถว จาก ' + s.scanned + ' รายการ · ค้างอีก ' + s.remain);
    }
  } catch (e) {
    console.error('[adp] รอบอัตโนมัติล้มเหลว:', e.message);
  }
}

function start() {
  stop();
  if (!conf().enabled) return;
  nextCheck = Date.now() + CHECK_MS;
  timer = setInterval(() => { tick().catch(() => {}); }, CHECK_MS);
  timer.unref();
}

/** บันทึกการตั้งค่าแล้วเริ่มตัวตรวจสอบใหม่ตามสถานะเปิด/ปิดล่าสุด */
function saveSetting(patch) {
  store.save({ adp: patch });
  start();
  return status();
}

function status() {
  const c = conf();
  return {
    enabled: c.enabled,
    checkEveryMin: CHECK_MIN,
    officerId: c.officerId,
    maxVnPerRun: c.maxVnPerRun,
    busy: running,
    // เวลาที่จะตรวจรอบถัดไป ใช้โชว์บนหน้าจอเฉย ๆ
    nextCheckAt: c.enabled && nextCheck ? stampOf(new Date(nextCheck)) : '',
    lastRun: lastRun || c.lastSummary || null
  };
}

module.exports = { start, stop, status, runOnce, pending, saveSetting, _test: { progSrc, missingCodes, PROG_TYPES } };
