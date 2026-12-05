/* ทะเบียนผู้ได้รับ fee_schedule
   แสดง visit ที่มีการเลือก fee_schedule พร้อมสถานะว่าดีดค่าใช้จ่าย ADP แล้วหรือยัง */
(function () {
  'use strict';
  if (!UI.requireLogin()) return;

  var $ = UI.$;
  var say = SHELL.say;
  var allRows = [];

  var TXT_Y = 'เพิ่มค่าใช้จ่าย ADP แล้ว';
  var TXT_N = 'รอดีดค่าใช้จ่าย ADP';
  // ชนิด fee_schedule ไม่มี adp_code หรือ nondrugitems ที่ผูกไว้ถูกปิดหมด ตัวดีดจะไม่ดีดให้
  var TXT_X = 'ไม่มีรายการ ADP ให้ดีด';

  // ชนิด 101-108 (ยกเว้น 104) HOSxP ดีดค่าใช้จ่ายให้เอง
  var TXT_P = 'ดีดจากโปรแกรม';

  var PROG_TXT = { done: 'ดีดแล้ว', not: 'ยังไม่ดีด', wait: 'ยังไม่ดีด (HOSxP ยังไม่ได้ตรวจ)' };
  var PROG_CLS = { done: 'on', not: 'warn', wait: 'off' };

  function stText(x) {
    if (x.program) return TXT_P + ' · ' + (PROG_TXT[x.prog] || '');
    return x.charged ? TXT_Y : (x.noAdp ? TXT_X : TXT_N);
  }
  function stClass(x) {
    if (x.program) return PROG_CLS[x.prog] || 'tint';
    return x.charged ? 'on' : (x.noAdp ? 'off' : 'warn');
  }

  SHELL.initHeader();

  // ---------------------------------------------------------------- ช่วงวันที่
  function ymd(d) {
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function setRange(from, to) {
    $('#dFrom').value = ymd(from);
    $('#dTo').value = ymd(to);
  }

  var today = new Date();
  setRange(today, today);

  $('#btnToday').addEventListener('click', function () {
    var t = new Date();
    setRange(t, t);
    load();
  });

  $('#btnWeek').addEventListener('click', function () {
    var t = new Date();
    var s = new Date();
    s.setDate(s.getDate() - 6);
    setRange(s, t);
    load();
  });

  $('#btnMonth').addEventListener('click', function () {
    var t = new Date();
    setRange(new Date(t.getFullYear(), t.getMonth(), 1), t);
    load();
  });

  // ---------------------------------------------------------------- โหลดข้อมูล
  async function load() {
    var body = $('#regRows');
    var from = $('#dFrom').value;
    var to = $('#dTo').value;
    if (!from || !to) { say('warn', 'กรุณาเลือกช่วงวันที่ให้ครบ'); return; }
    if (from > to) { say('warn', 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด'); return; }

    UI.busy($('#btnSearch'), true, 'กำลังค้นหา…');
    body.innerHTML = '<tr><td colspan="7"><div class="empty">กำลังโหลด…</div></td></tr>';
    try {
      var r = await API.guarded('visit.feeSchedule', {
        from: from, to: to, status: $('#fStatus').value
      });
      if (!r.ok) {
        allRows = [];
        paint();
        say('warn', r.message || 'ค้นหาไม่สำเร็จ');
        return;
      }
      allRows = r.rows || [];
      paintSummary(r.summary || {});
      paint();
      if (r.truncated) say('warn', 'ผลลัพธ์มีจำนวนมาก แสดงเพียงบางส่วน กรุณาลดช่วงวันที่ลง');
      else UI.alertBox($('#msg'), '', '');
    } catch (e) {
      allRows = [];
      $('#rowCount').textContent = '0';
      body.innerHTML = '<tr><td colspan="7"><div class="empty">' + UI.esc(e.message) + '</div></td></tr>';
      say('error', 'อ่านข้อมูลไม่สำเร็จ: ' + e.message);
    } finally {
      UI.busy($('#btnSearch'), false);
    }
  }

  function paintSummary(s) {
    $('#sumTotal').textContent = 'ทั้งหมด ' + (s.total || 0);
    $('#sumCharged').textContent = 'เพิ่มค่าใช้จ่ายแล้ว ' + (s.charged || 0);
    $('#sumNot').textContent = 'รอดีด ' + (s.notCharged || 0);
    $('#sumNoAdp').textContent = 'ไม่มีรายการ ADP ให้ดีด ' + (s.noAdp || 0);
    $('#sumProgram').textContent = 'ดีดจากโปรแกรม ' + (s.program || 0) +
      ' (ดีดแล้ว ' + (s.programDone || 0) + ' · ยังไม่ดีด ' + (s.programNot || 0) + ')';
  }

  // ---------------------------------------------------------------- แสดงผล
  function visible() {
    var kw = $('#kw').value.trim().toLowerCase();
    if (!kw) return allRows;
    return allRows.filter(function (x) {
      return (x.hn + ' ' + x.ptname + ' ' + x.depcode + ' ' + x.department + ' ' +
        x.fs_id + ' ' + x.fs_name + ' ' + x.pttype + ' ' + x.pttype_name + ' ' + x.vstdate).toLowerCase().indexOf(kw) >= 0;
    });
  }

  function paint() {
    var body = $('#regRows');
    var rows = visible();
    var kw = $('#kw').value.trim();

    $('#rowCount').textContent = kw ? rows.length + ' / ' + allRows.length : allRows.length;

    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="7"><div class="empty">' +
        (allRows.length ? 'ไม่พบรายการที่ค้นหา' : 'ไม่พบผู้ได้รับ fee_schedule ในช่วงวันที่และสถานะที่เลือก') +
        '</div></td></tr>';
      return;
    }

    body.innerHTML = rows.map(function (x) {
      return '<tr>' +
        '<td class="mono">' + UI.esc(x.hn) + '</td>' +
        '<td>' + UI.esc(x.ptname) + '</td>' +
        '<td class="mono">' + UI.esc(x.vstdate) + '</td>' +
        '<td>' + UI.esc(x.depcode ? SHELL.label(x.depcode, x.department) : '') + '</td>' +
        '<td>' + UI.esc(x.fs_id ? SHELL.label(x.fs_id, x.fs_name) : x.fs_name) + '</td>' +
        '<td>' + UI.esc(x.pttype ? SHELL.label(x.pttype, x.pttype_name) : '') + '</td>' +
        '<td class="st"><span class="badge ' + stClass(x) + '">' + stText(x) + '</span>' +
          (x.prog_err ? '<div class="why">' + UI.esc(x.prog_err) + '</div>' : '') + '</td>' +
        '</tr>';
    }).join('');
  }

  // ---------------------------------------------------------------- บันทึกเป็น CSV
  $('#btnCsv').addEventListener('click', function () {
    var rows = visible();
    if (!rows.length) { say('warn', 'ยังไม่มีข้อมูลให้บันทึก'); return; }
    var q = function (v) { return '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"'; };
    var lines = [['HN', 'ชื่อผู้ป่วย', 'วันที่รับบริการ', 'รหัสห้องตรวจ', 'ห้องตรวจ',
      'รหัส fee_schedule', 'ชนิด fee_schedule', 'สิทธิ', 'ชื่อสิทธิ', 'สถานะ', 'เหตุผลที่ HOSxP ยังไม่ดีด'].map(q).join(',')];
    rows.forEach(function (x) {
      lines.push([x.hn, x.ptname, x.vstdate, x.depcode, x.department, x.fs_id, x.fs_name,
        x.pttype, x.pttype_name, stText(x), x.prog_err].map(q).join(','));
    });
    // \ufeff เพื่อให้ Excel อ่านภาษาไทยเป็น UTF-8 ได้ถูกต้อง
    var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'fee_schedule_' + $('#dFrom').value + '_' + $('#dTo').value + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });

  // ---------------------------------------------------------------- เหตุการณ์
  $('#btnSearch').addEventListener('click', function () { load(); });
  $('#fStatus').addEventListener('change', function () { load(); });
  $('#kw').addEventListener('input', paint);
  ['#dFrom', '#dTo'].forEach(function (sel) {
    $(sel).addEventListener('keydown', function (ev) { if (ev.key === 'Enter') load(); });
  });

  load();

  // ---------------------------------------------------------------- ตัวดีดค่าใช้จ่าย ADP
  var REFRESH_MS = 3 * 60 * 1000;
  var refreshTimer = null;

  function paintAdpBadge(st) {
    var el = $('#adpBadge');
    if (st.busy) { el.className = 'badge warn'; el.textContent = 'กำลังดีด…'; return; }
    if (!st.enabled) { el.className = 'badge off'; el.textContent = 'ปิดอยู่'; return; }
    el.className = 'badge on';
    el.textContent = 'ตรวจทุก ' + st.checkEveryMin + ' นาที';
  }

  function paintSchedule(st) {
    var el = $('#adpSchedule');
    var scope = 'ตรวจทุก vn ที่เข้าเงื่อนไขคิวรี่ ไม่จำกัดวันที่ รวมของวันนี้ด้วย';
    el.textContent = st.enabled
      ? 'เปิดอยู่ · ตรวจทุก ' + st.checkEveryMin + ' นาที' +
        (st.nextCheckAt ? ' · ตรวจรอบถัดไป ' + st.nextCheckAt : '') + ' · ' + scope
      : 'ปิดอยู่ · ถ้าเปิดใช้งาน ระบบจะตรวจให้ทุก ' + st.checkEveryMin + ' นาที · ' + scope;
  }

  function paintLastRun(lr) {
    if (!lr) return;
    if (lr.error) {
      $('#adpLastRun').textContent = 'รอบล่าสุด ' + lr.at + ' · ผิดพลาด: ' + lr.error;
      return;
    }
    $('#adpLastRun').textContent = 'รอบล่าสุด ' + lr.at +
      (lr.trigger === 'auto' ? ' (อัตโนมัติ)' : ' (สั่งเอง)') +
      ' · ตรวจ ' + lr.scanned + ' รายการ fee_schedule' +
      (lr.program ? ' (HOSxP ดีดเองไม่สำเร็จ ' + lr.program + ')' : '') +
      ' · เพิ่ม opitemrece ' + lr.insertedRows + ' แถว' +
      ' · ข้ามรายการซ้ำ ' + (lr.dupSkipped || 0) +
      ' · บันทึก log ' + lr.logged + ' แถว' +
      ' · ผิดพลาด ' + lr.errors +
      ' · ค้างอยู่อีก ' + lr.remain +
      ' · ใช้เวลา ' + (lr.elapsedMs / 1000).toFixed(1) + ' วินาที' +
      (lr.overflow ? ' · มี ' + lr.overflow + ' รายการที่เกิน 2 แถว เก็บ guid ได้ไม่ครบ' : '');
  }

  async function loadAdp() {
    try {
      var r = await API.guarded('adp.get', {});
      var st = r.status || {};
      $('#adpEnabled').checked = !!st.enabled;
      $('#adpOfficer').value = st.officerId
        ? 'officer_id ' + st.officerId
        : (API.user() || {}).name || 'จะใช้ผู้ใช้ที่กดบันทึก';
      var w = r.pending || {};
      $('#adpPending').value = (w.rows || 0) + ' รายการ จาก ' + (w.fsRows || 0) + ' fee_schedule (' + (w.vns || 0) + ' vn)';
      paintAdpBadge(st);
      paintSchedule(st);
      paintLastRun(st.lastRun);
      startTimer();
    } catch (e) {
      $('#adpPending').value = 'อ่านสถานะไม่ได้';
    }
  }

  // หน้าจอรีเฟรชเองทุก 3 นาที ให้ตรงกับรอบตรวจ จะได้เห็นผลของรอบอัตโนมัติโดยไม่ต้องกดอะไร
  function startTimer() {
    if (refreshTimer) return;
    refreshTimer = setInterval(function () {
      if (document.hidden) return;
      load();
      loadAdp();
    }, REFRESH_MS);
  }

  async function runAdp(scoped, btn) {
    var payload = {};
    var what = 'ทุก vn ที่ยังไม่มีค่าใช้จ่าย ADP (ไม่จำกัดวันที่)';
    if (scoped) {
      payload = { from: $('#dFrom').value, to: $('#dTo').value };
      what = 'ช่วงวันที่ ' + payload.from + ' ถึง ' + payload.to +
        '\n\nรวมถึงชนิด 101-108 (ยกเว้น 104) ที่ HOSxP ดีดเองไม่สำเร็จ' +
        ' เช่น "ไม่พบรหัสค่าบริการ ... ADP Code WALKIN" จะดีดรายการของรหัสนั้นให้ด้วย' +
        ' (ทำเฉพาะตอนกดปุ่มนี้ รอบอัตโนมัติไม่ดีดส่วนนี้)';
      if (!payload.from || !payload.to) { say('warn', 'กรุณาเลือกช่วงวันที่ให้ครบ'); return; }
    }
    if (!confirm('ยืนยันดีดค่าใช้จ่าย ADP สำหรับ ' + what +
      '\n\nรายการจะถูกเขียนลง opitemrece จริง ย้อนกลับเองไม่ได้')) return;

    UI.busy(btn, true, 'กำลังดีด…');
    try {
      var r = await API.guarded('adp.run', payload);
      if (!r.ok) { say('error', r.message || 'ดีดค่าใช้จ่ายไม่สำเร็จ'); }
      else {
        var s2 = r.summary || {};
        say('ok', 'ดีดเสร็จ · เพิ่ม opitemrece ' + s2.insertedRows + ' แถว จาก ' + s2.scanned +
          ' รายการ fee_schedule' + (s2.program ? ' (ในนี้เป็นรายการที่ HOSxP ดีดเองไม่สำเร็จ ' + s2.program + ')' : '') +
          ' · ข้ามรายการซ้ำ ' + (s2.dupSkipped || 0) +
          ' · ผิดพลาด ' + s2.errors + ' · ค้างอีก ' + s2.remain);
      }
      paintLastRun(r.summary);
      await Promise.all([load(), loadAdp()]);
    } catch (e) {
      say('error', e.message);
    } finally {
      UI.busy(btn, false);
    }
  }

  $('#btnAdpSave').addEventListener('click', async function () {
    if ($('#adpEnabled').checked &&
        !confirm('เปิดแล้วระบบจะตรวจทุก 3 นาที และดีดค่าใช้จ่ายลง opitemrece จริงโดยไม่ถามซ้ำ' +
          '\nดีดทุก vn ที่เข้าเงื่อนไขคิวรี่ ไม่จำกัดวันที่ รวมของวันนี้ด้วย' +
          '\n\nยืนยันเปิดใช้งาน')) return;
    UI.busy(this, true, 'กำลังบันทึก…');
    try {
      var r = await API.guarded('adp.save', {
        enabled: $('#adpEnabled').checked
      });
      say(r.ok ? 'ok' : 'warn', r.message);
      if (r.ok) await loadAdp();
    } catch (e) {
      say('error', e.message);
    } finally {
      UI.busy(this, false);
    }
  });

  $('#btnAdpRunRange').addEventListener('click', function () { runAdp(true, this); });
  $('#btnAdpRunAll').addEventListener('click', function () { runAdp(false, this); });

  loadAdp();
})();
