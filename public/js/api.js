/* ตัวเรียก API ของหน้าเว็บ
   ชื่อเส้นจริงถูกแปลงเป็นรหัสตั้งแต่ฝั่งเซิร์ฟเวอร์ และเนื้อหาถูกเข้ารหัสทั้งขาไปและขากลับ
   หน้าจอเรียกใช้ผ่าน API.call('ชื่อเส้น', {...}) ได้ตามปกติ */
(function (global) {
  'use strict';

  var boot = global.__FS || {};
  var chKey = boot.k ? global.FSX.hexToBytes(boot.k) : null;

  function sid() { try { return sessionStorage.getItem('fs_sid') || ''; } catch (e) { return ''; } }
  function setSid(v) { try { v ? sessionStorage.setItem('fs_sid', v) : sessionStorage.removeItem('fs_sid'); } catch (e) {} }
  function user() { try { return JSON.parse(sessionStorage.getItem('fs_user') || 'null'); } catch (e) { return null; } }
  function setUser(u) { try { u ? sessionStorage.setItem('fs_user', JSON.stringify(u)) : sessionStorage.removeItem('fs_user'); } catch (e) {} }

  function ApiError(message, code) {
    var e = new Error(message);
    e.code = code || '';
    return e;
  }

  async function call(name, payload) {
    var rid = boot.rt && boot.rt[name];
    if (!rid) throw ApiError('ไม่รู้จักคำสั่ง ' + name);
    if (!chKey) throw ApiError('ช่องสัญญาณยังไม่พร้อม กรุณาโหลดหน้าจอใหม่');

    var body = { p: global.FSX.seal(chKey, payload || {}) };
    var res;
    try {
      res = await fetch(boot.base + rid, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-fs-ch': boot.ch, 'x-fs-auth': sid() },
        credentials: 'same-origin',
        body: JSON.stringify(body)
      });
    } catch (e) {
      throw ApiError('ติดต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบว่าโปรแกรมยังทำงานอยู่');
    }

    var json = null;
    try { json = await res.json(); } catch (e) { json = null; }

    if (!res.ok) {
      var msg = (json && json.message) || 'เกิดข้อผิดพลาด (' + res.status + ')';
      var code = (json && json.error) || '';
      if (code === 'channel_expired') { location.reload(); }
      throw ApiError(msg, code);
    }
    if (!json || !json.p) throw ApiError('ข้อมูลตอบกลับไม่ถูกต้อง');
    return global.FSX.open(chKey, json.p);
  }

  /** เรียกแล้วถ้า session หมดอายุจะพากลับหน้าเข้าสู่ระบบให้เอง */
  async function guarded(name, payload) {
    try {
      return await call(name, payload);
    } catch (e) {
      if (e.code === 'unauthorized') {
        setSid('');
        setUser(null);
        location.href = '/';
      }
      throw e;
    }
  }

  global.API = {
    call: call,
    guarded: guarded,
    sid: sid, setSid: setSid,
    user: user, setUser: setUser
  };

  // ------------------------------------------------------------ ตัวช่วยหน้าจอ
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function alertBox(el, kind, message) {
    if (!el) return;
    if (!message) { el.className = 'alert'; el.textContent = ''; return; }
    el.className = 'alert show ' + kind;
    el.textContent = message;
  }

  /** สลับปุ่มเป็นสถานะกำลังทำงาน */
  function busy(btn, on, textWhenBusy) {
    if (!btn) return;
    if (on) {
      btn.dataset.html = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span class="spin"></span>' + (textWhenBusy ? ' ' + esc(textWhenBusy) : '');
    } else {
      btn.disabled = false;
      if (btn.dataset.html !== undefined) btn.innerHTML = btn.dataset.html;
    }
  }

  function requireLogin() {
    if (!API.sid() || !API.user()) { location.href = '/'; return false; }
    return true;
  }

  global.UI = { $: $, $$: $$, esc: esc, alertBox: alertBox, busy: busy, requireLogin: requireLogin };
})(window);
