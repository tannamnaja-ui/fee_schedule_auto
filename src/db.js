'use strict';
const store = require('./store');

let mysql = null, pg = null;
try { mysql = require('mysql2/promise'); } catch (e) { /* optional */ }
try { pg = require('pg'); } catch (e) { /* optional */ }

/** แปลง ? เป็น $1,$2 สำหรับ PostgreSQL */
const CACHE_TTL_MS = 60 * 1000;

function toPgSql(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => '$' + (++i));
}

/** ครอบชื่อ table/column ตามชนิดฐานข้อมูล */
function quoteId(driver, id) {
  const clean = String(id).replace(/[^0-9A-Za-z_$]/g, '');
  return driver === 'pg' ? '"' + clean + '"' : '`' + clean + '`';
}

class Db {
  constructor(cfg) {
    this.driver = cfg.driver === 'pg' || cfg.driver === 'postgres' || cfg.driver === 'postgresql' ? 'pg' : 'mysql';
    this.cfg = cfg;
    this.pool = null;
    // ฐาน HOSxP มีตารางหลายพันตาราง การอ่าน information_schema ทุกครั้งช้ามาก จึงเก็บผลไว้ชั่วคราว
    this._tables = null;
    this._tablesAt = 0;
    this._cols = new Map();
  }

  clearCache() {
    this._tables = null;
    this._tablesAt = 0;
    this._cols.clear();
  }

  q(id) { return quoteId(this.driver, id); }

  async connect() {
    if (this.pool) return this.pool;
    const c = this.cfg;
    if (this.driver === 'mysql') {
      if (!mysql) throw new Error('ไม่พบไลบรารี mysql2');
      this.pool = mysql.createPool({
        host: c.host, port: Number(c.port) || 3306, database: c.database,
        user: c.user, password: c.password,
        waitForConnections: true, connectionLimit: 5, connectTimeout: 10000,
        dateStrings: true, multipleStatements: false
      });
      // ฐาน HOSxP ส่วนใหญ่เป็น tis620 ถ้าปล่อยให้ connection เป็น tis620 ตามเซิร์ฟเวอร์
      // ข้อความไทยที่ "เขียนลง" จะเพี้ยน (mysql2 ส่งไบต์ UTF-8 แต่เซิร์ฟเวอร์ตีความเป็น tis620)
      // การตั้ง SET NAMES utf8mb4 ทำให้เซิร์ฟเวอร์แปลงให้ทั้งขาเขียนและขาอ่าน
      // ใช้ได้กับทุก charset ของคอลัมน์ ไม่ว่าจะเป็น tis620, utf8 หรือ utf8mb4
      // (ตัวเลือก charset ของ mysql2 ไม่มีผลกับ MariaDB บางรุ่น จึงต้องสั่งเป็นคำสั่งแทน)
      this.pool.on('connection', (conn) => {
        conn.query('SET NAMES utf8mb4', (err) => {
          if (err) conn.query('SET NAMES utf8', () => {});
        });
      });
    } else {
      if (!pg) throw new Error('ไม่พบไลบรารี pg');
      this.pool = new pg.Pool({
        host: c.host, port: Number(c.port) || 5432, database: c.database,
        user: c.user, password: c.password,
        max: 5, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000
      });
      this.pool.on('error', () => { /* กัน process ล้มจาก idle client error */ });
    }
    return this.pool;
  }

  async query(sql, params) {
    await this.connect();
    if (this.driver === 'mysql') {
      const [rows] = await this.pool.query(sql, params || []);
      return rows;
    }
    const res = await this.pool.query(toPgSql(sql), params || []);
    return res.rows;
  }

  async exec(sql, params) {
    await this.connect();
    if (this.driver === 'mysql') {
      const [res] = await this.pool.query(sql, params || []);
      return { affected: res.affectedRows || 0, insertId: res.insertId || 0 };
    }
    const res = await this.pool.query(toPgSql(sql), params || []);
    return { affected: res.rowCount || 0, insertId: 0 };
  }

  /**
   * ทำงานหลายคำสั่งใน transaction เดียว ถ้ามีขั้นตอนใดพลาดจะ rollback ทั้งหมด
   * จำเป็นสำหรับการดีดค่าใช้จ่าย เพราะ insert opitemrece กับ update auto_opi_guid_1 ต้องสำเร็จคู่กันเสมอ
   */
  async tx(fn) {
    await this.connect();
    if (this.driver === 'pg') {
      const client = await this.pool.connect();
      const api = {
        query: async (sql, params) => (await client.query(toPgSql(sql), params || [])).rows,
        exec: async (sql, params) => {
          const r = await client.query(toPgSql(sql), params || []);
          return { affected: r.rowCount || 0 };
        }
      };
      try {
        await client.query('BEGIN');
        const out = await fn(api);
        await client.query('COMMIT');
        return out;
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch (e2) { /* ignore */ }
        throw e;
      } finally {
        client.release();
      }
    }
    const conn = await this.pool.getConnection();
    const api = {
      query: async (sql, params) => (await conn.query(sql, params || []))[0],
      exec: async (sql, params) => {
        const [r] = await conn.query(sql, params || []);
        return { affected: r.affectedRows || 0 };
      }
    };
    try {
      await conn.beginTransaction();
      const out = await fn(api);
      await conn.commit();
      return out;
    } catch (e) {
      try { await conn.rollback(); } catch (e2) { /* ignore */ }
      throw e;
    } finally {
      conn.release();
    }
  }

  async version() {
    if (this.driver === 'mysql') {
      const r = await this.query('SELECT VERSION() AS v');
      return r[0] && r[0].v;
    }
    const r = await this.query('SELECT version() AS v');
    return r[0] && r[0].v;
  }

  /** รายชื่อตารางใน schema ปัจจุบัน */
  async tables() {
    if (this._tables && Date.now() - this._tablesAt < CACHE_TTL_MS) return this._tables;
    this._tables = await this._loadTables();
    this._tablesAt = Date.now();
    return this._tables;
  }

  async _loadTables() {
    if (this.driver === 'mysql') {
      const r = await this.query(
        'SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME');
      return r.map(x => x.t);
    }
    const r = await this.query(
      "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() ORDER BY table_name");
    return r.map(x => x.t);
  }

  /** รายชื่อคอลัมน์ของตาราง */
  async columns(table) {
    const key = String(table);
    const hit = this._cols.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
    const value = await this._loadColumns(key);
    this._cols.set(key, { value: value, at: Date.now() });
    return value;
  }

  async _loadColumns(table) {
    if (this.driver === 'mysql') {
      const r = await this.query(
        'SELECT COLUMN_NAME AS c, DATA_TYPE AS d FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION', [table]);
      return r.map(x => ({ name: x.c, type: x.d }));
    }
    const r = await this.query(
      'SELECT column_name AS c, data_type AS d FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? ORDER BY ordinal_position', [table]);
    return r.map(x => ({ name: x.c, type: x.d }));
  }

  async hasTable(table) {
    const list = await this.tables();
    const low = String(table).toLowerCase();
    return list.some(t => String(t).toLowerCase() === low);
  }

  /** เลือกตารางแรกที่มีอยู่จริงจากรายการที่เป็นไปได้ */
  async pickTable(candidates) {
    const list = (await this.tables()).map(t => ({ raw: t, low: String(t).toLowerCase() }));
    for (const cand of candidates) {
      const hit = list.find(t => t.low === String(cand).toLowerCase());
      if (hit) return hit.raw;
    }
    return null;
  }

  async close() {
    if (!this.pool) return;
    try { await this.pool.end(); } catch (e) { /* ignore */ }
    this.pool = null;
  }
}

/** สร้าง Db จากค่าที่ผู้ใช้กรอกในหน้าตั้งค่า (ใช้ตอนกดทดสอบการเชื่อมต่อ) */
function fromInput(input) {
  return new Db({
    driver: input.driver,
    host: input.host,
    port: input.port,
    database: input.database,
    user: input.user,
    password: input.password
  });
}

// การเชื่อมต่อหลักของระบบ ใช้ร่วมกันทุก request
let shared = null;
let sharedKey = '';

function connKey(c) {
  return [c.driver, c.host, c.port, c.database, c.user].join('|');
}

async function getShared() {
  const cfg = store.load();
  if (!cfg.db.host || !cfg.db.database) throw new Error('ยังไม่ได้ตั้งค่าการเชื่อมต่อฐานข้อมูล');
  const live = {
    driver: cfg.db.driver, host: cfg.db.host, port: cfg.db.port,
    database: cfg.db.database, user: cfg.db.user, password: store.decPassword(cfg.db.password)
  };
  const key = connKey(live);
  if (shared && sharedKey === key) return shared;
  if (shared) await shared.close();
  shared = new Db(live);
  sharedKey = key;
  await shared.connect();
  return shared;
}

function resetShared() {
  if (shared) { shared.close().catch(() => {}); }
  shared = null;
  sharedKey = '';
}

module.exports = { Db, fromInput, getShared, resetShared, quoteId };
