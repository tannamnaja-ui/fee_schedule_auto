'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');

const C = require('./src/crypto');
const store = require('./src/store');
const auth = require('./src/auth');
const engine = require('./src/engine');
const adp = require('./src/adp');
const cancer = require('./src/cancer');
const dentpreg = require('./src/dentpreg');
const palliative = require('./src/palliative');
const erucae = require('./src/erucae');
const { ROUTES } = require('./src/handlers');

const PORT = Number(process.env.PORT) || 3501;
const PUBLIC_DIR = path.join(__dirname, 'public');

const cfg = store.load();

// ---------------------------------------------------------------- เส้น API ถูกเข้ารหัส
// ชื่อเส้นจริง เช่น auth.login จะไม่ปรากฏใน URL แต่ถูกแทนด้วยรหัสที่คำนวณจาก salt ประจำเครื่อง
const RID = {};      // ชื่อจริง -> รหัส
const RID_REV = {};  // รหัส -> ชื่อจริง
for (const name of Object.keys(ROUTES)) {
  const id = C.routeId(name, cfg.install.routeSalt);
  RID[name] = id;
  RID_REV[id] = name;
}

// ---------------------------------------------------------------- ช่องสัญญาณเข้ารหัส payload
// แต่ละครั้งที่เปิดหน้าเว็บ เซิร์ฟเวอร์จะออกคีย์ใหม่ให้ อายุ 12 ชั่วโมง
const channels = new Map();
const CHANNEL_TTL_MS = 12 * 60 * 60 * 1000;

function newChannel() {
  const id = crypto.randomBytes(12).toString('hex');
  const key = crypto.randomBytes(32);
  channels.set(id, { key: key, expires: Date.now() + CHANNEL_TTL_MS });
  return { id: id, keyHex: key.toString('hex') };
}

function getChannel(id) {
  const ch = channels.get(id);
  if (!ch) return null;
  if (ch.expires < Date.now()) { channels.delete(id); return null; }
  return ch;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of channels) if (v.expires < now) channels.delete(k);
}, 15 * 60 * 1000).unref();

// ---------------------------------------------------------------- กันการเดา token
const failures = new Map();
const MAX_FAIL = 20;
const FAIL_WINDOW_MS = 5 * 60 * 1000;

function noteFailure(ip) {
  const now = Date.now();
  const rec = failures.get(ip);
  if (!rec || now - rec.since > FAIL_WINDOW_MS) {
    failures.set(ip, { count: 1, since: now });
    return 1;
  }
  rec.count++;
  return rec.count;
}

function isBlocked(ip) {
  const rec = failures.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.since > FAIL_WINDOW_MS) { failures.delete(ip); return false; }
  return rec.count >= MAX_FAIL;
}

// ---------------------------------------------------------------- express
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// ส่งหน้าเว็บพร้อมฝังตารางเส้น API และคีย์ช่องสัญญาณ หน้าจอจึงทำงานได้ตามปกติ
function sendPage(res, file) {
  let html;
  try {
    html = fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8');
  } catch (e) {
    res.status(404).send('ไม่พบหน้าที่ต้องการ');
    return;
  }
  const ch = newChannel();
  const boot = {
    ch: ch.id,
    k: ch.keyHex,
    rt: RID,
    base: '/a/'
  };
  const tag = '<script>window.__FS=' + JSON.stringify(boot).replace(/</g, '\\u003c') + ';</script>';
  res.set('Cache-Control', 'no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  res.type('html').send(html.replace('<!--BOOTSTRAP-->', tag));
}

app.get('/', (req, res) => sendPage(res, 'login.html'));
app.get('/login', (req, res) => sendPage(res, 'login.html'));
app.get('/connection', (req, res) => sendPage(res, 'connection.html'));
app.get('/app', (req, res) => sendPage(res, 'app.html'));
app.get('/app/fee-schedule', (req, res) => sendPage(res, 'fee-schedule.html'));
app.get('/app/ksk_fee_schedule', (req, res) => sendPage(res, 'ksk-fee-schedule.html'));
app.get('/app/auto-charge', (req, res) => sendPage(res, 'auto-charge.html'));
app.get('/app/adp-log', (req, res) => sendPage(res, 'adp-log.html'));
app.get('/app/cancer-adp', (req, res) => sendPage(res, 'cancer-adp.html'));
app.get('/app/dent-preg', (req, res) => sendPage(res, 'dent-preg.html'));
app.get('/app/palliative', (req, res) => sendPage(res, 'palliative.html'));
app.get('/app/er-ucae', (req, res) => sendPage(res, 'er-ucae.html'));

app.use('/css', express.static(path.join(PUBLIC_DIR, 'css'), { maxAge: 0 }));
app.use('/js', express.static(path.join(PUBLIC_DIR, 'js'), { maxAge: 0 }));
app.use('/img', express.static(path.join(PUBLIC_DIR, 'img'), { maxAge: '1d' }));

// ---------------------------------------------------------------- ประตูเดียวของ API
// ทุกคำขอต้องผ่านช่องสัญญาณที่เข้ารหัส และต้องแนบ token ของสถานพยาบาล
// ผู้ที่คัดลอก URL ไปยิงจากภายนอกโดยไม่ใส่ token จะไม่ได้รับข้อมูลใด ๆ
function gatewayInfo(req, res) {
  res.status(405).json({
    ok: false,
    error: 'method_not_allowed',
    message: 'ต้องเรียกด้วย POST พร้อมส่ง token ในส่วนหัว x-fs-token'
  });
}

app.get('/a/:rid', gatewayInfo);

app.post('/a/:rid', async (req, res) => {
  const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
  if (isBlocked(ip)) {
    return res.status(429).json({ ok: false, error: 'too_many_requests', message: 'พยายามเข้าถึงถี่เกินไป กรุณารอสักครู่' });
  }

  const name = RID_REV[String(req.params.rid || '')];
  if (!name) {
    noteFailure(ip);
    return res.status(404).json({ ok: false, error: 'not_found' });
  }
  const def = ROUTES[name];

  const ch = getChannel(String(req.headers['x-fs-ch'] || ''));
  if (!ch) {
    return res.status(409).json({ ok: false, error: 'channel_expired', message: 'ช่องสัญญาณหมดอายุ กรุณาโหลดหน้าจอใหม่' });
  }

  const conf = store.load();
  const cookies = parseCookies(req);
  const suppliedToken = String(req.headers['x-fs-token'] || cookies.fs_tk || '');

  if (def.level !== 'public') {
    if (!conf.token) {
      return res.status(401).json({
        ok: false, error: 'token_not_configured',
        message: 'ยังไม่ได้สร้าง token ของสถานพยาบาล กรุณาตั้งค่าที่หน้าตั้งค่าการเชื่อมต่อ'
      });
    }
    if (!C.safeEqual(suppliedToken, conf.token)) {
      noteFailure(ip);
      return res.status(401).json({
        ok: false, error: 'invalid_token',
        message: 'ต้องระบุ token ที่ถูกต้องในส่วนหัว x-fs-token จึงจะเข้าถึงข้อมูลได้'
      });
    }
  }

  let payload;
  try {
    payload = req.body && req.body.p ? C.openCh(ch.key, req.body.p) : {};
  } catch (e) {
    noteFailure(ip);
    return res.status(400).json({ ok: false, error: 'bad_payload', message: 'ข้อมูลที่ส่งมาถอดรหัสไม่ได้' });
  }

  const sid = String(req.headers['x-fs-auth'] || '');
  const session = auth.getSession(sid);
  if (def.level === 'session' && !session) {
    return res.status(401).json({ ok: false, error: 'unauthorized', message: 'กรุณาเข้าสู่ระบบใหม่' });
  }

  const ctx = {
    req: req,
    sid: sid,
    session: session,
    setTokenCookie: (tk) => {
      res.cookie
        ? res.cookie('fs_tk', tk, { httpOnly: true, sameSite: 'strict', path: '/', maxAge: 365 * 24 * 3600 * 1000 })
        : res.setHeader('Set-Cookie', 'fs_tk=' + encodeURIComponent(tk) + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000');
    }
  };

  try {
    const result = await def.fn(payload, ctx);
    res.set('Cache-Control', 'no-store');
    res.json({ p: C.sealCh(ch.key, result === undefined ? { ok: true } : result) });
  } catch (e) {
    console.error('[api] ' + name + ' ล้มเหลว:', e.message);
    res.status(200).json({ p: C.sealCh(ch.key, { ok: false, message: e.message || 'เกิดข้อผิดพลาดที่เซิร์ฟเวอร์' }) });
  }
});

// ให้ตัวเปิดโปรแกรม (start.vbs) ตรวจได้ว่าพอร์ตนี้เป็นโปรแกรมนี้จริง ไม่ใช่โปรแกรมอื่นที่ใช้พอร์ตเดียวกัน
app.get('/__asf', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.type('text').send('fee_schedule_auto');
});

app.use((req, res) => res.redirect('/'));

const server = app.listen(PORT, () => {
  console.log('');
  console.log('  ระบบเพิ่มค่าบริการ fee_schedule อัตโนมัติ');
  console.log('  เปิดใช้งานที่  http://localhost:' + PORT);
  console.log('  ฐานข้อมูล     ' + (cfg.db.host ? cfg.db.driver + '://' + cfg.db.host + ':' + cfg.db.port + '/' + cfg.db.database : 'ยังไม่ได้ตั้งค่า'));
  console.log('  token         ' + (cfg.token ? cfg.token.slice(0, 5) + '**********' : 'ยังไม่ได้สร้าง'));
  console.log('');
  if (cfg.engine && cfg.engine.enabled) {
    engine.start();
    console.log('  ตัวดีดค่าบริการอัตโนมัติ: ทำงานทุก ' + cfg.engine.intervalSec + ' วินาที');
  }
  adp.start();
  const ast = adp.status();
  console.log('  ตัวดีดค่าใช้จ่าย ADP  ' + (ast.enabled
    ? 'ตรวจทุก ' + ast.checkEveryMin + ' นาที · ไม่จำกัดช่วงวัน'
    : 'ปิดอยู่'));
  cancer.start();
  const cst = cancer.status();
  console.log('  ADP CANCER ตามรหัสโรค  ' + (cst.enabled
    ? 'ตรวจทุก ' + cst.checkEveryMin + ' นาที · ตั้งแต่ visit วันที่ ' + cst.fromDate
    : 'ปิดอยู่'));
  dentpreg.start();
  const dst = dentpreg.status();
  console.log('  ADP ทันตกรรมหญิงตั้งครรภ์  ' + (dst.enabled
    ? 'ตรวจทุก ' + dst.checkEveryMin + ' นาที · ตั้งแต่ visit วันที่ ' + dst.fromDate
    : 'ปิดอยู่'));
  palliative.start();
  const pst = palliative.status();
  console.log('  ADP Palliative  ' + (pst.enabled
    ? 'ตรวจทุก ' + pst.checkEveryMin + ' นาที · ตั้งแต่ visit วันที่ ' + pst.fromDate
    : 'ปิดอยู่'));
  erucae.start();
  const est = erucae.status();
  console.log('  ER คุณภาพ UC/AE + ER-EXT  ' + (est.enabled
    ? 'ตรวจทุก ' + est.checkEveryMin + ' นาที · ตั้งแต่ visit วันที่ ' + est.fromDate
    : 'ปิดอยู่'));
});

server.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE') {
    console.error('[server] พอร์ต ' + PORT + ' ถูกโปรแกรมอื่นใช้อยู่ เปิดเซิร์ฟเวอร์ไม่ได้');
  } else {
    console.error('[server] เปิดเซิร์ฟเวอร์ไม่สำเร็จ:', e && e.message);
  }
  process.exit(1);
});
