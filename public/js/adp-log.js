/* ประวัติการเพิ่มค่าใช้จ่าย ADP
   ดึงจาก adp_auto_log ทั้งก้อนตามจำนวนที่เลือก แล้วกรอง/ค้นหาในฝั่งหน้าจอ
   จะได้เปลี่ยนตัวกรองแล้วเห็นผลทันทีโดยไม่ต้องยิงกลับไปที่ฐานทุกครั้ง */
(function () {
  'use strict';
  if (!UI.requireLogin()) return;

  var $ = UI.$;
  var say = SHELL.say;
  var allRows = [];

  var CLS = { insert: 'on', skip: 'off', error: 'err' };
  var TXT = { insert: 'เพิ่มแล้ว', skip: 'ข้าม', error: 'ผิดพลาด' };

  SHELL.initHeader();

  async function load() {
    var body = $('#logRows');
    UI.busy($('#btnReload'), true, 'กำลังโหลด…');
    body.innerHTML = '<tr><td colspan="7"><div class="empty">กำลังโหลด…</div></td></tr>';
    try {
      var r = await API.guarded('adp.log', { limit: Number($('#limit').value) || 200 });
      allRows = r.rows || [];
      paint();
      UI.alertBox($('#msg'), '', '');
    } catch (e) {
      allRows = [];
      $('#logCount').textContent = '0';
      body.innerHTML = '<tr><td colspan="7"><div class="empty">' + UI.esc(e.message) + '</div></td></tr>';
      say('error', 'อ่านประวัติไม่สำเร็จ: ' + e.message);
    } finally {
      UI.busy($('#btnReload'), false);
    }
  }

  function visible() {
    var st = $('#fStatus').value;
    var kw = $('#kw').value.trim().toLowerCase();
    return allRows.filter(function (x) {
      if (st && x.status !== st) return false;
      if (!kw) return true;
      return (x.vn + ' ' + x.hn + ' ' + x.icode + ' ' + x.message + ' ' + x.log_time)
        .toLowerCase().indexOf(kw) >= 0;
    });
  }

  function paintSummary(rows) {
    var n = { insert: 0, skip: 0, error: 0 };
    rows.forEach(function (x) { if (n[x.status] !== undefined) n[x.status]++; });
    $('#sumTotal').textContent = 'ทั้งหมด ' + rows.length;
    $('#sumInsert').textContent = 'เพิ่มแล้ว ' + n.insert;
    $('#sumSkip').textContent = 'ข้าม ' + n.skip;
    $('#sumError').textContent = 'ผิดพลาด ' + n.error;
  }

  function paint() {
    var body = $('#logRows');
    var rows = visible();
    var filtered = rows.length !== allRows.length;

    $('#logCount').textContent = filtered ? rows.length + ' / ' + allRows.length : allRows.length;
    paintSummary(rows);

    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="7"><div class="empty">' +
        (allRows.length ? 'ไม่พบรายการที่ค้นหา' : 'ยังไม่มีประวัติ') + '</div></td></tr>';
      return;
    }

    body.innerHTML = rows.map(function (l) {
      return '<tr>' +
        '<td class="mono">' + UI.esc(l.log_time) + '</td>' +
        '<td class="mono">' + UI.esc(l.vn) + '</td>' +
        '<td class="mono">' + UI.esc(l.hn) + '</td>' +
        '<td class="mono">' + UI.esc(l.icode) + '</td>' +
        '<td>' + UI.esc(l.qty) + '</td>' +
        '<td class="st"><span class="badge ' + (CLS[l.status] || 'off') + '">' +
          UI.esc(TXT[l.status] || l.status) + '</span></td>' +
        '<td>' + UI.esc(l.message) + '</td>' +
        '</tr>';
    }).join('');
  }

  $('#btnCsv').addEventListener('click', function () {
    var rows = visible();
    if (!rows.length) { say('warn', 'ยังไม่มีข้อมูลให้บันทึก'); return; }
    var q = function (v) { return '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"'; };
    var lines = [['เวลา', 'VN', 'HN', 'icode', 'จำนวน', 'สถานะ', 'หมายเหตุ'].map(q).join(',')];
    rows.forEach(function (l) {
      lines.push([l.log_time, l.vn, l.hn, l.icode, l.qty, TXT[l.status] || l.status, l.message].map(q).join(','));
    });
    // ﻿ เพื่อให้ Excel อ่านภาษาไทยเป็น UTF-8 ได้ถูกต้อง
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'adp_auto_log.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });

  $('#btnClear').addEventListener('click', async function () {
    if (!confirm('ยืนยันล้างประวัติการดีดทั้งหมด\n\nลบเฉพาะประวัติในหน้านี้ ค่าใช้จ่ายที่ดีดไปแล้วไม่ถูกแตะต้อง')) return;
    UI.busy(this, true, 'กำลังล้าง…');
    try {
      await API.guarded('adp.clearLog', {});
      say('ok', 'ล้างประวัติเรียบร้อย');
      await load();
    } catch (e) {
      say('error', e.message);
    } finally {
      UI.busy(this, false);
    }
  });

  $('#btnReload').addEventListener('click', function () { load(); });
  $('#fStatus').addEventListener('change', paint);
  $('#limit').addEventListener('change', function () { load(); });
  $('#kw').addEventListener('input', paint);

  load();
})();
