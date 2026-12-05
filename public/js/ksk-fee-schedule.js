/* รายการตัวเลือก fee_schedule ที่ผูกกับห้องตรวจ · แสดงอย่างเดียว ไม่มีการแก้ไข */
(function () {
  'use strict';
  if (!UI.requireLogin()) return;

  var $ = UI.$;
  var say = SHELL.say;
  var allRows = [];

  SHELL.initHeader();

  async function load() {
    var body = $('#kskRows');
    body.innerHTML = '<tr><td colspan="5"><div class="empty">กำลังโหลด…</div></td></tr>';
    try {
      var r = await API.guarded('ksk.list', {});
      allRows = r.rows || [];
      paint();
    } catch (e) {
      allRows = [];
      $('#rowCount').textContent = '0';
      body.innerHTML = '<tr><td colspan="5"><div class="empty">' + UI.esc(e.message) + '</div></td></tr>';
      say('error', 'อ่านข้อมูลไม่สำเร็จ: ' + e.message);
    }
  }

  function visible() {
    var kw = $('#kw').value.trim().toLowerCase();
    return !kw ? allRows : allRows.filter(function (x) {
      return (x.depcode + ' ' + x.department + ' ' + x.nhso_fee_schedule_type_id + ' ' +
        x.nhso_fee_schedule_type_name + ' ' + x.adp_code).toLowerCase().indexOf(kw) >= 0;
    });
  }

  function paint() {
    var body = $('#kskRows');
    var kw = $('#kw').value.trim().toLowerCase();
    var rows = visible();

    $('#rowCount').textContent = kw ? rows.length + ' / ' + allRows.length : allRows.length;

    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="5"><div class="empty">' +
        (allRows.length ? 'ไม่พบรายการที่ค้นหา' : 'ไม่มีรายการผูก fee_schedule กับห้องตรวจ') +
        '</div></td></tr>';
      return;
    }

    body.innerHTML = rows.map(function (x) {
      return '<tr>' +
        '<td class="mono">' + UI.esc(x.depcode) + '</td>' +
        '<td>' + UI.esc(x.department) + '</td>' +
        '<td class="mono">' + UI.esc(x.nhso_fee_schedule_type_id) + '</td>' +
        '<td>' + UI.esc(x.nhso_fee_schedule_type_name) + '</td>' +
        '<td class="mono">' + UI.esc(x.adp_code) + '</td>' +
        '</tr>';
    }).join('');
  }

  // Export ตามที่เห็นในตาราง: ไม่ได้พิมพ์ค้นหาก็ได้ทั้งหมด ถ้ากรองอยู่ก็ได้เฉพาะที่กรอง
  $('#btnXlsx').addEventListener('click', function () {
    var rows = visible();
    if (!rows.length) { say('warn', 'ยังไม่มีข้อมูลให้ export'); return; }
    var data = [['รหัสห้องตรวจ', 'ห้องตรวจ', 'รหัส fee_schedule', 'ชนิด fee_schedule', 'adp_code']];
    rows.forEach(function (x) {
      data.push([x.depcode, x.department, x.nhso_fee_schedule_type_id,
                 x.nhso_fee_schedule_type_name, x.adp_code]);
    });
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    XLSX_LITE.download('ksk_fee_schedule_' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '.xlsx',
      'ksk_fee_schedule', data);
  });

  $('#kw').addEventListener('input', paint);
  $('#btnReload').addEventListener('click', function () { load(); });

  load();
})();
