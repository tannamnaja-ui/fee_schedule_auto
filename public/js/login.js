(function () {
  'use strict';
  var $ = UI.$;
  var msg = $('#msg');
  var connState = $('#connState');

  // เข้ามาแล้วยังมี session อยู่ ให้พาไปหน้าหลักเลย
  if (API.sid() && API.user()) {
    API.call('auth.me', {}).then(function (r) {
      if (r && r.ok) location.href = '/app';
    }).catch(function () { API.setSid(''); API.setUser(null); });
  }

  API.call('boot', {}).then(function (r) {
    if (!r.configured) {
      UI.alertBox(msg, 'warn', 'ยังไม่ได้ตั้งค่าการเชื่อมต่อฐานข้อมูล กรุณากดปุ่ม "ตั้งค่าการเชื่อมต่อ" ก่อนเข้าใช้งาน');
      connState.textContent = 'สถานะ: ยังไม่ได้ตั้งค่าฐานข้อมูล';
      return;
    }
    if (!r.hasToken) {
      UI.alertBox(msg, 'warn', 'ยังไม่ได้สร้าง token ของสถานพยาบาล กรุณาไปที่หน้าตั้งค่าการเชื่อมต่อเพื่อสร้าง token');
      connState.textContent = 'สถานะ: ยังไม่ได้สร้าง token';
      return;
    }
    connState.textContent = 'สถานะ: เชื่อมต่อกับฐานข้อมูลที่ตั้งค่าไว้แล้ว' +
      (r.hospitalCode ? ' · รหัสสถานพยาบาล ' + r.hospitalCode : '');
  }).catch(function (e) {
    connState.textContent = 'สถานะ: ' + e.message;
  });

  $('#loginForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var btn = $('#btnLogin');
    UI.alertBox(msg, '', '');
    var username = $('#username').value.trim();
    var password = $('#password').value;
    if (!username || !password) {
      UI.alertBox(msg, 'warn', 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน');
      return;
    }
    UI.busy(btn, true, 'กำลังตรวจสอบ…');
    try {
      var r = await API.call('auth.login', { username: username, password: password });
      if (!r.ok) {
        UI.alertBox(msg, 'error', r.message || 'เข้าสู่ระบบไม่สำเร็จ');
        return;
      }
      API.setSid(r.sid);
      API.setUser(r.user);
      UI.alertBox(msg, 'ok', 'เข้าสู่ระบบสำเร็จ กำลังเข้าสู่หน้าหลัก…');
      location.href = '/app';
    } catch (e) {
      UI.alertBox(msg, 'error', e.message);
    } finally {
      UI.busy(btn, false);
    }
  });
})();
