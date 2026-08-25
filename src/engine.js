'use strict';
const store = require('./store');
const dbm = require('./db');
const schema = require('./schema');

let timer = null;
let running = false;
let lastRun = null;

function pad(n) { return String(n).padStart(2, '0'); }

function todayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function nowTimeStr() {
  const d = new Date();
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

function nowStamp() { return todayStr() + ' ' + nowTimeStr(); }

/** เงื่อนไข "เฉพาะวันนี้" ตามชนิดฐานข้อมูล */
function todayWhere(db, col) {
  return db.driver === 'pg'
    ? 'CAST(' + db.q(col) + ' AS DATE) = CURRENT_DATE'
    : 'DATE(' + db.q(col) + ') = CURDATE()';
}

async function writeLog(db, rec) {
  const sql = 'INSERT INTO ' + db.q('adp_auto_log') +
    ' (log_time, vn, hn, fee_schedule_id, room_code, icode, qty, status, message)' +
    ' VALUES (?,?,?,?,?,?,?,?,?)';
  await db.exec(sql, [
    nowStamp(), rec.vn || '', rec.hn || '', rec.feeScheduleId || '', rec.roomCode || '',
    rec.icode || '', Number(rec.qty) || 0, rec.status, String(rec.message || '').slice(0, 480)
  ]);
}

function firstNumber(row) {
  if (!row) return 0;
  for (const k of Object.keys(row)) {
    const n = Number(row[k]);
    if (!Number.isNaN(n)) return n;
  }
  return 0;
}

/**
 * รอบการทำงานหลัก: อ่าน visit ของวันนี้ที่มีการเลือก fee_schedule ไว้แล้ว
 * ตรวจว่ามีค่าบริการตามกฎครบหรือยัง ถ้ายังก็เพิ่มให้
 * (โหมดทดลองจะบันทึกเฉพาะล็อก ไม่เขียนลง opitemrece จริง)
 */
async function runOnce(opts) {
  const options = opts || {};
  const cfg = store.load();
  const src = (cfg.engine && cfg.engine.source) || {};
  const dryRun = options.forceApply ? false : !!cfg.engine.dryRun;
  const summary = { scanned: 0, matched: 0, inserted: 0, skipped: 0, errors: 0, dryRun, details: [] };

  if (!src.table || !src.feeCol) {
    throw new Error('ยังไม่ได้เลือกแหล่งข้อมูล fee_schedule ในกล่องตั้งค่าดีดค่าบริการอัตโนมัติ');
  }

  const db = await dbm.getShared();
  await schema.ensureTables(db);

  const rules = await db.query(
    'SELECT fee_schedule_id, room_code, icode, item_name, qty, unitprice FROM ' +
    db.q('adp_auto_rule') + " WHERE active = 'Y'");
  if (!rules.length) {
    summary.message = 'ยังไม่มีกฎการดีดค่าบริการที่เปิดใช้งาน';
    lastRun = { at: nowStamp(), summary };
    return summary;
  }

  const vnCol = src.vnCol || 'vn';
  const hnCol = src.hnCol || 'hn';
  const wantCols = [vnCol, hnCol, src.feeCol];
  if (src.roomCol) wantCols.push(src.roomCol);
  const selectList = Array.from(new Set(wantCols)).map(c => db.q(c)).join(', ');

  let where = db.q(src.feeCol) + " IS NOT NULL AND " + db.q(src.feeCol) + " <> ''";
  const params = [];
  if (src.dateCol) where += ' AND ' + todayWhere(db, src.dateCol);
  if (options.vn) { where += ' AND ' + db.q(vnCol) + ' = ?'; params.push(options.vn); }

  const visits = await db.query(
    'SELECT ' + selectList + ' FROM ' + db.q(src.table) + ' WHERE ' + where, params);
  summary.scanned = visits.length;

  const hasOpitemrece = await db.hasTable('opitemrece');
  const opCols = hasOpitemrece ? (await db.columns('opitemrece')).map(c => c.name) : [];
  const opLower = new Map(opCols.map(c => [c.toLowerCase(), c]));
  const disc = await schema.discover(db);

  for (const v of visits) {
    const vn = String(v[vnCol] == null ? '' : v[vnCol]);
    const hn = String(v[hnCol] == null ? '' : v[hnCol]);
    const fsId = String(v[src.feeCol] == null ? '' : v[src.feeCol]).trim();
    const room = src.roomCol ? String(v[src.roomCol] == null ? '' : v[src.roomCol]).trim() : '';
    if (!fsId) continue;

    const applicable = rules.filter(r =>
      String(r.fee_schedule_id) === fsId &&
      (!r.room_code || !String(r.room_code).trim() || String(r.room_code).trim() === room));
    if (!applicable.length) continue;
    summary.matched++;

    for (const rule of applicable) {
      const qty = Number(rule.qty) || 1;
      try {
        if (!hasOpitemrece) throw new Error('ไม่พบตาราง opitemrece ในฐานข้อมูล');

        const dup = await db.query(
          'SELECT COUNT(*) AS n FROM ' + db.q('opitemrece') +
          ' WHERE ' + db.q('vn') + ' = ? AND ' + db.q('icode') + ' = ?', [vn, rule.icode]);
        if (firstNumber(dup[0]) > 0) {
          summary.skipped++;
          summary.details.push({ vn: vn, icode: rule.icode, status: 'skip', message: 'มีรายการนี้อยู่แล้ว' });
          continue;
        }

        // ถ้ากฎไม่ได้ระบุราคาไว้ ให้ดึงราคาจากตารางค่าบริการ
        let price = Number(rule.unitprice) || 0;
        let income = null;
        if (disc.item) {
          const it = await db.query(
            'SELECT * FROM ' + db.q(disc.item.table) + ' WHERE ' + db.q(disc.item.idCol) + ' = ?', [rule.icode]);
          if (it.length) {
            if (!price && disc.item.priceCol) price = Number(it[0][disc.item.priceCol]) || 0;
            if (disc.item.incomeCol) income = it[0][disc.item.incomeCol];
          }
        }

        const wanted = {
          vn: vn, hn: hn, icode: rule.icode, qty: qty,
          unitprice: price, sum_price: qty * price,
          rxdate: todayStr(), rxtime: nowTimeStr(), income: income
        };
        const fields = [], values = [];
        for (const key of Object.keys(wanted)) {
          const val = wanted[key];
          if (val === null || val === undefined) continue;
          const real = opLower.get(key);
          if (!real) continue;
          fields.push(db.q(real));
          values.push(val);
        }
        if (!fields.length) throw new Error('ไม่พบคอลัมน์ที่ตรงกันในตาราง opitemrece');

        if (dryRun) {
          summary.details.push({ vn: vn, icode: rule.icode, status: 'dryrun', message: 'โหมดทดลอง ยังไม่บันทึกจริง' });
          await writeLog(db, { vn: vn, hn: hn, feeScheduleId: fsId, roomCode: room, icode: rule.icode, qty: qty, status: 'dryrun', message: 'โหมดทดลอง' });
          continue;
        }

        await db.exec(
          'INSERT INTO ' + db.q('opitemrece') + ' (' + fields.join(', ') + ') VALUES (' +
          fields.map(() => '?').join(', ') + ')', values);
        summary.inserted++;
        summary.details.push({ vn: vn, icode: rule.icode, status: 'insert', message: 'เพิ่มค่าบริการแล้ว' });
        await writeLog(db, { vn: vn, hn: hn, feeScheduleId: fsId, roomCode: room, icode: rule.icode, qty: qty, status: 'insert', message: 'เพิ่มค่าบริการอัตโนมัติ' });
      } catch (e) {
        summary.errors++;
        summary.details.push({ vn: vn, icode: rule.icode, status: 'error', message: e.message });
        try {
          await writeLog(db, { vn: vn, hn: hn, feeScheduleId: fsId, roomCode: room, icode: rule.icode, qty: qty, status: 'error', message: e.message });
        } catch (ignore) { /* ตารางล็อกอาจยังไม่พร้อม */ }
      }
    }
  }

  summary.details = summary.details.slice(0, 200);
  lastRun = { at: nowStamp(), summary: summary };
  return summary;
}

function status() {
  const cfg = store.load();
  return {
    enabled: !!cfg.engine.enabled,
    intervalSec: Number(cfg.engine.intervalSec) || 60,
    dryRun: !!cfg.engine.dryRun,
    source: cfg.engine.source || {},
    ticking: !!timer,
    busy: running,
    lastRun: lastRun
  };
}

function stop() {
  if (timer) { clearInterval(timer); timer = null; }
}

function start() {
  stop();
  const cfg = store.load();
  if (!cfg.engine.enabled) return status();
  const ms = Math.max(10, Number(cfg.engine.intervalSec) || 60) * 1000;
  timer = setInterval(function () {
    if (running) return;
    running = true;
    runOnce({})
      .catch(function (e) {
        console.error('[engine] รอบทำงานล้มเหลว:', e.message);
        lastRun = { at: nowStamp(), summary: { error: e.message } };
      })
      .finally(function () { running = false; });
  }, ms);
  timer.unref();
  return status();
}

module.exports = { runOnce, start, stop, status };
