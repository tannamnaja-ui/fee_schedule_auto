'use strict';
const crypto = require('crypto');
const C = require('./crypto');
const dbm = require('./db');
const { pickCol } = require('./schema');

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 ชั่วโมง
const sessions = new Map();

function newSession(user) {
  const sid = crypto.randomBytes(24).toString('hex');
  sessions.set(sid, { user, expires: Date.now() + SESSION_TTL_MS });
  return sid;
}

function getSession(sid) {
  if (!sid) return null;
  const s = sessions.get(sid);
  if (!s) return null;
  if (s.expires < Date.now()) { sessions.delete(sid); return null; }
  s.expires = Date.now() + SESSION_TTL_MS;
  return s;
}

function dropSession(sid) { if (sid) sessions.delete(sid); }

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of sessions) if (v.expires < now) sessions.delete(k);
}, 10 * 60 * 1000).unref();

/**
 * ตรวจรหัสผ่านกับค่าที่เก็บใน officer
 * officer_login_password_md5 เก็บเป็น MD5 ซึ่งเป็นการเข้ารหัสทางเดียว ถอดกลับเป็นข้อความเดิมไม่ได้
 * จึงเทียบด้วยการเข้ารหัสรหัสผ่านที่ผู้ใช้กรอกให้อยู่ในรูปเดียวกันแล้วเปรียบเทียบ
 * รองรับทั้งแบบ md5 ชั้นเดียว, md5 สองชั้น และค่าที่เก็บเป็นข้อความธรรมดา
 */
function verifyPassword(plain, stored) {
  if (stored === null || stored === undefined) return false;
  const s = String(stored).trim();
  if (!s) return false;
  const p = String(plain);
  const one = C.md5(p);
  const two = C.md5(one);
  const cands = [one, one.toUpperCase(), two, two.toUpperCase(), p];
  return cands.some(c => C.safeEqual(c, s));
}

/** เข้าสู่ระบบด้วยข้อมูลจากตาราง officer ของฐานข้อมูลที่เชื่อมต่ออยู่ */
async function login(username, password) {
  const user = String(username || '').trim();
  if (!user || !password) {
    return { ok: false, message: 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน' };
  }
  const db = await dbm.getShared();

  if (!(await db.hasTable('officer'))) {
    return { ok: false, message: 'ไม่พบตาราง officer ในฐานข้อมูลที่เชื่อมต่อ' };
  }
  const cols = await db.columns('officer');
  const loginCol = pickCol(cols, ['officer_login_name', 'login_name', 'username', 'user_name']);
  const pwdCol = pickCol(cols, ['officer_login_password_md5', 'officer_login_password', 'password_md5', 'password']);
  const idCol = pickCol(cols, ['officer_id', 'id']);
  const nameCol = pickCol(cols, ['officer_name', 'name', 'fullname']);
  const posCol = pickCol(cols, ['position_id', 'position', 'officer_position']);

  if (!loginCol || !pwdCol) {
    return { ok: false, message: 'ตาราง officer ไม่มีคอลัมน์ชื่อผู้ใช้หรือรหัสผ่านที่รองรับ' };
  }

  const sel = [idCol, nameCol, posCol, loginCol, pwdCol].filter(Boolean).map(c => db.q(c)).join(', ');
  const rows = await db.query(
    `SELECT ${sel} FROM ${db.q('officer')} WHERE ${db.q(loginCol)} = ?`, [user]);

  if (!rows.length) {
    return { ok: false, message: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' };
  }
  const row = rows.find(r => verifyPassword(password, r[pwdCol]));
  if (!row) {
    return { ok: false, message: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' };
  }

  const profile = {
    officerId: idCol ? String(row[idCol] ?? '') : '',
    loginName: String(row[loginCol] ?? user),
    name: nameCol ? String(row[nameCol] ?? '') : '',
    position: posCol ? String(row[posCol] ?? '') : ''
  };
  return { ok: true, sid: newSession(profile), user: profile };
}

module.exports = { login, getSession, dropSession, verifyPassword };
