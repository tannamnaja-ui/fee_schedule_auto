'use strict';
const fs = require('fs');
const path = require('path');
const C = require('./crypto');

const FILE = path.join(__dirname, '..', 'config.json');

const DEFAULTS = {
  install: { apiSecret: '', routeSalt: '' },
  db: { driver: 'mysql', host: '127.0.0.1', port: 3306, database: '', user: '', password: '' },
  hospital: { code: '', name: '' },
  token: '',
  engine: { enabled: false, intervalSec: 60, dryRun: true, source: {} },
  // ตัวดีดค่าใช้จ่าย ADP ตาม fee_schedule ของ visit
  // เปิดไว้แล้วระบบตรวจให้ทุก 3 นาที (รอบตรวจคงที่ ไม่ให้ตั้งค่า)
  // ไม่จำกัดช่วงวัน ยึดตามเงื่อนไขของคิวรี่อย่างเดียว
  adp: {
    enabled: false,
    officerId: '', maxVnPerRun: 500, lastSummary: null
  },
  // เพิ่ม ADP CANCER ตามรหัสโรค (C00-C979, D45, D471-D473) ตรวจทุก 1 นาที
  // รอบอัตโนมัติดูเฉพาะ visit ตั้งแต่ fromDate เป็นต้นไป
  cancer: { enabled: false, officerId: '', fromDate: '', lastSummary: null },
  // เพิ่ม ADP ทันตกรรมหญิงตั้งครรภ์ 30008 + 30009 ให้ครบคู่ (เฉพาะ UCS/WEL คนไทย) ตรวจทุก 1 นาที
  dentpreg: { enabled: false, officerId: '', fromDate: '', lastSummary: null },
  // เติม ADP Cons01 / 55911 ที่ขาด เมื่อ vn มี Z515 + Z718 (Palliative) ตรวจทุก 1 นาที
  palliative: { enabled: false, officerId: '', fromDate: '', lastSummary: null },
  // ER คุณภาพ: ใส่ visit_pttype.nhso_ucae_type_code (A/E) + ADP ER-EXT เฉพาะ UCS/WEL ในช่วงเวลา ตรวจทุก 1 นาที
  erucae: {
    enabled: false, officerId: '', fromDate: '', lastSummary: null,
    times: { wdFrom: '16:30', wdTo: '20:30', we1From: '08:00', we1To: '12:30', we2From: '16:30', we2To: '20:30' }
  },
  // ผูกชื่อตาราง/คอลัมน์เอง เผื่อ HOSxP แต่ละเวอร์ชันตั้งชื่อไม่เหมือนกัน
  mapping: {
    fee:  { table: '', idCol: '', nameCol: '' },
    room: { table: '', idCol: '', nameCol: '' },
    item: { table: '', idCol: '', nameCol: '', priceCol: '' }
  }
};

let cache = null;

function deepMerge(base, override) {
  const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
  for (const k of Object.keys(override || {})) {
    const v = override[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && base[k] !== null && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function load() {
  if (cache) return cache;
  let raw = {};
  try {
    if (fs.existsSync(FILE)) raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    console.error('[store] อ่าน config.json ไม่สำเร็จ ใช้ค่าเริ่มต้นแทน:', e.message);
  }
  cache = deepMerge(DEFAULTS, raw);
  // สร้าง secret ประจำเครื่องครั้งแรก ใช้เข้ารหัสเส้น API และ payload
  let changed = false;
  if (!cache.install.apiSecret) { cache.install.apiSecret = C.randomHex(32); changed = true; }
  if (!cache.install.routeSalt) { cache.install.routeSalt = C.randomHex(16); changed = true; }
  if (changed) save(cache);
  return cache;
}

function save(next) {
  cache = deepMerge(load__raw(), next || {});
  fs.writeFileSync(FILE, JSON.stringify(cache, null, 2), 'utf8');
  return cache;
}

// ใช้ภายใน save() เพื่อเลี่ยง recursion กับ load()
function load__raw() {
  if (cache) return cache;
  let raw = {};
  try { if (fs.existsSync(FILE)) raw = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { raw = {}; }
  return deepMerge(DEFAULTS, raw);
}

/** เก็บรหัสผ่านฐานข้อมูลแบบเข้ารหัสไว้ในไฟล์ ไม่เก็บเป็น plain text */
function encPassword(plain) {
  if (plain === undefined || plain === null || plain === '') return '';
  const cfg = load();
  return 'enc:' + C.seal(C.deriveKey(cfg.install.apiSecret, 'dbpass'), { v: String(plain) });
}

function decPassword(stored) {
  if (!stored) return '';
  const s = String(stored);
  if (!s.startsWith('enc:')) return s;
  try {
    const cfg = load();
    return C.open(C.deriveKey(cfg.install.apiSecret, 'dbpass'), s.slice(4)).v;
  } catch (e) {
    return '';
  }
}

/** ข้อมูลการเชื่อมต่อสำหรับส่งกลับหน้าจอ (ไม่ส่งรหัสผ่านจริง) */
function publicConn() {
  const cfg = load();
  return {
    driver: cfg.db.driver,
    host: cfg.db.host,
    port: cfg.db.port,
    database: cfg.db.database,
    user: cfg.db.user,
    hasPassword: !!cfg.db.password,
    hospitalCode: cfg.hospital.code,
    hospitalName: cfg.hospital.name,
    token: cfg.token
  };
}

module.exports = { load, save, encPassword, decPassword, publicConn, FILE };
