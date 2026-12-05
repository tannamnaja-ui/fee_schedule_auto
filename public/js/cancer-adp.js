/* เพิ่ม ADP CANCER ตามรหัสโรค */
(function () {
  'use strict';
  if (!UI.requireLogin()) return;

  var $ = UI.$;
  var say = SHELL.say;
  var allRows = [];
  var SRC_TXT = { ADD_ca: 'ระบบนี้ (รหัสโรค)', ADD_fs: 'ตัวดีด fee_schedule' };

  SHELL.initHeader();

  function ymd(d) {
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function setRange(a, b) { $('#dFrom').value = ymd(a); $('#dTo').value = ymd(b); }
  setRange(new Date(), new Date());

  $('#btnToday').addEventListener('click', function () { setRange(new Date(), new Date()); load(); });
  $('#btnWeek').addEventListener('click', function () {
    var s = new Date(); s.setDate(s.getDate() - 6); setRange(s, new Date()); load();
  });
  $('#btnMonth').addEventListener('click', function () {
    var t = new Date(); setRange(new Date(t.getFullYear(), t.getMonth(), 1), t); load();
  });

  function stText(x) {
    if (!x.has) return 'ยังไม่มี ADP CANCER';
    return 'มีแล้ว' + (x.src ? ' · ' + (SRC_TXT[x.src] || 'คีย์มือ/HOSxP') : ' · คีย์มือ/HOSxP');
  }

  // ---------------------------------------------------------------- ทะเบียน
  async function load() {
    var from = $('#dFrom').value, to = $('#dTo').value;
    if (!from || !to) { say('warn', 'กรุณาเลือกช่วงวันที่ให้ครบ'); return; }
    if (from > to) { say('warn', 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด'); return; }
    var body = $('#rows');
    UI.busy($('#btnSearch'), true, 'กำลังค้นหา…');
    body.innerHTML = '<tr><td colspan="7"><div class="empty">กำลังโหลด…</div></td></tr>';
    try {
      var r = await API.guarded('cancer.list', { from: from, to: to, status: $('#fStatus').value });
      if (!r.ok) { allRows = []; paint(); say('warn', r.message || 'ค้นหาไม่สำเร็จ'); return; }
      allRows = r.rows || [];
      var s = r.summary || {};
      $('#sumTotal').textContent = 'ทั้งหมด ' + (s.total || 0);
      $('#sumHas').textContent = 'มี ADP CANCER แล้ว ' + (s.has || 0);
      $('#sumMissing').textContent = 'ยังไม่มี ' + (s.missing || 0);
      paint();
      if (r.truncated) say('warn', 'ผลลัพธ์มีจำนวนมาก แสดงเพียงบางส่วน กรุณาลดช่วงวันที่ลง');
    } catch (e) {
      allRows = [];
      body.innerHTML = '<tr><td colspan="7"><div class="empty">' + UI.esc(e.message) + '</div></td></tr>';
      say('error', 'อ่านข้อมูลไม่สำเร็จ: ' + e.message);
    } finally {
      UI.busy($('#btnSearch'), false);
    }
  }

  function visible() {
    var kw = $('#kw').value.trim().toLowerCase();
    if (!kw) return allRows;
    return allRows.filter(function (x) {
      return (x.hn + ' ' + x.ptname + ' ' + x.depcode + ' ' + x.department + ' ' + x.icd10 + ' ' +
        x.pttype + ' ' + x.pttype_name + ' ' + x.vstdate).toLowerCase().indexOf(kw) >= 0;
    });
  }

  function paint() {
    var rows = visible();
    var kw = $('#kw').value.trim();
    $('#rowCount').textContent = kw ? rows.length + ' / ' + allRows.length : allRows.length;
    var body = $('#rows');
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="7"><div class="empty">' +
        (allRows.length ? 'ไม่พบรายการที่ค้นหา' : 'ไม่พบผู้ป่วยที่ลงรหัสโรคมะเร็งในช่วงวันที่และสถานะที่เลือก') +
        '</div></td></tr>';
      return;
    }
    body.innerHTML = rows.map(function (x) {
      return '<tr>' +
        '<td class="mono">' + UI.esc(x.hn) + '</td>' +
        '<td>' + UI.esc(x.ptname) + '</td>' +
        '<td class="mono">' + UI.esc(x.vstdate) + '</td>' +
        '<td>' + UI.esc(x.depcode ? SHELL.label(x.depcode, x.department) : '') + '</td>' +
        '<td class="mono">' + UI.esc(x.icd10) + '</td>' +
        '<td>' + UI.esc(x.pttype ? SHELL.label(x.pttype, x.pttype_name) : '') + '</td>' +
        '<td class="st"><span class="badge ' + (x.has ? 'on' : 'warn') + '">' + UI.esc(stText(x)) + '</span></td>' +
        '</tr>';
    }).join('');
  }

  $('#btnCsv').addEventListener('click', function () {
    var rows = visible();
    if (!rows.length) { say('warn', 'ยังไม่มีข้อมูลให้บันทึก'); return; }
    var q = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    var lines = [['HN', 'VN', 'ชื่อผู้ป่วย', 'วันที่รับบริการ', 'รหัสห้องตรวจ', 'ห้องตรวจ', 'รหัสโรค',
      'สิทธิ', 'ชื่อสิทธิ', 'สถานะ'].map(q).join(',')];
    rows.forEach(function (x) {
      lines.push([x.hn, x.vn, x.ptname, x.vstdate, x.depcode, x.department, x.icd10,
        x.pttype, x.pttype_name, stText(x)].map(q).join(','));
    });
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'adp_cancer_' + $('#dFrom').value + '_' + $('#dTo').value + '.csv';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });

  $('#btnSearch').addEventListener('click', load);
  $('#fStatus').addEventListener('change', load);
  $('#kw').addEventListener('input', paint);

  // ---------------------------------------------------------------- ตั้งค่าอัตโนมัติ
  function paintLastRun(lr) {
    if (!lr) return;
    var el = $('#caLastRun');
    if (lr.error) { el.textContent = 'รอบล่าสุด ' + lr.at + ' · ผิดพลาด: ' + lr.error; return; }
    el.textContent = 'รอบล่าสุด ' + lr.at + (lr.trigger === 'auto' ? ' (อัตโนมัติ)' : ' (สั่งเอง)') +
      (lr.from ? ' · ช่วง ' + lr.from + (lr.to ? ' ถึง ' + lr.to : ' เป็นต้นไป') : '') +
      ' · ตรวจ ' + lr.scanned + ' vn · เพิ่ม ADP CANCER ' + lr.inserted + ' vn' +
      ' · บันทึก log ' + lr.logged + ' · ผิดพลาด ' + lr.errors + ' · ค้างอีก ' + lr.remain +
      ' · ใช้เวลา ' + (lr.elapsedMs / 1000).toFixed(1) + ' วินาที';
  }

  async function loadSetting() {
    try {
      var r = await API.guarded('cancer.get', {});
      var st = r.status || {};
      $('#caEnabled').checked = !!st.enabled;
      $('#caFrom').value = st.fromDate || ymd(new Date());
      $('#caOfficer').value = st.officerId ? 'officer_id ' + st.officerId : ((API.user() || {}).name || 'จะใช้ผู้ใช้ที่กดบันทึก');
      $('#caPending').value = r.pendingAuto == null ? '—' : r.pendingAuto + ' vn';
      var b = $('#caBadge');
      if (st.busy) { b.className = 'badge warn'; b.textContent = 'กำลังเพิ่ม…'; }
      else if (st.enabled) { b.className = 'badge on'; b.textContent = 'ตรวจทุก ' + st.checkEveryMin + ' นาที'; }
      else { b.className = 'badge off'; b.textContent = 'ปิดอยู่'; }
      $('#caSchedule').textContent = st.enabled
        ? 'เปิดอยู่ · ตรวจทุก ' + st.checkEveryMin + ' นาที เฉพาะ visit ตั้งแต่วันที่ ' + st.fromDate +
          (st.nextCheckAt ? ' · ตรวจรอบถัดไป ' + st.nextCheckAt : '')
        : 'ปิดอยู่ · กดเพิ่มเองได้ด้วยปุ่ม "เพิ่มเฉพาะช่วงวันที่ที่เลือก"';
      paintLastRun(st.lastRun);
    } catch (e) {
      $('#caPending').value = 'อ่านสถานะไม่ได้';
    }
  }

  $('#btnSave').addEventListener('click', async function () {
    var on = $('#caEnabled').checked;
    var from = $('#caFrom').value;
    if (on && !from) { say('warn', 'กรุณาเลือกวันที่เริ่มดีดอัตโนมัติ'); return; }
    if (on && !confirm('เปิดแล้วระบบจะตรวจทุก 1 นาที และเพิ่ม ADP CANCER ลง opitemrece จริงโดยไม่ถามซ้ำ' +
        '\nเฉพาะ visit ตั้งแต่วันที่ ' + from + ' เป็นต้นไป\n\nยืนยันเปิดใช้งาน')) return;
    UI.busy(this, true, 'กำลังบันทึก…');
    try {
      var r = await API.guarded('cancer.save', { enabled: on, fromDate: from });
      say(r.ok ? 'ok' : 'warn', r.message);
      if (r.ok) await loadSetting();
    } catch (e) { say('error', e.message); }
    finally { UI.busy(this, false); }
  });

  $('#btnRun').addEventListener('click', async function () {
    var from = $('#dFrom').value, to = $('#dTo').value;
    if (!from || !to) { say('warn', 'กรุณาเลือกช่วงวันที่ในทะเบียนด้านล่างให้ครบ'); return; }
    if (!confirm('ยืนยันเพิ่ม ADP CANCER ให้ทุก vn ที่ลงรหัสโรคมะเร็งแต่ยังไม่มี CANCER' +
        '\nช่วงวันที่ ' + from + ' ถึง ' + to +
        '\n\nรายการจะถูกเขียนลง opitemrece จริง ย้อนกลับเองไม่ได้')) return;
    var btn = this;
    UI.busy(btn, true, 'กำลังเพิ่ม…');
    try {
      var r = await API.guarded('cancer.run', { from: from, to: to });
      var s = r.summary || {};
      if (!r.ok) say('error', r.message || 'เพิ่มไม่สำเร็จ');
      else say('ok', 'เสร็จ · เพิ่ม ADP CANCER ' + s.inserted + ' vn จากที่ตรวจ ' + s.scanned + ' vn · ผิดพลาด ' + s.errors + ' · ค้างอีก ' + s.remain);
      paintLastRun(s);
      await Promise.all([load(), loadSetting()]);
    } catch (e) { say('error', e.message); }
    finally { UI.busy(btn, false); }
  });

  // รีเฟรชเองทุก 1 นาทีให้ตรงกับรอบตรวจ
  setInterval(function () { if (!document.hidden) { load(); loadSetting(); } }, 60 * 1000);

  load();
  loadSetting();
})();
