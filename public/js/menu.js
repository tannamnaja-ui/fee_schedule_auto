(function () {
  'use strict';
  if (!UI.requireLogin()) return;

  var $ = UI.$;
  SHELL.initHeader();

  function today() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  // สถานะการ์ด ADP Palliative
  API.guarded('pal.get', {}).then(function (r) {
    var st = r.status || {};
    var el = $('#pcStat');
    if (!st.enabled) { el.className = 'badge off'; el.textContent = 'อัตโนมัติปิดอยู่ · กดเพิ่มเองได้'; return; }
    el.className = r.pendingAuto ? 'badge warn' : 'badge on';
    el.textContent = 'อัตโนมัติทุก ' + st.checkEveryMin + ' นาที' + (r.pendingAuto ? ' · รอเพิ่ม ' + r.pendingAuto + ' vn' : '');
  }).catch(function () { $('#pcStat').textContent = 'อ่านสถานะไม่ได้'; });

  // สถานะการ์ด ADP ทันตกรรมหญิงตั้งครรภ์
  API.guarded('dent.get', {}).then(function (r) {
    var st = r.status || {};
    var el = $('#dpStat');
    if (!st.enabled) { el.className = 'badge off'; el.textContent = 'อัตโนมัติปิดอยู่ · กดเพิ่มเองได้'; return; }
    el.className = r.pendingAuto ? 'badge warn' : 'badge on';
    el.textContent = 'อัตโนมัติทุก ' + st.checkEveryMin + ' นาที' + (r.pendingAuto ? ' · รอเพิ่ม ' + r.pendingAuto + ' vn' : '');
  }).catch(function () { $('#dpStat').textContent = 'อ่านสถานะไม่ได้'; });

  // สถานะการ์ด ER คุณภาพ (UC/AE + ER-EXT)
  API.guarded('er.get', {}).then(function (r) {
    var st = r.status || {};
    var el = $('#erStat');
    if (!st.enabled) { el.className = 'badge off'; el.textContent = 'อัตโนมัติปิดอยู่ · กดทำเองได้'; return; }
    el.className = r.pendingAuto ? 'badge warn' : 'badge on';
    el.textContent = 'อัตโนมัติทุก ' + st.checkEveryMin + ' นาที' + (r.pendingAuto ? ' · รอทำ ' + r.pendingAuto + ' vn' : '');
  }).catch(function () { $('#erStat').textContent = 'อ่านสถานะไม่ได้'; });

  // สถานะการ์ด ADP CANCER
  API.guarded('cancer.get', {}).then(function (r) {
    var st = r.status || {};
    var el = $('#caStat');
    if (!st.enabled) { el.className = 'badge off'; el.textContent = 'อัตโนมัติปิดอยู่ · กดเพิ่มเองได้'; return; }
    el.className = r.pendingAuto ? 'badge warn' : 'badge on';
    el.textContent = 'อัตโนมัติทุก ' + st.checkEveryMin + ' นาที' + (r.pendingAuto ? ' · รอเพิ่ม ' + r.pendingAuto + ' vn' : '');
  }).catch(function () { $('#caStat').textContent = 'อ่านสถานะไม่ได้'; });

  // แสดงสรุปสั้น ๆ บนการ์ดแต่ละใบ เพื่อให้เห็นสถานะโดยไม่ต้องกดเข้าไปดู
  (async function () {
    try {
      await API.guarded('meta.discover', {});
    } catch (e) {
      SHELL.say('error', 'อ่านโครงสร้างฐานข้อมูลไม่สำเร็จ: ' + e.message);
      $('#bindStat').textContent = 'เชื่อมต่อฐานข้อมูลไม่ได้';
      $('#regStat').textContent = 'เชื่อมต่อฐานข้อมูลไม่ได้';
      return;
    }

    // นับจาก depcode_fee_schedule ซึ่งเป็นที่ที่หน้า ksk_fee_schedule ผูกจริง
    // 1 ห้องตรวจผูกได้หลายชนิด fee_schedule จึงนับ depcode ไม่ซ้ำ ไม่ใช่จำนวนแถว
    API.guarded('ksk.list', {}).then(function (r) {
      var rows = r.rows || [];
      var el = $('#bindStat');
      var deps = {};
      rows.forEach(function (x) { if (x.depcode) deps[x.depcode] = 1; });
      var n = Object.keys(deps).length;
      if (!n) { el.className = 'badge off'; el.textContent = 'ยังไม่มีการผูก'; return; }
      el.className = 'badge tint';
      el.textContent = 'ผูกไว้ ' + n + ' ห้องตรวจ · ' + rows.length + ' รายการ';
    }).catch(function () { $('#bindStat').textContent = 'อ่านข้อมูลไม่ได้'; });

    var d = today();
    API.guarded('visit.feeSchedule', { from: d, to: d, limit: 1 }).then(function (r) {
      var el = $('#regStat');
      if (!r.ok) { el.textContent = 'อ่านข้อมูลไม่ได้'; return; }
      var s = r.summary || {};
      if (!s.total) { el.className = 'badge off'; el.textContent = 'วันนี้ยังไม่มีผู้ได้รับ fee_schedule'; return; }
      el.className = s.notCharged ? 'badge warn' : 'badge on';
      el.textContent = 'วันนี้ ' + s.total + ' ราย · รอดีด ' + (s.notCharged || 0);
    }).catch(function () { $('#regStat').textContent = 'อ่านข้อมูลไม่ได้'; });
  })();
})();
