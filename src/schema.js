'use strict';
const store = require('./store');

/**
 * ค้นหาโครงสร้างตารางจริงในฐานข้อมูลปลายทาง (HOSxP แต่ละเวอร์ชันตั้งชื่อไม่เหมือนกัน)
 * ถ้าผู้ใช้ผูกชื่อตาราง/คอลัมน์ไว้เองในหน้าจอ จะใช้ค่าที่ผูกไว้ก่อนเสมอ
 * แล้วสร้างตารางของระบบนี้ (ขึ้นต้นด้วย adp_) ให้อัตโนมัติ
 */

// ผู้สมัครของแต่ละบทบาท เรียงตามลำดับความน่าจะเป็น
const FEE_TABLES = ['fee_schedule', 'feeschedule', 'fee_schedule_list', 'nhso_adp_code'];
const ROOM_TABLES = ['spclty', 'opd_room', 'room', 'clinic'];
const ITEM_TABLES = ['nondrugitems', 'nondrug_items', 'income_item'];
const VISIT_TABLES = ['ovst', 'opdscreen', 'vn_stat'];

function pickCol(cols, patterns) {
  const names = cols.map(c => c.name);
  for (const p of patterns) {
    const re = p instanceof RegExp ? p : new RegExp('^' + p + '$', 'i');
    const hit = names.find(n => re.test(n));
    if (hit) return hit;
  }
  return null;
}

function mapping() {
  const m = store.load().mapping || {};
  return {
    fee: m.fee || {},
    room: m.room || {},
    item: m.item || {}
  };
}

/** เดาคอลัมน์รหัส/ชื่อ ของตารางอ้างอิง โดยให้ค่าที่ผู้ใช้ผูกไว้มาก่อน */
async function describeRef(db, table, override) {
  const ov = override || {};
  const target = ov.table || table;
  if (!target) return null;
  let cols;
  try {
    cols = await db.columns(target);
  } catch (e) {
    return null;
  }
  if (!cols.length) return null;
  const names = cols.map(c => c.name);
  const has = n => n && names.some(x => x.toLowerCase() === String(n).toLowerCase());

  const idCol = (has(ov.idCol) && ov.idCol) ||
    pickCol(cols, [target + '_id', target + '_code', target, /_id$/i, /^code$/i, /_code$/i]) ||
    names[0];
  const nameCol = (has(ov.nameCol) && ov.nameCol) ||
    pickCol(cols, [target + '_name', /^name$/i, /_name$/i, /^description$/i]) ||
    idCol;
  return { table: target, idCol: idCol, nameCol: nameCol, columns: names, custom: !!ov.table };
}

/**
 * หาคอลัมน์ที่น่าจะเก็บ fee_schedule เพื่อให้เลือกเป็นแหล่งข้อมูลของตัวดีดอัตโนมัติ
 * เป็นการสแกน information_schema ทั้งฐาน ซึ่งช้ามากบน HOSxP จึงเก็บผลไว้นาน
 */
let srcCache = null;
const SRC_TTL_MS = 15 * 60 * 1000;

async function findFeeScheduleColumns(db, force) {
  const key = db.driver + '|' + db.cfg.host + '|' + db.cfg.database;
  if (!force && srcCache && srcCache.key === key && srcCache.expires > Date.now()) return srcCache.value;

  const where = "(COL LIKE '%fee_schedule%' OR COL LIKE '%adp_code%' OR COL LIKE '%fee_code%')";
  let rows;
  if (db.driver === 'mysql') {
    rows = await db.query(
      'SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS ' +
      'WHERE TABLE_SCHEMA = DATABASE() AND ' + where.replace(/COL/g, 'COLUMN_NAME') +
      ' ORDER BY TABLE_NAME, COLUMN_NAME');
  } else {
    rows = await db.query(
      'SELECT table_name AS t, column_name AS c FROM information_schema.columns ' +
      'WHERE table_schema = current_schema() AND ' + where.replace(/COL/g, 'column_name') +
      ' ORDER BY table_name, column_name');
  }
  const value = rows.map(r => ({ table: r.t, column: r.c }));
  srcCache = { key: key, value: value, expires: Date.now() + SRC_TTL_MS };
  return value;
}

// ฐานข้อมูล HOSxP มีตารางหลายพันตาราง การอ่าน information_schema ซ้ำ ๆ ช้า จึงเก็บผลไว้ชั่วคราว
let discCache = null;
const DISC_TTL_MS = 60 * 1000;

async function discover(db, force) {
  const key = db.driver + '|' + db.cfg.host + '|' + db.cfg.database;
  if (!force && discCache && discCache.key === key && discCache.expires > Date.now()) {
    return discCache.value;
  }

  const map = mapping();
  const feeTable = map.fee.table || await db.pickTable(FEE_TABLES);
  const roomTable = map.room.table || await db.pickTable(ROOM_TABLES);
  const itemTable = map.item.table || await db.pickTable(ITEM_TABLES);
  const visitTable = await db.pickTable(VISIT_TABLES);

  const out = {
    driver: db.driver,
    database: db.cfg.database,
    fee: await describeRef(db, feeTable, map.fee),
    room: await describeRef(db, roomTable, map.room),
    item: null,
    visit: null,
    hasOpitemrece: await db.hasTable('opitemrece'),
    mapping: map
  };

  const itemTarget = map.item.table || itemTable;
  if (itemTarget) {
    let cols = [];
    try { cols = await db.columns(itemTarget); } catch (e) { cols = []; }
    if (cols.length) {
      const names = cols.map(c => c.name);
      const has = n => n && names.some(x => x.toLowerCase() === String(n).toLowerCase());
      out.item = {
        table: itemTarget,
        idCol: (has(map.item.idCol) && map.item.idCol) || pickCol(cols, ['icode', 'item_code', 'code', /_code$/i]) || names[0],
        nameCol: (has(map.item.nameCol) && map.item.nameCol) || pickCol(cols, ['name', 'item_name', /_name$/i]) || 'name',
        priceCol: (has(map.item.priceCol) && map.item.priceCol) || pickCol(cols, ['unitprice', 'price', 'sell_price', /price$/i]),
        incomeCol: pickCol(cols, ['income', 'income_id']),
        columns: names,
        custom: !!map.item.table
      };
    }
  }

  if (visitTable) {
    const cols = await db.columns(visitTable);
    out.visit = {
      table: visitTable,
      vnCol: pickCol(cols, ['vn']) || 'vn',
      hnCol: pickCol(cols, ['hn']) || 'hn',
      dateCol: pickCol(cols, ['vstdate', 'visit_date', 'rxdate', /date$/i]),
      timeCol: pickCol(cols, ['vsttime', 'rxtime', /time$/i]),
      roomCol: pickCol(cols, ['spclty', 'room', 'opd_room', 'clinic']),
      feeCol: pickCol(cols, [/fee_schedule/i]),
      columns: cols.map(c => c.name)
    };
  }
  if (out.hasOpitemrece) {
    out.opitemreceColumns = (await db.columns('opitemrece')).map(c => c.name);
  }

  discCache = { key: key, value: out, expires: Date.now() + DISC_TTL_MS };
  return out;
}

function invalidate() { discCache = null; srcCache = null; }

/** DDL ของตารางระบบ แยกตามชนิดฐานข้อมูล */
function ddl(driver) {
  const pk = driver === 'pg' ? 'SERIAL PRIMARY KEY' : 'INT AUTO_INCREMENT PRIMARY KEY';
  const ts = driver === 'pg' ? 'TIMESTAMP' : 'DATETIME';
  // ไม่ระบุ CHARSET เพื่อให้ตารางสืบทอดค่าเริ่มต้นของฐานข้อมูล (HOSxP ส่วนใหญ่เป็น tis620)
  // ถ้าบังคับเป็น utf8mb4 จะไม่ตรงกับตารางเดิมและ join/เปรียบเทียบข้อความไทยจะมีปัญหา
  const tail = driver === 'pg' ? '' : ' ENGINE=InnoDB';
  return [
    'CREATE TABLE IF NOT EXISTS adp_fee_schedule_room (' +
      'id ' + pk + ',' +
      'fee_schedule_id VARCHAR(30) NOT NULL,' +
      'fee_schedule_name VARCHAR(200),' +
      'room_code VARCHAR(30) NOT NULL,' +
      'room_name VARCHAR(200),' +
      "active CHAR(1) DEFAULT 'Y'," +
      'note VARCHAR(255),' +
      'updated_at ' + ts +
    ')' + tail,
    'CREATE TABLE IF NOT EXISTS adp_auto_rule (' +
      'id ' + pk + ',' +
      'fee_schedule_id VARCHAR(30) NOT NULL,' +
      'room_code VARCHAR(30),' +
      'icode VARCHAR(30) NOT NULL,' +
      'item_name VARCHAR(255),' +
      'qty DOUBLE PRECISION DEFAULT 1,' +
      'unitprice DOUBLE PRECISION DEFAULT 0,' +
      "active CHAR(1) DEFAULT 'Y'," +
      'note VARCHAR(255),' +
      'updated_at ' + ts +
    ')' + tail,
    'CREATE TABLE IF NOT EXISTS adp_auto_log (' +
      'id ' + pk + ',' +
      'log_time ' + ts + ',' +
      'vn VARCHAR(30),' +
      'hn VARCHAR(30),' +
      'fee_schedule_id VARCHAR(30),' +
      'room_code VARCHAR(30),' +
      'icode VARCHAR(30),' +
      'qty DOUBLE PRECISION,' +
      'status VARCHAR(20),' +
      'message VARCHAR(500)' +
    ')' + tail,
    'CREATE TABLE IF NOT EXISTS adp_setting (' +
      'skey VARCHAR(60) NOT NULL PRIMARY KEY,' +
      'svalue TEXT' +
    ')' + tail
  ];
}

let ensured = '';

/** สร้างตารางระบบถ้ายังไม่มี (ทำครั้งเดียวต่อการเชื่อมต่อ) */
async function ensureTables(db, force) {
  const key = db.driver + '|' + (db.cfg.host || '') + '|' + (db.cfg.database || '');
  if (!force && ensured === key) return { created: false };
  for (const sql of ddl(db.driver)) {
    await db.exec(sql);
  }
  if (db.clearCache) db.clearCache(); // รายชื่อตารางที่แคชไว้ยังไม่มีตารางที่เพิ่งสร้าง
  ensured = key;
  return { created: true };
}

function resetEnsured() { ensured = ''; invalidate(); }

module.exports = {
  discover, ensureTables, resetEnsured, invalidate,
  findFeeScheduleColumns, pickCol,
  FEE_TABLES, ROOM_TABLES, ITEM_TABLES
};
