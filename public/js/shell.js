/* ส่วนที่ทุกหน้าหลังเข้าสู่ระบบใช้ร่วมกัน: แถบหัว, ออกจากระบบ, ข้อความแจ้งเตือน,
   และรายการอ้างอิง (fee_schedule / ห้องตรวจ) ที่หลายหน้าต้องใช้ */
(function (global) {
  'use strict';

  var $ = UI.$;

  function say(kind, text) {
    var box = $('#msg');
    UI.alertBox(box, kind, text);
    if (kind === 'ok') setTimeout(function () { UI.alertBox(box, '', ''); }, 3500);
  }

  function label(id, name) {
    return name ? id + ' · ' + name : String(id);
  }

  /** เติมตัวเลือกลง select โดยคงค่าที่เลือกไว้เดิม */
  function fillSelect(sel, rows, placeholder, labelFn) {
    var el = $(sel);
    if (!el) return;
    var keep = el.value;
    var html = placeholder ? '<option value="">' + UI.esc(placeholder) + '</option>' : '';
    rows.forEach(function (r) {
      html += '<option value="' + UI.esc(r.id) + '">' + UI.esc(labelFn ? labelFn(r) : label(r.id, r.name)) + '</option>';
    });
    el.innerHTML = html;
    if (keep) el.value = keep;
  }

  function initHeader() {
    var u = API.user() || {};
    var name = $('#whoName');
    var avatar = $('#avatar');
    if (name) name.textContent = u.name || u.loginName || 'ผู้ใช้งาน';
    if (avatar) avatar.textContent = (u.name || u.loginName || '?').trim().charAt(0);

    var line = $('#hospLine');
    if (line) {
      API.call('boot', {}).then(function (b) {
        line.textContent = b.hospitalName
          ? b.hospitalName + ' (' + b.hospitalCode + ')'
          : (b.hospitalCode ? 'รหัสสถานพยาบาล ' + b.hospitalCode : ' ');
      }).catch(function () {});
    }

    var out = $('#btnLogout');
    if (out) {
      out.addEventListener('click', function () {
        API.call('auth.logout', {}).catch(function () {}).then(function () {
          API.setSid('');
          API.setUser(null);
          location.href = '/';
        });
      });
    }
  }

  // รายการอ้างอิงที่ใช้ร่วมกันหลายหน้า โหลดครั้งเดียวต่อการเปิดหน้า
  var refs = { fee: [], room: [], loaded: false };

  async function loadRefs() {
    if (refs.loaded) return refs;
    var out = await Promise.all([
      API.guarded('fs.list', {}).catch(function () { return { rows: [] }; }),
      API.guarded('room.list', {}).catch(function () { return { rows: [] }; })
    ]);
    refs.fee = out[0].rows || [];
    refs.feeSource = out[0].source || '';
    refs.feeMessage = out[0].message || '';
    refs.room = out[1].rows || [];
    refs.roomSource = out[1].source || '';
    refs.loaded = true;
    return refs;
  }

  function resetRefs() { refs.loaded = false; }

  function feeName(id) {
    var hit = refs.fee.find(function (f) { return String(f.id) === String(id); });
    return hit ? hit.name : '';
  }

  function roomName(code) {
    var hit = refs.room.find(function (r) { return String(r.id) === String(code); });
    return hit ? hit.name : '';
  }

  global.SHELL = {
    say: say,
    label: label,
    fillSelect: fillSelect,
    initHeader: initHeader,
    loadRefs: loadRefs,
    resetRefs: resetRefs,
    refs: refs,
    feeName: feeName,
    roomName: roomName
  };
})(window);
