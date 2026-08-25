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
    body.innerHTML = '<tr><td colspan="4"><div class="empty">กำลังโหลด…</div></td></tr>';
    try {
      var r = await API.guarded('ksk.list', {});
      allRows = r.rows || [];
      paint();
    } catch (e) {
      allRows = [];
      $('#rowCount').textContent = '0';
      body.innerHTML = '<tr><td colspan="4"><div class="empty">' + UI.esc(e.message) + '</div></td></tr>';
      say('error', 'อ่านข้อมูลไม่สำเร็จ: ' + e.message);
    }
  }

  function paint() {
    var body = $('#kskRows');
    var kw = $('#kw').value.trim().toLowerCase();
    var rows = !kw ? allRows : allRows.filter(function (x) {
      return (x.depcode + ' ' + x.department + ' ' +
        x.nhso_fee_schedule_type_name + ' ' + x.adp_code).toLowerCase().indexOf(kw) >= 0;
    });

    $('#rowCount').textContent = kw ? rows.length + ' / ' + allRows.length : allRows.length;

    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="4"><div class="empty">' +
        (allRows.length ? 'ไม่พบรายการที่ค้นหา' : 'ไม่มีรายการผูก fee_schedule กับห้องตรวจ') +
        '</div></td></tr>';
      return;
    }

    body.innerHTML = rows.map(function (x) {
      return '<tr>' +
        '<td class="mono">' + UI.esc(x.depcode) + '</td>' +
        '<td>' + UI.esc(x.department) + '</td>' +
        '<td>' + UI.esc(x.nhso_fee_schedule_type_name) + '</td>' +
        '<td class="mono">' + UI.esc(x.adp_code) + '</td>' +
        '</tr>';
    }).join('');
  }

  $('#kw').addEventListener('input', paint);
  $('#btnReload').addEventListener('click', function () { load(); });

  load();
})();
