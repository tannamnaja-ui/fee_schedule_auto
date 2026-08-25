(function () {
  'use strict';
  var $ = UI.$;
  var msg = $('#msg');
  var hasSavedPassword = false;

  function form() {
    return {
      driver: $('#driver').value,
      host: $('#host').value.trim(),
      port: Number($('#port').value) || 0,
      database: $('#database').value.trim(),
      user: $('#dbuser').value.trim(),
      password: $('#dbpass').value,
      hospitalCode: $('#hospitalCode').value.trim(),
      hospitalName: $('#hospitalName').value.trim(),
      token: $('#token').value.trim()
    };
  }

  function defaultPort() {
    var d = $('#driver').value;
    return d === 'pg' ? 5432 : 3306;
  }

  $('#driver').addEventListener('change', function () {
    var p = Number($('#port').value);
    if (!p || p === 3306 || p === 5432) $('#port').value = defaultPort();
  });

  // โหลดค่าที่บันทึกไว้ครั้งก่อนมาแสดง
  API.call('conn.get', {}).then(function (c) {
    $('#driver').value = c.driver === 'pg' ? 'pg' : 'mysql';
    $('#host').value = c.host || '';
    $('#port').value = c.port || defaultPort();
    $('#database').value = c.database || '';
    $('#dbuser').value = c.user || '';
    $('#hospitalCode').value = c.hospitalCode || '';
    $('#hospitalName').value = c.hospitalName || '';
    $('#token').value = c.token || '';
    hasSavedPassword = !!c.hasPassword;
    $('#pwdHint').textContent = hasSavedPassword
      ? 'มีรหัสผ่านที่บันทึกไว้แล้ว เว้นว่างไว้หากไม่ต้องการเปลี่ยน'
      : '';
  }).catch(function (e) {
    UI.alertBox(msg, 'error', e.message);
  });

  // สร้าง token: รหัสสถานพยาบาล + รหัสสุ่ม 10 หลัก
  $('#btnGen').addEventListener('click', async function () {
    var code = $('#hospitalCode').value.trim();
    if (!code) {
      UI.alertBox(msg, 'warn', 'กรุณากรอกรหัสสถานพยาบาลก่อนสร้าง token');
      $('#hospitalCode').focus();
      return;
    }
    var btn = this;
    UI.busy(btn, true);
    try {
      var r = await API.call('token.gen', { hospitalCode: code });
      if (!r.ok) { UI.alertBox(msg, 'warn', r.message); return; }
      $('#token').value = r.token;
      UI.alertBox(msg, 'ok', 'สร้าง token ใหม่แล้ว อย่าลืมกดบันทึกข้อมูลเชื่อมต่อ');
    } catch (e) {
      UI.alertBox(msg, 'error', e.message);
    } finally {
      UI.busy(btn, false);
    }
  });

  $('#btnCopy').addEventListener('click', function () {
    var v = $('#token').value;
    if (!v) { UI.alertBox(msg, 'warn', 'ยังไม่มี token ให้คัดลอก'); return; }
    var done = function () { UI.alertBox(msg, 'ok', 'คัดลอก token แล้ว'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(v).then(done, function () { fallback(v, done); });
    } else {
      fallback(v, done);
    }
  });

  function fallback(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { UI.alertBox(msg, 'warn', 'คัดลอกอัตโนมัติไม่สำเร็จ กรุณาคัดลอกเอง'); }
    document.body.removeChild(ta);
  }

  // ทดสอบการเชื่อมต่อ
  $('#btnTest').addEventListener('click', async function () {
    var btn = this;
    var f = form();
    if (!f.host || !f.database || !f.user) {
      UI.alertBox(msg, 'warn', 'กรุณากรอก IP Server, Database และ username ให้ครบ');
      return;
    }
    UI.alertBox(msg, 'info', 'กำลังทดสอบการเชื่อมต่อ…');
    UI.busy(btn, true, 'กำลังทดสอบ…');
    try {
      var r = await API.call('conn.test', f);
      var card = $('#resultCard');
      var body = $('#resultBody');
      card.style.display = 'block';
      if (r.ok) {
        UI.alertBox(msg, 'ok', 'เชื่อมต่อสำเร็จ');
        body.innerHTML =
          '<div class="stat-row">' +
          '<div class="stat"><b>' + UI.esc(r.elapsedMs) + ' ms</b><span>เวลาที่ใช้</span></div>' +
          '<div class="stat"><b>' + UI.esc(r.tableCount) + '</b><span>จำนวนตาราง</span></div>' +
          '</div>' +
          '<p class="hint" style="margin-bottom:12px">เวอร์ชันฐานข้อมูล: <span class="mono">' + UI.esc(r.version) + '</span></p>' +
          '<div class="tag-list">' +
          badge('officer (เข้าสู่ระบบ)', r.hasOfficer, 'officer') +
          badge('รายการ fee_schedule', !!r.feeTable, r.feeTable) +
          badge('ห้องตรวจ', !!r.roomTable, r.roomTable) +
          badge('รายการค่าบริการ', !!r.itemTable, r.itemTable) +
          badge('opitemrece (ลงค่าบริการ)', r.hasOpitemrece, 'opitemrece') +
          '</div>' +
          (r.hasOfficer ? '' : '<p class="hint" style="margin-top:12px;color:var(--rose-d)">ไม่พบตาราง officer จะเข้าสู่ระบบไม่ได้</p>') +
          (r.feeTable ? '' : '<p class="hint" style="margin-top:12px">ไม่พบตารางรายการ fee_schedule อัตโนมัติ หลังเข้าสู่ระบบให้กดปุ่ม "แหล่งข้อมูล" เพื่อระบุตารางเอง</p>');
      } else {
        UI.alertBox(msg, 'error', r.message);
        body.innerHTML = '<div class="alert show error">' + UI.esc(r.message) + '</div>';
      }
    } catch (e) {
      UI.alertBox(msg, 'error', e.message);
    } finally {
      UI.busy(btn, false);
    }
  });

  function badge(label, ok, table) {
    var text = UI.esc(label) + (ok && table ? ' · ' + UI.esc(table) : '');
    return '<span class="badge ' + (ok ? 'on' : 'err') + '">' + (ok ? '✓ ' : '✕ ') + text + '</span>';
  }

  // บันทึกแล้วเด้งกลับไปหน้าเข้าสู่ระบบ
  $('#connForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var btn = $('#btnSave');
    var f = form();
    if (!f.host || !f.database || !f.user) {
      UI.alertBox(msg, 'warn', 'กรุณากรอก IP Server, Database และ username ให้ครบ');
      return;
    }
    if (!f.password && !hasSavedPassword) {
      UI.alertBox(msg, 'warn', 'กรุณากรอก password ของฐานข้อมูล');
      return;
    }
    if (!f.token) {
      UI.alertBox(msg, 'warn', 'กรุณาสร้าง token ของสถานพยาบาลก่อนบันทึก');
      return;
    }
    UI.busy(btn, true, 'กำลังบันทึก…');
    try {
      var r = await API.call('conn.save', f);
      if (!r.ok) { UI.alertBox(msg, 'error', r.message); return; }
      UI.alertBox(msg, 'ok', 'บันทึกเรียบร้อย กำลังกลับไปหน้าเข้าสู่ระบบ…');
      setTimeout(function () { location.href = '/'; }, 700);
    } catch (e) {
      UI.alertBox(msg, 'error', e.message);
    } finally {
      UI.busy(btn, false);
    }
  });
})();
