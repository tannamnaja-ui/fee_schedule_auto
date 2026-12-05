/* เพิ่ม ADP Palliative (Z515 + Z718 ต้องมี Cons01 และ 55911 ครบ ขาดตัวไหนเพิ่มตัวนั้น) */
(function () {
  'use strict';
  if (!UI.requireLogin()) return;

  var $ = UI.$;
  var say = SHELL.say;
  var allRows = [];
  var COLS = 10;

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

  /** ข้อความสถานะ: ADP ครบ 2 ตัวหรือขาดตัวไหน */
  function lackList(x) {
    var lack = [];
    if (!x.cons) lack.push('Cons01');
    if (!x.t55911) lack.push('55911');
    return lack;
  }
  function stText(x) {
    var lack = lackList(x);
    if (!lack.length) return 'ครบ 2 ตัว (Cons01 + 55911)';
    var what = lack.length === 2 ? 'ขาดทั้ง Cons01 และ 55911' : 'ขาด ' + lack[0];
    if (x.gov) return what + ' · ไม่เพิ่มให้ (สิทธิกลุ่มข้าราชการ' + (x.hipdata ? ' ' + x.hipdata : '') + ')';
    return what + ' · จะเพิ่ม' + (lack.length === 2 ? 'ทั้งคู่' : 'ให้');
  }
  function stClass(x) { return x.st === 'Y' ? 'on' : x.st === 'N' ? 'warn' : 'off'; }
  function mark(v) { return v ? '<span class="badge on">มี</span>' : '<span class="badge warn">ขาด</span>'; }

  // ---------------------------------------------------------------- ทะเบียน
  async function load() {
    var from = $('#dFrom').value, to = $('#dTo').value;
    if (!from || !to) { say('warn', 'กรุณาเลือกช่วงวันที่ให้ครบ'); return; }
    if (from > to) { say('warn', 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด'); return; }
    var body = $('#rows');
    UI.busy($('#btnSearch'), true, 'กำลังค้นหา…');
    body.innerHTML = '<tr><td colspan="' + COLS + '"><div class="empty">กำลังโหลด…</div></td></tr>';
    try {
      var r = await API.guarded('pal.list', { from: from, to: to, status: $('#fStatus').value });
      if (!r.ok) { allRows = []; paint(); say('warn', r.message || 'ค้นหาไม่สำเร็จ'); return; }
      allRows = r.rows || [];
      var s = r.summary || {};
      $('#sumTotal').textContent = 'ทั้งหมด ' + (s.total || 0);
      $('#sumHas').textContent = 'ครบ 2 ตัว ' + (s.done || 0);
      $('#sumMissing').textContent = 'รอเพิ่ม ' + (s.missing || 0) +
        ' (ขาดทั้งคู่ ' + (s.lackBoth || 0) + ' · ขาด Cons01 ' + (s.lackCons || 0) + ' · ขาด 55911 ' + (s.lack55911 || 0) + ')';
      paint();
      if (r.truncated) say('warn', 'ผลลัพธ์มีจำนวนมาก แสดงเพียงบางส่วน กรุณาลดช่วงวันที่ลง');
    } catch (e) {
      allRows = [];
      body.innerHTML = '<tr><td colspan="' + COLS + '"><div class="empty">' + UI.esc(e.message) + '</div></td></tr>';
      say('error', 'อ่านข้อมูลไม่สำเร็จ: ' + e.message);
    } finally {
      UI.busy($('#btnSearch'), false);
    }
  }

  function visible() {
    var kw = $('#kw').value.trim().toLowerCase();
    if (!kw) return allRows;
    return allRows.filter(function (x) {
      return (x.hn + ' ' + x.ptname + ' ' + x.depcode + ' ' + x.department + ' ' + x.pttype + ' ' +
        x.pttype_name + ' ' + x.vstdate).toLowerCase().indexOf(kw) >= 0;
    });
  }

  function paint() {
    var rows = visible();
    var kw = $('#kw').value.trim();
    $('#rowCount').textContent = kw ? rows.length + ' / ' + allRows.length : allRows.length;
    var body = $('#rows');
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="' + COLS + '"><div class="empty">' +
        (allRows.length ? 'ไม่พบรายการที่ค้นหา' : 'ไม่พบผู้ป่วยที่มี Z515 และ Z718 ในช่วงวันที่และสถานะที่เลือก') +
        '</div></td></tr>';
      return;
    }
    body.innerHTML = rows.map(function (x) {
      return '<tr>' +
        '<td class="mono">' + UI.esc(x.hn) + '</td>' +
        '<td>' + UI.esc(x.ptname) + '</td>' +
        '<td class="mono">' + UI.esc(x.vstdate) + '</td>' +
        '<td>' + UI.esc(x.depcode ? SHELL.label(x.depcode, x.department) : '') + '</td>' +
        '<td>' + mark(x.z515) + '</td>' +
        '<td>' + mark(x.z718) + '</td>' +
        '<td>' + mark(x.cons) + '</td>' +
        '<td>' + mark(x.t55911) + '</td>' +
        '<td>' + UI.esc(x.pttype ? SHELL.label(x.pttype, x.pttype_name) : '') +
          (x.hipdata ? ' <span class="mono">(' + UI.esc(x.hipdata) + ')</span>' : '') + '</td>' +
        '<td class="st"><span class="badge ' + stClass(x) + '">' + UI.esc(stText(x)) + '</span></td>' +
        '</tr>';
    }).join('');
  }

  $('#btnCsv').addEventListener('click', function () {
    var rows = visible();
    if (!rows.length) { say('warn', 'ยังไม่มีข้อมูลให้บันทึก'); return; }
    var q = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    var yn = function (v) { return v ? 'มี' : 'ขาด'; };
    var lines = [['HN', 'VN', 'ชื่อผู้ป่วย', 'วันที่รับบริการ', 'รหัสห้องตรวจ', 'ห้องตรวจ', 'Z515', 'Z718', 'Cons01', '55911',
      'สิทธิ', 'ชื่อสิทธิ', 'สถานะ'].map(q).join(',')];
    rows.forEach(function (x) {
      lines.push([x.hn, x.vn, x.ptname, x.vstdate, x.depcode, x.department, yn(x.z515), yn(x.z718), yn(x.cons), yn(x.t55911),
        x.pttype, x.pttype_name, stText(x)].map(q).join(','));
    });
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'adp_palliative_' + $('#dFrom').value + '_' + $('#dTo').value + '.csv';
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
      ' · ตรวจ ' + lr.scanned + ' vn · เติม ' + lr.inserted + ' vn (Cons01 ' + (lr.addedCons || 0) + ', 55911 ' + (lr.added55911 || 0) + ')' +
      ' · บันทึก log ' + lr.logged + ' · ผิดพลาด ' + lr.errors + ' · ค้างอีก ' + lr.remain +
      ' · ใช้เวลา ' + (lr.elapsedMs / 1000).toFixed(1) + ' วินาที';
  }

  async function loadSetting() {
    try {
      var r = await API.guarded('pal.get', {});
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
    if (on && !confirm('เปิดแล้วระบบจะตรวจทุก 1 นาที และเพิ่ม ADP Cons01 / 55911 ลง opitemrece จริงโดยไม่ถามซ้ำ' +
        '\nเฉพาะ vn ที่มี Z515 + Z718 แต่ยังขาด Cons01 และ/หรือ 55911 (ขาดตัวไหนเพิ่มตัวนั้น) ไม่รวมสิทธิกลุ่มข้าราชการ และ visit ตั้งแต่วันที่ ' + from + ' เป็นต้นไป\n\nยืนยันเปิดใช้งาน')) return;
    UI.busy(this, true, 'กำลังบันทึก…');
    try {
      var r = await API.guarded('pal.save', { enabled: on, fromDate: from });
      say(r.ok ? 'ok' : 'warn', r.message);
      if (r.ok) await loadSetting();
    } catch (e) { say('error', e.message); }
    finally { UI.busy(this, false); }
  });

  $('#btnRun').addEventListener('click', async function () {
    var from = $('#dFrom').value, to = $('#dTo').value;
    if (!from || !to) { say('warn', 'กรุณาเลือกช่วงวันที่ในทะเบียนด้านล่างให้ครบ'); return; }
    if (!confirm('ยืนยันเติม ADP ให้ทุก vn ที่มี Z515 + Z718 แต่ยังขาด Cons01 และ/หรือ 55911 · ขาดทั้งคู่เพิ่มทั้งคู่ (ยกเว้นสิทธิกลุ่มข้าราชการ)' +
        '\nช่วงวันที่ ' + from + ' ถึง ' + to +
        '\n\nรายการจะถูกเขียนลง opitemrece จริง ย้อนกลับเองไม่ได้')) return;
    var btn = this;
    UI.busy(btn, true, 'กำลังเพิ่ม…');
    try {
      var r = await API.guarded('pal.run', { from: from, to: to });
      var s = r.summary || {};
      if (!r.ok) say('error', r.message || 'เพิ่มไม่สำเร็จ');
      else say('ok', 'เสร็จ · เติม ' + s.inserted + ' vn (Cons01 ' + s.addedCons + ', 55911 ' + s.added55911 + ') จากที่ตรวจ ' + s.scanned + ' vn · ผิดพลาด ' + s.errors + ' · ค้างอีก ' + s.remain);
      paintLastRun(s);
      await Promise.all([load(), loadSetting()]);
    } catch (e) { say('error', e.message); }
    finally { UI.busy(btn, false); }
  });

  setInterval(function () { if (!document.hidden) { load(); loadSetting(); } }, 60 * 1000);

  load();
  loadSetting();
})();
