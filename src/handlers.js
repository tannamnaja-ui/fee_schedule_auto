'use strict';
const C = require('./crypto');
const store = require('./store');
const dbm = require('./db');
const schema = require('./schema');
const auth = require('./auth');
const engine = require('./engine');
const adp = require('./adp');
const cancer = require('./cancer');
const dentpreg = require('./dentpreg');
const palliative = require('./palliative');
const erucae = require('./erucae');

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
    'select k.depcode,k.department,d.nhso_fee_schedule_type_id,' +
    'nhso_fee_schedule_type_name,n.adp_code ' +
    'from depcode_fee_schedule d ' +
    'left outer join kskdepartment k on k.depcode=d.depcode ' +
    'left outer join nhso_fee_schedule_type n on n.nhso_fee_schedule_type_id=d.nhso_fee_schedule_type_id ' +
    'order by k.department', []);
  return {
    ok: true,
    rows: rows.map(r => ({
      depcode: r.depcode == null ? '' : String(r.depcode),
      department: r.department == null ? '' : String(r.department),
      nhso_fee_schedule_type_id: r.nhso_fee_schedule_type_id == null ? '' : String(r.nhso_fee_schedule_type_id),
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
  // ห้องตรวจแสดงตามห้องหลักของ visit (ovst.main_dep) ไม่ใช่ห้องที่กดเลือก fee_schedule
  ' LEFT OUTER JOIN kskdepartment k ON k.depcode = o.main_dep' +
  ' LEFT OUTER JOIN nhso_fee_schedule_type fs ON fs.nhso_fee_schedule_type_id = f.nhso_fee_schedule_type_id' +
  // ผลตรวจของ HOSxP เอง 1 แถวต่อ vn: data_ok Y = มีรายการค่าบริการครบ, N = ยังขาด (เหตุผลอยู่ใน data_error_desc)
  ' LEFT OUTER JOIN ovst_fee_schedule_summary s ON s.vn = f.vn' +
  ' WHERE o.vstdate BETWEEN ? AND ?';

// ชนิด fee_schedule นี้มีรายการ ADP ให้ดีดหรือไม่ (เงื่อนไขเดียวกับตัวดีดใน adp.js)
// ชนิดที่ไม่มี adp_code หรือ nondrugitems ที่ผูกไว้ถูกปิดหมด จะไม่มีวันถูกดีด ต้องแยกออกจาก "รอดีด"
const FS_HAS_ADP =
  "EXISTS (SELECT 1 FROM nondrugitems n WHERE n.nhso_adp_code = fs.adp_code AND n.icode IS NOT NULL AND n.istatus = 'Y')";

// สถานะค่าใช้จ่ายของแต่ละแถว fee_schedule (ใช้แสดงผลเท่านั้น ไม่กระทบเงื่อนไขของตัวดีด)
//   ดีดจากโปรแกรม: ชนิด 101-108 HOSxP ดีดค่าใช้จ่ายให้เอง ยกเว้น 104 ที่แสดงสถานะตามจริง
//     3 = ดีดแล้ว (HOSxP ตรวจผ่าน data_ok = Y หรือมี auto_opi_guid_1 แล้ว)
//         ต้องนับ guid ด้วย เพราะ data_ok ไม่ถูกคำนวณใหม่หลังระบบนี้ดีดให้ (เช่น 106 ค้าง N ทั้งที่มีรายการแล้ว)
//     4 = ยังไม่ดีด (data_ok = N), 5 = HOSxP ยังไม่ได้ตรวจ (ไม่มีแถวใน ovst_fee_schedule_summary)
//   1 = เพิ่มค่าใช้จ่าย ADP แล้ว, 0 = รอดีด, 2 = ไม่มีรายการ ADP ให้ดีด
const FS_PROGRAM = 'f.nhso_fee_schedule_type_id BETWEEN 101 AND 108 AND f.nhso_fee_schedule_type_id <> 104';
const FS_STATUS =
  ' CASE WHEN ' + FS_PROGRAM + ' THEN' +
  "   CASE WHEN s.data_ok = 'Y' OR f.auto_opi_guid_1 IS NOT NULL THEN 3 WHEN s.data_ok = 'N' THEN 4 ELSE 5 END" +
  ' WHEN f.auto_opi_guid_1 IS NOT NULL THEN 1' +
  ' WHEN ' + FS_HAS_ADP + ' THEN 0' +
  ' ELSE 2 END';
const FS_STATUS_CODE = { Y: [1], N: [0], X: [2], P: [3, 4, 5], PY: [3], PN: [4, 5] };

route('visit.feeSchedule', 'session', async (p) => {
  const db = await dbm.getShared();
  const from = String(p.from || '').trim();
  const to = String(p.to || '').trim();
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
    return { ok: false, message: 'กรุณาเลือกช่วงวันที่ให้ครบทั้งวันเริ่มต้นและวันสิ้นสุด' };
  }
  if (from > to) return { ok: false, message: 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด' };

  // Y = ดีดค่าใช้จ่ายแล้ว, N = รอดีด, X = ไม่มีรายการ ADP ให้ดีด, P = ดีดจากโปรแกรม, ว่าง = ทั้งหมด
  const status = Object.prototype.hasOwnProperty.call(FS_STATUS_CODE, p.status) ? p.status : '';
  const limit = Math.min(5000, Math.max(1, Number(p.limit) || 3000));

  const where = status ? ' AND (' + FS_STATUS + ') IN (' + FS_STATUS_CODE[status].join(',') + ')' : '';

  const sql =
    'SELECT o.hn, o.vn, o.vstdate,' +
    " concat(pp.pname, pp.fname, ' ', pp.lname) AS ptname," +
    ' o.main_dep AS depcode, k.department, fs.nhso_fee_schedule_type_name AS fs_name,' +
    ' o.pttype, p.name AS pttype_name,' +
    ' f.nhso_fee_schedule_type_id AS fs_id, s.data_error_desc AS prog_err,' + FS_STATUS + ' AS st' +
    FS_REG_FROM + where +
    ' ORDER BY o.main_dep, o.vstdate, o.hn LIMIT ' + limit;

  const rows = await db.query(sql, [from, to]);

  // ตัวเลขสรุปนับจากทั้งช่วงวันที่เสมอ ไม่ขึ้นกับตัวกรองสถานะ จะได้เห็นภาพรวม
  const sumRows = await db.query(
    'SELECT ' + FS_STATUS + ' AS st, COUNT(*) AS n' + FS_REG_FROM + ' GROUP BY 1', [from, to]);
  const cnt = {};
  sumRows.forEach(r => { cnt[Number(r.st)] = Number(r.n) || 0; });
  const total = sumRows.reduce((a, r) => a + (Number(r.n) || 0), 0);

  return {
    ok: true,
    truncated: rows.length >= limit,
    summary: {
      total: total, charged: cnt[1] || 0, notCharged: cnt[0] || 0, noAdp: cnt[2] || 0,
      program: (cnt[3] || 0) + (cnt[4] || 0) + (cnt[5] || 0), programDone: cnt[3] || 0,
      programNot: (cnt[4] || 0) + (cnt[5] || 0)
    },
    rows: rows.map(r => ({
      hn: r.hn == null ? '' : String(r.hn),
      vn: r.vn == null ? '' : String(r.vn),
      vstdate: ymd(r.vstdate),
      ptname: r.ptname == null ? '' : String(r.ptname),
      depcode: r.depcode == null ? '' : String(r.depcode),
      department: r.department == null ? '' : String(r.department),
      fs_id: r.fs_id == null ? '' : String(r.fs_id),
      fs_name: r.fs_name == null ? '' : String(r.fs_name),
      pttype: r.pttype == null ? '' : String(r.pttype),
      pttype_name: r.pttype_name == null ? '' : String(r.pttype_name),
      st: Number(r.st),
      charged: Number(r.st) === 1,
      noAdp: Number(r.st) === 2,
      program: Number(r.st) >= 3,
      // done = HOSxP ดีดแล้ว, not = ยังไม่ดีด, wait = HOSxP ยังไม่ได้ตรวจ
      prog: Number(r.st) === 3 ? 'done' : Number(r.st) === 4 ? 'not' : Number(r.st) === 5 ? 'wait' : '',
      // HOSxP เก็บเหตุผลเป็นข้อความในเครื่องหมายคำพูดคั่นด้วยจุลภาค ตัดเครื่องหมายคำพูดออกให้อ่านง่าย
      prog_err: Number(r.st) >= 4 && r.prog_err ? String(r.prog_err).replace(/"/g, '').replace(/,(?=S)/g, ', ') : ''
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
    // กด "ดีดเฉพาะช่วงวันที่ที่เลือก" เท่านั้นที่ดีดชนิด 101-108 ที่ HOSxP ดีดเองไม่สำเร็จด้วย (เช่น ไม่พบ ADP Code WALKIN)
    // ปุ่ม "ดีดทั้งหมดที่ค้าง" และรอบอัตโนมัติไม่แตะส่วนนี้
    program: !!(from && to),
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

// ---------------------------------------------------------------- เพิ่ม ADP CANCER ตามรหัสโรค

route('cancer.get', 'session', async () => {
  const st = cancer.status();
  let wait = null;
  try { wait = st.fromDate ? await cancer.pending(st.fromDate, '') : null; } catch (e) { /* อ่านไม่ได้ก็ไม่โชว์ */ }
  return { ok: true, status: st, pendingAuto: wait };
});

route('cancer.save', 'session', async (p, ctx) => {
  const officerId = String((ctx.session && ctx.session.user && ctx.session.user.officerId) || '').trim();
  const enabled = !!p.enabled;
  const fromDate = String(p.fromDate || '').trim();
  if (enabled && !/^\d+$/.test(officerId)) {
    return { ok: false, message: 'ผู้ใช้ที่เข้าสู่ระบบไม่มี officer_id จึงบันทึก officer_activity_log ไม่ได้' };
  }
  if (enabled && !DATE_RE.test(fromDate)) {
    return { ok: false, message: 'กรุณาเลือกวันที่เริ่มดีดอัตโนมัติ' };
  }
  const cur = store.load().cancer || {};
  const st = cancer.saveSetting({
    enabled: enabled,
    fromDate: DATE_RE.test(fromDate) ? fromDate : String(cur.fromDate || ''),
    officerId: officerId || String(cur.officerId || '')
  });
  return {
    ok: true,
    message: enabled
      ? 'เปิดการเพิ่ม ADP CANCER อัตโนมัติแล้ว ตรวจทุก ' + st.checkEveryMin + ' นาที ตั้งแต่ visit วันที่ ' + st.fromDate
      : 'ปิดการเพิ่ม ADP CANCER อัตโนมัติแล้ว',
    status: st
  };
});

route('cancer.run', 'session', async (p, ctx) => {
  const officerId = String((ctx.session && ctx.session.user && ctx.session.user.officerId) || '').trim();
  if (!/^\d+$/.test(officerId)) {
    return { ok: false, message: 'ผู้ใช้ที่เข้าสู่ระบบไม่มี officer_id จึงบันทึก officer_activity_log ไม่ได้' };
  }
  const from = String(p.from || '').trim();
  const to = String(p.to || '').trim();
  // กดเองต้องระบุช่วงวันที่เสมอ ย้อนหลังมีเป็นหมื่น visit
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return { ok: false, message: 'กรุณาเลือกช่วงวันที่ให้ครบ' };
  if (from > to) return { ok: false, message: 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด' };
  const summary = await cancer.runOnce({ from: from, to: to, officerId: officerId, trigger: 'manual' });
  return { ok: !summary.error, message: summary.error || '', summary: summary };
});

/** ทะเบียนผู้ป่วยที่ลงรหัสโรคมะเร็ง พร้อมสถานะว่ามี ADP CANCER ใน vn แล้วหรือยัง */
route('cancer.list', 'session', async (p) => {
  const db = await dbm.getShared();
  const from = String(p.from || '').trim();
  const to = String(p.to || '').trim();
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return { ok: false, message: 'กรุณาเลือกช่วงวันที่ให้ครบ' };
  if (from > to) return { ok: false, message: 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด' };
  const status = (p.status === 'Y' || p.status === 'N') ? p.status : '';
  const limit = 3000;

  const base =
    ' FROM ovst o' +
    ' LEFT OUTER JOIN patient pp ON pp.hn = o.hn' +
    ' LEFT OUTER JOIN kskdepartment k ON k.depcode = o.main_dep' +
    ' LEFT OUTER JOIN pttype p ON p.pttype = o.pttype' +
    ' WHERE o.vstdate BETWEEN ? AND ? AND ' + cancer.HAS_DIAG;
  const where = status === 'Y' ? ' AND ' + cancer.HAS_CA : status === 'N' ? ' AND NOT ' + cancer.HAS_CA : '';

  const rows = await db.query(
    'SELECT o.hn, o.vn, o.vstdate, concat(pp.pname, pp.fname, \' \', pp.lname) AS ptname,' +
    ' o.main_dep AS depcode, k.department, o.pttype, p.name AS pttype_name,' +
    " (SELECT string_agg(DISTINCT d.icd10, ', ' ORDER BY d.icd10) FROM ovstdiag d WHERE d.vn = o.vn AND " + cancer.DIAG + ') AS icd10,' +
    ' CASE WHEN ' + cancer.HAS_CA + ' THEN 1 ELSE 0 END AS has_ca,' +
    // ใครเป็นคนเพิ่ม: ระบบนี้ (ADD_ca), ตัวดีด fee_schedule (ADD_fs) หรือคีย์มือ/HOSxP
    ' (SELECT x.sp_use FROM opitemrece x JOIN nondrugitems nx ON nx.icode = x.icode' +
    "   WHERE x.vn = o.vn AND nx.nhso_adp_code = 'CANCER' ORDER BY x.hos_guid LIMIT 1) AS ca_src" +
    base + where + ' ORDER BY o.vstdate, o.main_dep, o.hn LIMIT ' + limit, [from, to]);

  const sum = await db.query(
    'SELECT COUNT(*) AS total, SUM(CASE WHEN ' + cancer.HAS_CA + ' THEN 1 ELSE 0 END) AS has_ca' + base, [from, to]);
  const total = Number((sum[0] && sum[0].total) || 0);
  const has = Number((sum[0] && sum[0].has_ca) || 0);

  const str = v => (v == null ? '' : String(v));
  return {
    ok: true,
    truncated: rows.length >= limit,
    summary: { total: total, has: has, missing: total - has },
    rows: rows.map(r => ({
      hn: str(r.hn), vn: str(r.vn), vstdate: ymd(r.vstdate), ptname: str(r.ptname),
      depcode: str(r.depcode), department: str(r.department),
      pttype: str(r.pttype), pttype_name: str(r.pttype_name), icd10: str(r.icd10),
      has: Number(r.has_ca) === 1,
      src: r.ca_src == null ? '' : String(r.ca_src)
    }))
  };
});

// ---------------------------------------------------------------- เพิ่ม ADP ทันตกรรมหญิงตั้งครรภ์ (30008 + 30009)

route('dent.get', 'session', async () => {
  const st = dentpreg.status();
  let wait = null;
  try { wait = st.fromDate ? await dentpreg.pending(st.fromDate, '') : null; } catch (e) { /* อ่านไม่ได้ก็ไม่โชว์ */ }
  return { ok: true, status: st, pendingAuto: wait };
});

route('dent.save', 'session', async (p, ctx) => {
  const officerId = String((ctx.session && ctx.session.user && ctx.session.user.officerId) || '').trim();
  const enabled = !!p.enabled;
  const fromDate = String(p.fromDate || '').trim();
  if (enabled && !/^\d+$/.test(officerId)) {
    return { ok: false, message: 'ผู้ใช้ที่เข้าสู่ระบบไม่มี officer_id จึงบันทึก officer_activity_log ไม่ได้' };
  }
  if (enabled && !DATE_RE.test(fromDate)) return { ok: false, message: 'กรุณาเลือกวันที่เริ่มดีดอัตโนมัติ' };
  const cur = store.load().dentpreg || {};
  const st = dentpreg.saveSetting({
    enabled: enabled,
    fromDate: DATE_RE.test(fromDate) ? fromDate : String(cur.fromDate || ''),
    officerId: officerId || String(cur.officerId || '')
  });
  return {
    ok: true,
    message: enabled
      ? 'เปิดการเพิ่ม ADP ทันตกรรมหญิงตั้งครรภ์อัตโนมัติแล้ว ตรวจทุก ' + st.checkEveryMin + ' นาที ตั้งแต่ visit วันที่ ' + st.fromDate
      : 'ปิดการเพิ่ม ADP ทันตกรรมหญิงตั้งครรภ์อัตโนมัติแล้ว',
    status: st
  };
});

route('dent.run', 'session', async (p, ctx) => {
  const officerId = String((ctx.session && ctx.session.user && ctx.session.user.officerId) || '').trim();
  if (!/^\d+$/.test(officerId)) {
    return { ok: false, message: 'ผู้ใช้ที่เข้าสู่ระบบไม่มี officer_id จึงบันทึก officer_activity_log ไม่ได้' };
  }
  const from = String(p.from || '').trim();
  const to = String(p.to || '').trim();
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return { ok: false, message: 'กรุณาเลือกช่วงวันที่ให้ครบ' };
  if (from > to) return { ok: false, message: 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด' };
  const summary = await dentpreg.runOnce({ from: from, to: to, officerId: officerId, trigger: 'manual' });
  return { ok: !summary.error, message: summary.error || '', summary: summary };
});

/** ทะเบียน visit ที่มี ADP 30008 หรือ 30009 พร้อมสถานะครบคู่หรือขาดตัวไหน */
route('dent.list', 'session', async (p) => {
  const db = await dbm.getShared();
  const from = String(p.from || '').trim();
  const to = String(p.to || '').trim();
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return { ok: false, message: 'กรุณาเลือกช่วงวันที่ให้ครบ' };
  if (from > to) return { ok: false, message: 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด' };
  const limit = 3000;
  const h8 = dentpreg.has('30008');
  const h9 = dentpreg.has('30009');
  // Y = ครบ 2 ตัว, N = ขาดและเข้าเงื่อนไข (จะถูกเพิ่ม), X = ขาดแต่ไม่เข้าเงื่อนไขสิทธิ/สัญชาติ
  const ST = 'CASE WHEN ' + dentpreg.HAS_BOTH + " THEN 'Y' WHEN " + dentpreg.ELIG + " THEN 'N' ELSE 'X' END";
  const status = ['Y', 'N', 'X'].indexOf(p.status) >= 0 ? p.status : '';

  const base =
    ' FROM ovst o' +
    ' LEFT OUTER JOIN patient pp ON pp.hn = o.hn' +
    ' LEFT OUTER JOIN kskdepartment k ON k.depcode = o.main_dep' +
    ' LEFT OUTER JOIN pttype p ON p.pttype = o.pttype' +
    ' WHERE o.vstdate BETWEEN ? AND ? AND ' + dentpreg.HAS_ANY;
  const where = status ? ' AND (' + ST + ") = '" + status + "'" : '';

  const rows = await db.query(
    "SELECT o.hn, o.vn, o.vstdate, concat(pp.pname, pp.fname, ' ', pp.lname) AS ptname," +
    ' o.main_dep AS depcode, k.department, o.pttype, p.name AS pttype_name, p.hipdata_code,' +
    ' TRIM(pp.citizenship) AS citizenship,' +
    ' CASE WHEN ' + h8 + ' THEN 1 ELSE 0 END AS h8, CASE WHEN ' + h9 + ' THEN 1 ELSE 0 END AS h9,' +
    ' CASE WHEN ' + dentpreg.RIGHT_OK + ' THEN 1 ELSE 0 END AS right_ok,' +
    ' CASE WHEN ' + dentpreg.THAI_OK + ' THEN 1 ELSE 0 END AS thai_ok,' +
    ' ' + ST + ' AS st' +
    base + where + ' ORDER BY o.vstdate, o.main_dep, o.hn LIMIT ' + limit, [from, to]);

  const sumRows = await db.query('SELECT ' + ST + ' AS st, COUNT(*) AS n' + base + ' GROUP BY 1', [from, to]);
  const cnt = { Y: 0, N: 0, X: 0 };
  sumRows.forEach(r => { cnt[String(r.st)] = Number(r.n) || 0; });

  const str = v => (v == null ? '' : String(v));
  return {
    ok: true,
    truncated: rows.length >= limit,
    summary: { total: cnt.Y + cnt.N + cnt.X, both: cnt.Y, missing: cnt.N, notEligible: cnt.X },
    rows: rows.map(r => ({
      hn: str(r.hn), vn: str(r.vn), vstdate: ymd(r.vstdate), ptname: str(r.ptname),
      depcode: str(r.depcode), department: str(r.department),
      pttype: str(r.pttype), pttype_name: str(r.pttype_name), hipdata: str(r.hipdata_code),
      citizenship: str(r.citizenship),
      h8: Number(r.h8) === 1, h9: Number(r.h9) === 1,
      rightOk: Number(r.right_ok) === 1, thaiOk: Number(r.thai_ok) === 1,
      st: str(r.st)
    }))
  };
});

// ---------------------------------------------------------------- เพิ่ม ADP Palliative (55911)

route('pal.get', 'session', async () => {
  const st = palliative.status();
  let wait = null;
  try { wait = st.fromDate ? await palliative.pending(st.fromDate, '') : null; } catch (e) { /* อ่านไม่ได้ก็ไม่โชว์ */ }
  return { ok: true, status: st, pendingAuto: wait };
});

route('pal.save', 'session', async (p, ctx) => {
  const officerId = String((ctx.session && ctx.session.user && ctx.session.user.officerId) || '').trim();
  const enabled = !!p.enabled;
  const fromDate = String(p.fromDate || '').trim();
  if (enabled && !/^\d+$/.test(officerId)) {
    return { ok: false, message: 'ผู้ใช้ที่เข้าสู่ระบบไม่มี officer_id จึงบันทึก officer_activity_log ไม่ได้' };
  }
  if (enabled && !DATE_RE.test(fromDate)) return { ok: false, message: 'กรุณาเลือกวันที่เริ่มดีดอัตโนมัติ' };
  const cur = store.load().palliative || {};
  const st = palliative.saveSetting({
    enabled: enabled,
    fromDate: DATE_RE.test(fromDate) ? fromDate : String(cur.fromDate || ''),
    officerId: officerId || String(cur.officerId || '')
  });
  return {
    ok: true,
    message: enabled
      ? 'เปิดการเพิ่ม ADP Palliative อัตโนมัติแล้ว ตรวจทุก ' + st.checkEveryMin + ' นาที ตั้งแต่ visit วันที่ ' + st.fromDate
      : 'ปิดการเพิ่ม ADP Palliative อัตโนมัติแล้ว',
    status: st
  };
});

route('pal.run', 'session', async (p, ctx) => {
  const officerId = String((ctx.session && ctx.session.user && ctx.session.user.officerId) || '').trim();
  if (!/^\d+$/.test(officerId)) {
    return { ok: false, message: 'ผู้ใช้ที่เข้าสู่ระบบไม่มี officer_id จึงบันทึก officer_activity_log ไม่ได้' };
  }
  const from = String(p.from || '').trim();
  const to = String(p.to || '').trim();
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return { ok: false, message: 'กรุณาเลือกช่วงวันที่ให้ครบ' };
  if (from > to) return { ok: false, message: 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด' };
  const summary = await palliative.runOnce({ from: from, to: to, officerId: officerId, trigger: 'manual' });
  return { ok: !summary.error, message: summary.error || '', summary: summary };
});

/** ทะเบียน visit ที่มี Z515 และ Z718 ทั้งคู่ (ไม่รวมสิทธิข้าราชการ) พร้อมสถานะ ADP ทั้ง 4 ตัว */
route('pal.list', 'session', async (p) => {
  const db = await dbm.getShared();
  const from = String(p.from || '').trim();
  const to = String(p.to || '').trim();
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return { ok: false, message: 'กรุณาเลือกช่วงวันที่ให้ครบ' };
  if (from > to) return { ok: false, message: 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด' };
  const limit = 3000;
  const CODES = palliative.CODES;
  // Y = มี ADP ครบทุกตัวแล้ว, N = ยังขาดอย่างน้อย 1 ตัว (จะเพิ่ม)
  const ST = 'CASE WHEN ' + palliative.HAS_ALL + " THEN 'Y' ELSE 'N' END";
  const status = ['Y', 'N'].indexOf(p.status) >= 0 ? p.status : '';

  const base =
    ' FROM ovst o' +
    ' LEFT OUTER JOIN patient pp ON pp.hn = o.hn' +
    ' LEFT OUTER JOIN kskdepartment k ON k.depcode = o.main_dep' +
    ' LEFT OUTER JOIN pttype p ON p.pttype = o.pttype' +
    ' WHERE o.vstdate BETWEEN ? AND ? AND ' + palliative.RELATED + ' AND NOT ' + palliative.IS_GOV;
  const where = status ? ' AND (' + ST + ") = '" + status + "'" : '';
  const flag = sql => 'CASE WHEN ' + sql + ' THEN 1 ELSE 0 END';
  const codeCols = CODES.map((c, i) => flag(c.has) + ' AS a' + i).join(', ');

  const rows = await db.query(
    "SELECT o.hn, o.vn, o.vstdate, concat(pp.pname, pp.fname, ' ', pp.lname) AS ptname," +
    ' o.main_dep AS depcode, k.department, o.pttype, p.name AS pttype_name, p.hipdata_code,' +
    ' ' + flag(palliative.HAS_Z515) + ' AS z515, ' + flag(palliative.HAS_Z718) + ' AS z718,' +
    ' ' + codeCols + ', ' + ST + ' AS st' +
    base + where + ' ORDER BY o.vstdate, o.main_dep, o.hn LIMIT ' + limit, [from, to]);

  // สรุป: ทั้งหมด / ครบ / รอเพิ่ม และจำนวนที่ขาดแยกตามรหัส
  const sum = await db.query(
    'SELECT COUNT(*) AS total, SUM(' + flag(palliative.HAS_ALL) + ') AS done, ' +
    CODES.map((c, i) => 'SUM(' + flag('NOT ' + c.has) + ') AS l' + i).join(', ') + base, [from, to]);
  const s0 = sum[0] || {};
  const total = Number(s0.total) || 0;
  const done = Number(s0.done) || 0;
  const lack = {};
  CODES.forEach((c, i) => { lack[c.label] = Number(s0['l' + i]) || 0; });

  const str = v => (v == null ? '' : String(v));
  return {
    ok: true,
    truncated: rows.length >= limit,
    codes: CODES.map(c => c.label),
    summary: { total: total, done: done, missing: total - done, lack: lack },
    rows: rows.map(r => {
      const has = {};
      CODES.forEach((c, i) => { has[c.label] = Number(r['a' + i]) === 1; });
      return {
        hn: str(r.hn), vn: str(r.vn), vstdate: ymd(r.vstdate), ptname: str(r.ptname),
        depcode: str(r.depcode), department: str(r.department),
        pttype: str(r.pttype), pttype_name: str(r.pttype_name), hipdata: str(r.hipdata_code),
        z515: Number(r.z515) === 1, z718: Number(r.z718) === 1,
        has: has, st: str(r.st)
      };
    })
  };
});

// ---------------------------------------------------------------- ER คุณภาพ: UC/AE + ADP ER-EXT

route('er.get', 'session', async () => {
  const st = erucae.status();
  let wait = null;
  try { wait = st.fromDate ? await erucae.pending(st.fromDate, '') : null; } catch (e) { /* อ่านไม่ได้ก็ไม่โชว์ */ }
  return { ok: true, status: st, defaults: erucae.DEFAULT_TIMES, pendingAuto: wait };
});

route('er.save', 'session', async (p, ctx) => {
  const officerId = String((ctx.session && ctx.session.user && ctx.session.user.officerId) || '').trim();
  const enabled = !!p.enabled;
  const fromDate = String(p.fromDate || '').trim();
  if (enabled && !/^\d+$/.test(officerId)) {
    return { ok: false, message: 'ผู้ใช้ที่เข้าสู่ระบบไม่มี officer_id จึงบันทึก officer_activity_log ไม่ได้' };
  }
  if (enabled && !DATE_RE.test(fromDate)) return { ok: false, message: 'กรุณาเลือกวันที่เริ่มดีดอัตโนมัติ' };
  const times = p.times || {};
  const bad = erucae.validateTimes(times);
  if (bad) return { ok: false, message: bad };
  const cur = store.load().erucae || {};
  const st = erucae.saveSetting({
    enabled: enabled,
    fromDate: DATE_RE.test(fromDate) ? fromDate : String(cur.fromDate || ''),
    officerId: officerId || String(cur.officerId || ''),
    times: erucae.normTimes(times)
  });
  const t = st.times;
  return {
    ok: true,
    message: (enabled
      ? 'เปิดการทำงานอัตโนมัติแล้ว ตรวจทุก ' + st.checkEveryMin + ' นาที ตั้งแต่ visit วันที่ ' + st.fromDate
      : 'บันทึกแล้ว · อัตโนมัติปิดอยู่') +
      ' · เวลา จ-ศ ' + t.wdFrom + '-' + t.wdTo + ', ส-อา ' + t.we1From + '-' + t.we1To + ' และ ' + t.we2From + '-' + t.we2To,
    status: st
  };
});

route('er.run', 'session', async (p, ctx) => {
  const officerId = String((ctx.session && ctx.session.user && ctx.session.user.officerId) || '').trim();
  if (!/^\d+$/.test(officerId)) {
    return { ok: false, message: 'ผู้ใช้ที่เข้าสู่ระบบไม่มี officer_id จึงบันทึก officer_activity_log ไม่ได้' };
  }
  const from = String(p.from || '').trim();
  const to = String(p.to || '').trim();
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return { ok: false, message: 'กรุณาเลือกช่วงวันที่ให้ครบ' };
  if (from > to) return { ok: false, message: 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด' };
  const summary = await erucae.runOnce({ from: from, to: to, officerId: officerId, trigger: 'manual' });
  return { ok: !summary.error, message: summary.error || '', summary: summary };
});

/** ทะเบียน visit สิทธิ UCS/WEL ในช่วงเวลา ER คุณภาพ พร้อมสถานะ UC/AE และ ADP ER-EXT */
route('er.list', 'session', async (p) => {
  const db = await dbm.getShared();
  const from = String(p.from || '').trim();
  const to = String(p.to || '').trim();
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return { ok: false, message: 'กรุณาเลือกช่วงวันที่ให้ครบ' };
  if (from > to) return { ok: false, message: 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด' };
  const limit = 3000;
  const t = erucae.conf().times;
  // Y = ครบ (มี UC/AE และ ADP แล้ว), N = จะทำ, W = รอลงโรคหลัก (UC/AE ยังว่าง), X = ตั้ง UC/AE เป็นค่าอื่นไว้ ไม่ทำ
  const ST = 'CASE WHEN ' + erucae.OTHER_UCAE + " THEN 'X'" +
    ' WHEN NOT ' + erucae.NEED_UCAE + ' AND ' + erucae.HAS_ADP + ' AND NOT ' + erucae.HAS_WALKIN + " THEN 'Y'" +
    ' WHEN ' + erucae.NEED_UCAE + ' AND NOT ' + erucae.HAS_PDX + " THEN 'W'" +
    " ELSE 'N' END";
  const status = ['Y', 'N', 'W', 'X'].indexOf(p.status) >= 0 ? p.status : '';

  const base =
    ' FROM ovst o' +
    ' LEFT OUTER JOIN patient pp ON pp.hn = o.hn' +
    ' LEFT OUTER JOIN kskdepartment k ON k.depcode = o.main_dep' +
    ' WHERE o.vstdate BETWEEN ? AND ? AND ' + erucae.base(t);
  const where = status ? ' AND (' + ST + ") = '" + status + "'" : '';
  const flag = sql => 'CASE WHEN ' + sql + ' THEN 1 ELSE 0 END';

  const rows = await db.query(
    "SELECT o.hn, o.vn, o.vstdate, to_char(o.vsttime, 'HH24:MI') AS vsttime, EXTRACT(ISODOW FROM o.vstdate) AS dow," +
    " concat(pp.pname, pp.fname, ' ', pp.lname) AS ptname, o.main_dep AS depcode, k.department," +
    ' rt.pttype, rt.pttype_name, rt.hipdata_code, rt.ucae,' +
    ' ' + erucae.PDX + ' AS pdx, ' + flag(erucae.HAS_ADP) + ' AS has_adp, ' + flag(erucae.HAS_WALKIN) + ' AS has_walkin, ' + ST + ' AS st' +
    base.replace(' WHERE ',
      ' LEFT JOIN LATERAL (SELECT vr.pttype, pr.name AS pttype_name, pr.hipdata_code,' +
      "   TRIM(vr.nhso_ucae_type_code) AS ucae FROM visit_pttype vr JOIN pttype pr ON pr.pttype = vr.pttype" +
      '   WHERE vr.vn = o.vn AND pr.hipdata_code IN ' + erucae.RIGHT_CODES + ' ORDER BY vr.pttype_number LIMIT 1) rt ON TRUE' +
      ' WHERE ') +
    where + ' ORDER BY o.vstdate, o.vsttime, o.hn LIMIT ' + limit, [from, to]);

  const sumRows = await db.query('SELECT ' + ST + ' AS st, COUNT(*) AS n' + base + ' GROUP BY 1', [from, to]);
  const cnt = { Y: 0, N: 0, W: 0, X: 0 };
  sumRows.forEach(r => { cnt[String(r.st)] = Number(r.n) || 0; });

  const str = v => (v == null ? '' : String(v));
  return {
    ok: true,
    truncated: rows.length >= limit,
    times: t,
    summary: { total: cnt.Y + cnt.N + cnt.W + cnt.X, done: cnt.Y, todo: cnt.N, wait: cnt.W, other: cnt.X },
    rows: rows.map(r => {
      const pdx = str(r.pdx);
      return {
        hn: str(r.hn), vn: str(r.vn), vstdate: ymd(r.vstdate), vsttime: str(r.vsttime), dow: Number(r.dow) || 0,
        ptname: str(r.ptname), depcode: str(r.depcode), department: str(r.department),
        pttype: str(r.pttype), pttype_name: str(r.pttype_name), hipdata: str(r.hipdata_code),
        ucae: str(r.ucae), pdx: pdx,
        want: pdx ? (/^[ST]/i.test(pdx) ? 'A' : 'E') : '',
        hasAdp: Number(r.has_adp) === 1,
        hasWalkin: Number(r.has_walkin) === 1,
        st: str(r.st)
      };
    })
  };
});

module.exports = { ROUTES };
