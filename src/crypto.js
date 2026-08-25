'use strict';
const crypto = require('crypto');

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // ตัดตัวที่สับสน O,0,I,1 ออก

function md5(s) {
  return crypto.createHash('md5').update(String(s), 'utf8').digest('hex');
}

function sha256(s) {
  return crypto.createHash('sha256').update(String(s), 'utf8').digest();
}

function randomHex(bytes) {
  return crypto.randomBytes(bytes).toString('hex');
}

/** คีย์ AES-256 สำหรับห่อหุ้ม payload ของ API */
function deriveKey(secret, salt) {
  return crypto.createHash('sha256').update(String(secret) + '|' + String(salt)).digest();
}

function b64u(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64u(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(s + '==='.slice((s.length + 3) % 4), 'base64');
}

/** เข้ารหัส object -> string (AES-256-GCM) */
function seal(key, obj) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(obj), 'utf8')), cipher.final()]);
  const tag = cipher.getAuthTag();
  return b64u(Buffer.concat([iv, tag, ct]));
}

/** ถอดรหัส string -> object */
function open(key, str) {
  const raw = unb64u(str);
  if (raw.length < 29) throw new Error('payload สั้นเกินไป');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ct = raw.subarray(28);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  const pt = Buffer.concat([d.update(ct), d.final()]);
  return JSON.parse(pt.toString('utf8'));
}

/** ชื่อเส้น API จริงถูกแปลงเป็นรหัสที่เดาไม่ได้ ด้วย HMAC จาก salt ประจำเครื่อง */
function routeId(name, salt) {
  return crypto.createHmac('sha256', String(salt)).update(String(name)).digest('hex').slice(0, 24);
}

/** token = รหัสสถานพยาบาล + รหัสสุ่ม 10 หลัก */
function genToken(hospitalCode) {
  const code = String(hospitalCode || '').trim().replace(/[^0-9A-Za-z]/g, '');
  const bytes = crypto.randomBytes(10);
  let suffix = '';
  for (let i = 0; i < 10; i++) suffix += ALPHA[bytes[i] % ALPHA.length];
  return code + suffix;
}

/** เปรียบเทียบแบบคงเวลา กันการเดา token ทีละตัวอักษร */
function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

module.exports = { md5, sha256, randomHex, deriveKey, seal, open, routeId, genToken, safeEqual, b64u, unb64u };

// ---------------------------------------------------------------------------
// ช่องสัญญาณเข้ารหัสระหว่างหน้าเว็บกับเซิร์ฟเวอร์
// ใช้ HMAC-SHA256 ทำ keystream แล้วผนวก MAC (encrypt-then-MAC)
// เลือกวิธีนี้เพราะหน้าเว็บที่เปิดผ่าน http บนวง LAN ใช้ crypto.subtle ไม่ได้
// ---------------------------------------------------------------------------

function _hmac(key, buf) {
  return crypto.createHmac('sha256', key).update(buf).digest();
}

function _sub(key, label) {
  return crypto.createHash('sha256').update(Buffer.concat([key, Buffer.from(label, 'utf8')])).digest();
}

function _u32be(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0, 0);
  return b;
}

function _keystream(encKey, nonce, len) {
  const out = Buffer.alloc(len);
  let off = 0, ctr = 0;
  while (off < len) {
    const blk = _hmac(encKey, Buffer.concat([nonce, _u32be(ctr++)]));
    blk.copy(out, off, 0, Math.min(32, len - off));
    off += 32;
  }
  return out;
}

function sealCh(key, obj) {
  const encKey = _sub(key, 'enc');
  const macKey = _sub(key, 'mac');
  const nonce = crypto.randomBytes(12);
  const pt = Buffer.from(JSON.stringify(obj), 'utf8');
  const ks = _keystream(encKey, nonce, pt.length);
  const ct = Buffer.alloc(pt.length);
  for (let i = 0; i < pt.length; i++) ct[i] = pt[i] ^ ks[i];
  const tag = _hmac(macKey, Buffer.concat([nonce, ct])).subarray(0, 16);
  return b64u(Buffer.concat([nonce, tag, ct]));
}

function openCh(key, str) {
  const raw = unb64u(str);
  if (raw.length < 28) throw new Error('payload สั้นเกินไป');
  const encKey = _sub(key, 'enc');
  const macKey = _sub(key, 'mac');
  const nonce = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ct = raw.subarray(28);
  const expect = _hmac(macKey, Buffer.concat([nonce, ct])).subarray(0, 16);
  if (tag.length !== expect.length || !crypto.timingSafeEqual(tag, expect)) {
    throw new Error('ลายเซ็นข้อมูลไม่ถูกต้อง');
  }
  const ks = _keystream(encKey, nonce, ct.length);
  const pt = Buffer.alloc(ct.length);
  for (let i = 0; i < ct.length; i++) pt[i] = ct[i] ^ ks[i];
  return JSON.parse(pt.toString('utf8'));
}

module.exports.sealCh = sealCh;
module.exports.openCh = openCh;
