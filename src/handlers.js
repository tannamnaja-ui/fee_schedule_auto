'use strict';
const C = require('./crypto');
const store = require('./store');
const dbm = require('./db');
const schema = require('./schema');
const auth = require('./auth');
const engine = require('./engine');
const adp = require('./adp');

/**
 * ตารางเส้น API ทั้งหมดของระบบ
 * level: public = ไม่ต้องมี token, token = ต้องมี token, session = ต้องมี token + เข้าสู่ระบบแล้ว
 */
const ROUTES = {};

function route(name, level, fn) {
  ROUTES[name] = { level: level, fn: fn };
}

function nowStamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
    p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

// ---------------------------------------------------------------- ระบบ / การเชื่อมต่อ

route('boot', 'public', async () => {
  const cfg = store.load();
  return {
    appName: 'ระบบเพิ่มค่าบริการ fee_schedule อัตโนมัติ',
    configured: !!(cfg.db.host && cfg.db.database),
    hasToken: !!cfg.token,
    hospitalCode: cfg.hospital.code || '',
    hospitalName: cfg.hospital.name || ''
  };
});

route('conn.get', 'public', async () => store.publicConn());

route('conn.test', 'public', async (p) => {
  const cfg = store.load();
  // ถ้าไม่ได้กรอกรหัสผ่านใหม่ ให้ใช้รหัสผ่านเดิมที่บันทึกไว้
  const password = (p.password === '' || p.password === undefined || p.password === null)
    ? store.decPassword(cfg.db.password)
    : String(p.password);

  if (!p.host || !p.database || !p.user) {
    return { ok: false, message: 'กรุณากรอก IP Server, Database และ username ให้ครบ' };
  }
  const db = dbm.fromInput({
    driver: p.driver, host: p.host, port: p.port, database: p.database, user: p.user, password: password
  });
  const started = Date.now();
  try {
    const version = await db.version();
    const tables = await db.tables();
    const lower = tables.map(t => String(t).toLowerCase());
    const found = list => list.find(c => lower.indexOf(String(c).toLowerCase()) >= 0) || '';
    // ไม่เช็คแค่ชื่อ fee_schedule ตรง ๆ เพราะ HOSxP แต่ละเวอร์ชันตั้งชื่อไม่เหมือนกัน
    const feeTable = found(schema.FEE_TABLES);
    const roomTable = found(schema.ROOM_TABLES);
    const itemTable = found(schema.ITEM_TABLES);
    return {
      ok: true,
      message: 'เชื่อมต่อสำเร็จ',
      version: String(version || ''),
      elapsedMs: Date.now() - started,
      tableCount: tables.length,
      hasOfficer: lower.indexOf('officer') >= 0,
      hasOpitemrece: lower.indexOf('opitemrece') >= 0,
      feeTable: feeTable,
      roomTable: roomTable,
      itemTable: itemTable
    };
  } catch (e) {
    return { ok: false, message: 'เชื่อมต่อไม่สำเร็จ: ' + e.message };
  } finally {
    await db.close();
  }
});

route('conn.save', 'public', async (p, ctx) => {
  const cfg = store.load();
  const password = (p.password === '' || p.password === undefined || p.password === null)
    ? cfg.db.password
    : store.encPassword(p.password);

  if (!p.host || !p.database || !p.user) {
    return { ok: false, message: 'กรุณากรอก IP Server, Database และ username ให้ครบ' };
  }

  const token = String(p.token || '').trim();
  store.save({
    db: {
      driver: (p.driver === 'pg' || p.driver === 'postgres') ? 'pg' : 'mysql',
      host: String(p.host).trim(),
      port: Number(p.port) || (p.driver === 'pg' ? 5432 : 3306),
      database: String(p.database).trim(),
      user: String(p.user).trim(),
      password: password
    },
    hospital: {
      code: String(p.hospitalCode || '').trim(),
      name: String(p.hospitalName || '').trim()
    },
    token: token
  });
  dbm.resetShared();
  schema.resetEnsured();

  // ส่ง token ให้เบราว์เซอร์เก็บไว้แบบ httpOnly หน้าจอจึงใช้งานได้ตามปกติ
  // แต่สคริปต์หน้าเว็บอ่านค่าไม่ได้ และผู้ที่คัดลอก URL ไปยิงเองต้องใส่ token เอง
  if (token) ctx.setTokenCookie(token);

  return { ok: true, message: 'บันทึกข้อมูลการเชื่อมต่อเรียบร้อย', conn: store.publicConn() };
});

route('token.gen', 'public', async (p) => {
  const code = String(p.hospitalCode || '').trim();
  if (!code) return { ok: false, message: 'กรุณากรอกรหัสสถานพยาบาลก่อนสร้าง token' };
  return { ok: true, token: C.genToken(code) };
});

// ---------------------------------------------------------------- เข้าสู่ระบบ

route('auth.login', 'token', async (p, ctx) => {
  const res = await auth.login(p.username, p.password);
  if (!res.ok) return { ok: false, message: res.message };
  return { ok: true, sid: res.sid, user: res.user };
});

route('auth.me', 'session', async (p, ctx) => ({ ok: true, user: ctx.session.user }));

route('auth.logout', 'token', async (p, ctx) => {
  auth.dropSession(ctx.sid);
  return { ok: true };
});

// ---------------------------------------------------------------- โครงสร้างฐานข้อมูล

route('meta.discover', 'session', async () => {
  const db = await dbm.getShared();
  await schema.ensureTables(db);
  return { ok: true, meta: await schema.discover(db) };
});

route('meta.columns', 'session', async (p) => {
  const db = await dbm.getShared();
  return { ok: true, columns: await db.columns(String(p.table || '')) };
});

/** รายชื่อตารางทั้งหมด ใช้ในหน้าจอผูกตารางเอง */
route('meta.tables', 'session', async (p) => {
  const db = await dbm.getShared();
  const kw = String(p.keyword || '').trim().toLowerCase();
  let list = await db.tables();
  if (kw) list = list.filter(t => String(t).toLowerCase().indexOf(kw) >= 0);
  return { ok: true, tables: list.slice(0, 400), total: list.length };
});

/** คอลัมน์ที่น่าจะเก็บ fee_schedule สำหรับเลือกเป็นแหล่งข้อมูลของตัวดีดอัตโนมัติ */
route('meta.sources', 'session', async (p) => {
  const db = await dbm.getShared();
  return { ok: true, sources: await schema.findFeeScheduleColumns(db, !!p.refresh) };
});

/** ผูกชื่อตาราง/คอลัมน์เอง กรณีฐานข้อมูลตั้งชื่อไม่ตรงกับที่ระบบเดา */
route('mapping.save', 'session', async (p) => {
  const pick = (o) => ({
    table: String((o && o.table) || '').trim(),
    idCol: String((o && o.idCol) || '').trim(),
    nameCol: String((o && o.nameCol) || '').trim(),
    priceCol: String((o && o.priceCol) || '').trim()
  });
  store.save({
    mapping: {
      fee: pick(p.fee),
      room: pick(p.room),
      item: pick(p.item)
    }
  });
  schema.invalidate();
  const db = await dbm.getShared();
  return { ok: true, message: 'บันทึกการผูกตารางเรียบร้อย', meta: await schema.discover(db, true) };
});

// ---------------------------------------------------------------- กล่องที่ 1: fee_schedule ผูกกับห้องตรวจ

route('fs.list', 'session', async (p) => {
  const db = await dbm.getShared();
  const meta = await schema.discover(db);
  if (!meta.fee) {
    return { ok: true, rows: [], source: '',
      message: 'ไม่พบตารางรายการ fee_schedule ในฐานข้อมูล กรุณากดปุ่ม "แหล่งข้อมูล" เพื่อผูกตารางเอง' };
  }
  const kw = String(p.keyword || '').trim();
  let sql = 'SELECT ' + db.q(meta.fee.idCol) + ' AS id, ' + db.q(meta.fee.nameCol) + ' AS name FROM ' + db.q(meta.fee.table);
  const params = [];
  if (kw) {
    sql += ' WHERE ' + db.q(meta.fee.idCol) + ' LIKE ? OR ' + db.q(meta.fee.nameCol) + ' LIKE ?';
    params.push('%' + kw + '%', '%' + kw + '%');
  }
  sql += ' ORDER BY 1';
  const rows = await db.query(sql, params);
  return {
    ok: true,
    source: meta.fee.table + ' (' + meta.fee.idCol + ', ' + meta.fee.nameCol + ')',
    rows: rows.map(r => ({ id: String(r.id == null ? '' : r.id), name: String(r.name == null ? '' : r.name) }))
  };
});

route('room.list', 'session', async (p) => {
  const db = await dbm.getShared();
  const meta = await schema.discover(db);
  if (!meta.room) {
    return { ok: true, rows: [], source: '',
      message: 'ไม่พบตารางห้องตรวจในฐานข้อมูล กรุณากดปุ่ม "แหล่งข้อมูล" เพื่อผูกตารางเอง' };
  }
  const kw = String(p.keyword || '').trim();
  let sql = 'SELECT ' + db.q(meta.room.idCol) + ' AS id, ' + db.q(meta.room.nameCol) + ' AS name FROM ' + db.q(meta.room.table);
  const params = [];
  if (kw) {
    sql += ' WHERE ' + db.q(meta.room.idCol) + ' LIKE ? OR ' + db.q(meta.room.nameCol) + ' LIKE ?';
    params.push('%' + kw + '%', '%' + kw + '%');
  }
  sql += ' ORDER BY 1';
  const rows = await db.query(sql, params);
  return { ok: true, source: meta.room.table + ' (' + meta.room.idCol + ', ' + meta.room.nameCol + ')', rows: rows.map(r => ({ id: String(r.id == null ? '' : r.id), name: String(r.name == null ? '' : r.name) })) };
});

route('bind.list', 'session', async () => {
  const db = await dbm.getShared();
  await schema.ensureTables(db);
  const rows = await db.query(
    'SELECT id, fee_schedule_id, fee_schedule_name, room_code, room_name, active, note, updated_at FROM ' +
    db.q('adp_fee_schedule_room') + ' ORDER BY fee_schedule_id, room_code');
  return { ok: true, rows: rows };
});

route('bind.save', 'session', async (p) => {
  const db = await dbm.getShared();
  await schema.ensureTables(db);
  const fsId = String(p.feeScheduleId || '').trim();
  const room = String(p.roomCode || '').trim();
  if (!fsId || !room) return { ok: false, message: 'กรุณาเลือก fee_schedule และห้องตรวจ' };
  const active = p.active === false || p.active === 'N' ? 'N' : 'Y';
  const vals = [fsId, String(p.feeScheduleName || ''), room, String(p.roomName || ''), active, String(p.note || ''), nowStamp()];

  if (p.id) {
    await db.exec('UPDATE ' + db.q('adp_fee_schedule_room') +
      ' SET fee_schedule_id=?, fee_schedule_name=?, room_code=?, room_name=?, active=?, note=?, updated_at=? WHERE id=?',
      vals.concat([Number(p.id)]));
    return { ok: true, message: 'แก้ไขรายการเรียบร้อย' };
  }
  const dup = await db.query('SELECT id FROM ' + db.q('adp_fee_schedule_room') +
    ' WHERE fee_schedule_id=? AND room_code=?', [fsId, room]);
  if (dup.length) return { ok: false, message: 'มีการผูก fee_schedule นี้กับห้องตรวจนี้อยู่แล้ว' };

  await db.exec('INSERT INTO ' + db.q('adp_fee_schedule_room') +
    ' (fee_schedule_id, fee_schedule_name, room_code, room_name, active, note, updated_at) VALUES (?,?,?,?,?,?,?)', vals);
  return { ok: true, message: 'เพิ่มรายการเรียบร้อย' };
});

route('bind.delete', 'session', async (p) => {
  const db = await dbm.getShared();
  await schema.ensureTables(db);
  if (!p.id) return { ok: false, message: 'ไม่พบรายการที่ต้องการลบ' };
  await db.exec('DELETE FROM ' + db.q('adp_fee_schedule_room') + ' WHERE id=?', [Number(p.id)]);
  return { ok: true, message: 'ลบรายการเรียบร้อย' };
});

// ---------------------------------------------------------------- กล่องที่ 2: ตั้งค่าดีดค่าบริการอัตโนมัติ

route('item.search', 'session', async (p) => {
  const db = await dbm.getShared();
  const meta = await schema.discover(db);
  if (!meta.item) return { ok: true, rows: [], message: 'ไม่พบตารางค่าบริการ (nondrugitems) ในฐานข้อมูล' };
  const kw = String(p.keyword || '').trim();
  const cols = [db.q(meta.item.idCol) + ' AS icode', db.q(meta.item.nameCol) + ' AS name'];
  if (meta.item.priceCol) cols.push(db.q(meta.item.priceCol) + ' AS unitprice');
  let sql = 'SELECT ' + cols.join(', ') + ' FROM ' + db.q(meta.item.table);
  const params = [];
  if (kw) {
    sql += ' WHERE ' + db.q(meta.item.idCol) + ' LIKE ? OR ' + db.q(meta.item.nameCol) + ' LIKE ?';
    params.push('%' + kw + '%', '%' + kw + '%');
  }
  sql += ' ORDER BY 2';
  const rows = await db.query(sql, params);
  return { ok: true, source: meta.item.table, rows: rows.slice(0, 200) };
});

route('rule.list', 'session', async () => {
  const db = await dbm.getShared();
  await schema.ensureTables(db);
  const rows = await db.query(
    'SELECT id, fee_schedule_id, room_code, icode, item_name, qty, unitprice, active, note, updated_at FROM ' +
    db.q('adp_auto_rule') + ' ORDER BY fee_schedule_id, icode');
  return { ok: true, rows: rows };
});

route('rule.save', 'session', async (p) => {
  const db = await dbm.getShared();
  await schema.ensureTables(db);
  const fsId = String(p.feeScheduleId || '').trim();
  const icode = String(p.icode || '').trim();
  if (!fsId || !icode) return { ok: false, message: 'กรุณาเลือก fee_schedule และรายการค่าบริการ' };
  const active = p.active === false || p.active === 'N' ? 'N' : 'Y';
  const vals = [fsId, String(p.roomCode || ''), icode, String(p.itemName || ''),
    Number(p.qty) || 1, Number(p.unitprice) || 0, active, String(p.note || ''), nowStamp()];

  if (p.id) {
    await db.exec('UPDATE ' + db.q('adp_auto_rule') +
      ' SET fee_schedule_id=?, room_code=?, icode=?, item_name=?, qty=?, unitprice=?, active=?, note=?, updated_at=? WHERE id=?',
      vals.concat([Number(p.id)]));
    return { ok: true, message: 'แก้ไขกฎเรียบร้อย' };
  }
  await db.exec('INSERT INTO ' + db.q('adp_auto_rule') +
    ' (fee_schedule_id, room_code, icode, item_name, qty, unitprice, active, note, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', vals);
  return { ok: true, message: 'เพิ่มกฎเรียบร้อย' };
});

route('rule.delete', 'session', async (p) => {
  const db = await dbm.getShared();
  await schema.ensureTables(db);
  if (!p.id) return { ok: false, message: 'ไม่พบกฎที่ต้องการลบ' };
  await db.exec('DELETE FROM ' + db.q('adp_auto_rule') + ' WHERE id=?', [Number(p.id)]);
  return { ok: true, message: 'ลบกฎเรียบร้อย' };
});

// ---------------------------------------------------------------- fee_schedule ที่ผูกกับห้องตรวจ (อ่านอย่างเดียว)
// อ่านจากตารางของ HOSxP โดยตรง: depcode_fee_schedule ผูกกับ kskdepartment และ nhso_fee_schedule_type
route('ksk.list', 'session', async () => {
  const db = await dbm.getShared();
  const rows = await db.query(
    'select k.depcode,k.department,nhso_fee_schedule_type_name,n.adp_code ' +
    'from depcode_fee_schedule d ' +
    'left outer join kskdepartment k on k.depcode=d.depcode ' +
    'left outer join nhso_fee_schedule_type n on n.nhso_fee_schedule_type_id=d.nhso_fee_schedule_type_id ' +
    'order by k.department', []);
  return {
    ok: true,
    rows: rows.map(r => ({
      depcode: r.depcode == null ? '' : String(r.depcode),
      department: r.department == null ? '' : String(r.department),
      nhso_fee_schedule_type_name: r.nhso_fee_schedule_type_name == null ? '' : String(r.nhso_fee_schedule_type_name),
      adp_code: r.adp_code == null ? '' : String(r.adp_code)
    }))
  };
});

route('engine.get', 'session', async () => ({ ok: true, status: engine.status() }));

route('engine.save', 'session', async (p) => {
  const src = p.source || {};
  store.save({
    engine: {
      enabled: !!p.enabled,
      intervalSec: Math.max(10, Number(p.intervalSec) || 60),
      dryRun: p.dryRun === false ? false : true,
      source: {
        table: String(src.table || '').trim(),
        feeCol: String(src.feeCol || '').trim(),
        vnCol: String(src.vnCol || 'vn').trim(),
        hnCol: String(src.hnCol || 'hn').trim(),
        dateCol: String(src.dateCol || '').trim(),
        roomCol: String(src.roomCol || '').trim()
      }
    }
  });
  engine.start();
  return { ok: true, message: 'บันทึกการตั้งค่าเรียบร้อย', status: engine.status() };
});

route('engine.run', 'session', async (p) => {
  const summary = await engine.runOnce({ vn: p.vn ? String(p.vn).trim() : '', forceApply: !!p.forceApply });
  return { ok: true, summary: summary };
});

route('engine.log', 'session', async (p) => {
  const db = await dbm.getShared();
  await schema.ensureTables(db);
  const limit = Math.min(500, Math.max(1, Number(p.limit) || 100));
  const rows = await db.query(
    'SELECT id, log_time, vn, hn, fee_schedule_id, room_code, icode, qty, status, message FROM ' +
    db.q('adp_auto_log') + ' ORDER BY id DESC ' + (db.driver === 'pg' ? 'LIMIT ' + limit : 'LIMIT ' + limit));
  return { ok: true, rows: rows };
});

route('engine.clearLog', 'session', async () => {
  const db = await dbm.getShared();
  await schema.ensureTables(db);
  await db.exec('DELETE FROM ' + db.q('adp_auto_log'));
  return { ok: true, message: 'ล้างประวัติเรียบร้อย' };
});

// ---------------------------------------------------------------- ทะเบียนผู้ได้รับ fee_schedule
// อ่านจาก ovst + ovst_fee_schedule ของ HOSxP โดยตรง
// auto_opi_guid_1 ว่าง = ยังไม่ได้ดีดค่าใช้จ่าย ADP เข้า opitemrece

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** pg คืนคอลัมน์ date เป็น Date object ส่วน mysql ตั้ง dateStrings ไว้แล้ว จึงต้องปรับให้เป็น YYYY-MM-DD เหมือนกัน */
function ymd(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const p = n => String(n).padStart(2, '0');
    return v.getFullYear() + '-' + p(v.getMonth() + 1) + '-' + p(v.getDate());
  }
  return String(v).slice(0, 10);
}

const FS_REG_FROM =
  ' FROM ovst o' +
  ' JOIN ovst_fee_schedule f ON f.vn = o.vn' +
  ' LEFT OUTER JOIN pttype p ON p.pttype = o.pttype' +
  ' LEFT OUTER JOIN patient pp ON pp.hn = o.hn' +
  ' LEFT OUTER JOIN kskdepartment k ON k.depcode = f.depcode' +
  ' LEFT OUTER JOIN nhso_fee_schedule_type fs ON fs.nhso_fee_schedule_type_id = f.nhso_fee_schedule_type_id' +
  ' WHERE o.vstdate BETWEEN ? AND ?';

// คิวรี่สรุปไม่ต้องใช้ชื่อชนิด fee_schedule จึงตัด join ที่ไม่จำเป็นออก
const FS_SUM_FROM = FS_REG_FROM.replace(
  ' LEFT OUTER JOIN nhso_fee_schedule_type fs ON fs.nhso_fee_schedule_type_id = f.nhso_fee_schedule_type_id', '');

route('visit.feeSchedule', 'session', async (p) => {
  const db = await dbm.getShared();
  const from = String(p.from || '').trim();
  const to = String(p.to || '').trim();
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
    return { ok: false, message: 'กรุณาเลือกช่วงวันที่ให้ครบทั้งวันเริ่มต้นและวันสิ้นสุด' };
  }
  if (from > to) return { ok: false, message: 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด' };

  // Y = ดีดค่าใช้จ่ายแล้ว, N = ยังไม่ดีด, ว่าง = ทั้งหมด
  const status = (p.status === 'Y' || p.status === 'N') ? p.status : '';
  const limit = Math.min(5000, Math.max(1, Number(p.limit) || 3000));

  let where = '';
  if (status === 'N') where = ' AND f.auto_opi_guid_1 IS NULL';
  if (status === 'Y') where = ' AND f.auto_opi_guid_1 IS NOT NULL';

  const sql =
    'SELECT o.hn, o.vn, o.vstdate,' +
    " concat(pp.pname, pp.fname, ' ', pp.lname) AS ptname," +
    ' f.depcode, k.department, fs.nhso_fee_schedule_type_name AS fs_name,' +
    ' o.pttype, p.name AS pttype_name,' +
    ' CASE WHEN f.auto_opi_guid_1 IS NULL THEN 0 ELSE 1 END AS charged' +
    FS_REG_FROM + where +
    ' ORDER BY f.depcode, o.vstdate, o.hn LIMIT ' + limit;

  const rows = await db.query(sql, [from, to]);

  // ตัวเลขสรุปนับจากทั้งช่วงวันที่เสมอ ไม่ขึ้นกับตัวกรองสถานะ จะได้เห็นภาพรวม
  const sum = await db.query(
    'SELECT COUNT(*) AS total,' +
    ' SUM(CASE WHEN f.auto_opi_guid_1 IS NULL THEN 1 ELSE 0 END) AS not_charged' +
    FS_SUM_FROM, [from, to]);
  const total = Number((sum[0] && sum[0].total) || 0);
  const notCharged = Number((sum[0] && sum[0].not_charged) || 0);

  return {
    ok: true,
    truncated: rows.length >= limit,
    summary: { total: total, charged: total - notCharged, notCharged: notCharged },
    rows: rows.map(r => ({
      hn: r.hn == null ? '' : String(r.hn),
      vn: r.vn == null ? '' : String(r.vn),
      vstdate: ymd(r.vstdate),
      ptname: r.ptname == null ? '' : String(r.ptname),
      depcode: r.depcode == null ? '' : String(r.depcode),
      department: r.department == null ? '' : String(r.department),
      fs_name: r.fs_name == null ? '' : String(r.fs_name),
      pttype: r.pttype == null ? '' : String(r.pttype),
      pttype_name: r.pttype_name == null ? '' : String(r.pttype_name),
      charged: Number(r.charged) === 1
    }))
  };
});


// ---------------------------------------------------------------- ตัวดีดค่าใช้จ่าย ADP

route('adp.get', 'session', async () => {
  const st = adp.status();
  let wait = { rows: 0, vns: 0 };
  try { wait = await adp.pending(); } catch (e) { /* อ่านคิวไม่ได้ก็โชว์ศูนย์ */ }
  return { ok: true, status: st, pending: wait };
});

route('adp.save', 'session', async (p, ctx) => {
  const officerId = String((ctx.session && ctx.session.user && ctx.session.user.officerId) || '').trim();
  const enabled = !!p.enabled;
  if (enabled && !/^\d+$/.test(officerId)) {
    return { ok: false, message: 'ผู้ใช้ที่เข้าสู่ระบบไม่มี officer_id จึงบันทึก officer_activity_log ไม่ได้' };
  }
  const cur = store.load().adp || {};
  const st = adp.saveSetting({
    enabled: enabled,
    // จำไว้ว่ารอบอัตโนมัติจะบันทึกกิจกรรมในนามของใคร เพราะตอนนั้นไม่มี session
    officerId: officerId || String(cur.officerId || ''),
    maxVnPerRun: Math.max(1, Math.min(2000, Number(p.maxVnPerRun) || cur.maxVnPerRun || 500))
  });
  return {
    ok: true,
    message: enabled
      ? 'เปิดตัวดีดค่าใช้จ่ายแล้ว ระบบจะตรวจและดีดให้ทุก ' + st.checkEveryMin + ' นาที'
      : 'ปิดตัวดีดค่าใช้จ่ายแล้ว จะไม่มีการเขียนใด ๆ จนกว่าจะกดเปิดอีกครั้ง',
    status: st
  };
});

/** ดีดเดี๋ยวนี้ จำกัดช่วงวันที่ได้ ตามที่เลือกบนหน้าทะเบียน */
route('adp.run', 'session', async (p, ctx) => {
  const officerId = String((ctx.session && ctx.session.user && ctx.session.user.officerId) || '').trim();
  if (!/^\d+$/.test(officerId)) {
    return { ok: false, message: 'ผู้ใช้ที่เข้าสู่ระบบไม่มี officer_id จึงบันทึก officer_activity_log ไม่ได้' };
  }
  const from = String(p.from || '');
  const to = String(p.to || '');
  const summary = await adp.runOnce({
    from: from, to: to, officerId: officerId,
    // กด "ดีดทั้งหมดที่ค้าง" (ไม่ระบุช่วงวันที่) ให้กวาดจนหมดคิวเหมือนรอบประจำวัน
    sweep: !from && !to,
    trigger: 'manual'
  });
  return { ok: !summary.error, message: summary.error || '', summary: summary };
});

route('adp.pending', 'session', async (p) => {
  return { ok: true, pending: await adp.pending(String(p.from || ''), String(p.to || '')) };
});

route('adp.log', 'session', async (p) => {
  const db = await dbm.getShared();
  await schema.ensureTables(db);
  const limit = Math.min(500, Math.max(1, Number(p.limit) || 100));
  const rows = await db.query(
    'SELECT id, log_time, vn, hn, icode, qty, status, message FROM ' +
    db.q('adp_auto_log') + ' ORDER BY id DESC LIMIT ' + limit);
  return { ok: true, rows: rows };
});

route('adp.clearLog', 'session', async () => {
  const db = await dbm.getShared();
  await schema.ensureTables(db);
  await db.exec('DELETE FROM ' + db.q('adp_auto_log'));
  return { ok: true, message: 'ล้างประวัติเรียบร้อย' };
});

module.exports = { ROUTES };
