/* เพิ่ม ucae_type_code ของ ER คุณภาพ (UC/AE A/E + ADP ER-EXT เฉพาะ UCS/WEL ในช่วงเวลา) */
(function () {
  'use strict';
  if (!UI.requireLogin()) return;

  var $ = UI.$;
  var say = SHELL.say;
  var allRows = [];
  var COLS = 11;
  var DOW = ['', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส', 'อา'];
  var UCAE_TXT = { A: 'A อุบัติเหตุ', E: 'E ฉุกเฉิน' };
  var DEFAULTS = { wdFrom: '16:30', wdTo: '20:30', we1From: '08:00', we1To: '12:30', we2From: '16:30', we2To: '20:30' };
  var TIME_IDS = { wdFrom: 'tWdFrom', wdTo: 'tWdTo', we1From: 'tWe1From', we1To: 'tWe1To', we2From: 'tWe2From', we2To: 'tWe2To' };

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

  // ---------------------------------------------------------------- ช่วงเวลา
  function setTimes(t) {
    Object.keys(TIME_IDS).forEach(function (k) { $('#' + TIME_IDS[k]).value = (t && t[k]) || DEFAULTS[k]; });
  }
  function getTimes() {
    var t = {};
    Object.keys(TIME_IDS).forEach(function (k) { t[k] = String($('#' + TIME_IDS[k]).value || '').slice(0, 5); });
    return t;
  }
  function timesText(t) {
    return 'จ-ศ ' + t.wdFrom + '-' + t.wdTo + ' · ส-อา ' + t.we1From + '-' + t.we1To + ' และ ' + t.we2From + '-' + t.we2To;
  }
  $('#btnTimeDefault').addEventListener('click', function () {
    setTimes(DEFAULTS);
    say('ok', 'ตั้งเวลากลับเป็นค่าเริ่มต้นแล้ว กด "บันทึกการตั้งค่า" เพื่อใช้งาน');
  });

  // ---------------------------------------------------------------- สถานะ
  function stText(x) {
    if (x.st === 'X') return 'UC/AE ตั้งเป็น ' + x.ucae + ' ไว้แล้ว · ไม่ทำ';
    if (x.st === 'Y') {
      var note = (x.want && x.ucae && x.ucae !== x.want) ? ' (โรคหลักควรเป็น ' + x.want + ')' : '';
      return 'ครบแล้ว' + note;
    }
    var todo = [];
    if (!x.ucae) todo.push(x.want ? 'ใส่ UC/AE ' + x.want : 'รอโรคหลักก่อนใส่ UC/AE');
    if (!x.hasAdp) todo.push('เพิ่ม ER-EXT');
    if (x.hasWalkin) todo.push('ลบ WALKIN');
    if (x.st === 'W') return 'รอลงโรคหลัก' + (x.hasAdp ? '' : ' · จะเพิ่ม ER-EXT') + (x.hasWalkin ? ' · จะลบ WALKIN' : '');
    return 'จะทำ: ' + todo.join(' + ');
  }
  function stClass(x) { return x.st === 'Y' ? 'on' : x.st === 'N' ? 'warn' : 'off'; }
  function ucaeCell(x) {
    if (!x.ucae) return '<span class="badge warn">ว่าง' + (x.want ? ' → ' + x.want : '') + '</span>';
    return '<span class="badge ' + (x.ucae === 'A' || x.ucae === 'E' ? 'on' : 'off') + '">' + UI.esc(UCAE_TXT[x.ucae] || x.ucae) + '</span>';
  }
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
      var r = await API.guarded('er.list', { from: from, to: to, status: $('#fStatus').value });
      if (!r.ok) { allRows = []; paint(); say('warn', r.message || 'ค้นหาไม่สำเร็จ'); return; }
      allRows = r.rows || [];
      var s = r.summary || {};
      $('#sumTotal').textContent = 'ทั้งหมด ' + (s.total || 0);
      $('#sumHas').textContent = 'ครบแล้ว ' + (s.done || 0);
      $('#sumMissing').textContent = 'จะทำให้ ' + (s.todo || 0);
      $('#sumWait').textContent = 'รอลงโรคหลัก ' + (s.wait || 0);
      $('#sumOther').textContent = 'UC/AE ค่าอื่น ' + (s.other || 0);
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
      return (x.hn + ' ' + x.ptname + ' ' + x.depcode + ' ' + x.department + ' ' + x.pdx + ' ' +
        x.pttype + ' ' + x.pttype_name + ' ' + x.hipdata + ' ' + x.vstdate).toLowerCase().indexOf(kw) >= 0;
    });
  }

  function paint() {
    var rows = visible();
    var kw = $('#kw').value.trim();
    $('#rowCount').textContent = kw ? rows.length + ' / ' + allRows.length : allRows.length;
    var body = $('#rows');
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="' + COLS + '"><div class="empty">' +
        (allRows.length ? 'ไม่พบรายการที่ค้นหา' : 'ไม่พบ visit สิทธิ UCS/WEL pt_priority 4-5 ในช่วงเวลา ER คุณภาพ ตามวันที่และสถานะที่เลือก') +
        '</div></td></tr>';
      return;
    }
    body.innerHTML = rows.map(function (x) {
      return '<tr>' +
        '<td class="mono">' + UI.esc(x.hn) + '</td>' +
        '<td>' + UI.esc(x.ptname) + '</td>' +
        '<td class="mono">' + UI.esc(x.vstdate) + '</td>' +
        '<td class="mono">' + UI.esc((DOW[x.dow] || '') + ' ' + x.vsttime) + '</td>' +
        '<td>' + UI.esc(x.depcode ? SHELL.label(x.depcode, x.department) : '') + '</td>' +
        '<td class="mono">' + UI.esc(x.pdx || '—') + '</td>' +
        '<td>' + UI.esc(x.pttype ? SHELL.label(x.pttype, x.pttype_name) : '') +
          (x.hipdata ? ' <span class="mono">(' + UI.esc(x.hipdata) + ')</span>' : '') + '</td>' +
        '<td>' + ucaeCell(x) + '</td>' +
        '<td>' + mark(x.hasAdp) + '</td>' +
        '<td>' + (x.hasWalkin ? '<span class="badge warn">มี · จะลบ</span>' : '<span class="badge off">—</span>') + '</td>' +
        '<td class="st"><span class="badge ' + stClass(x) + '">' + UI.esc(stText(x)) + '</span></td>' +
        '</tr>';
    }).join('');
  }

  $('#btnCsv').addEventListener('click', function () {
    var rows = visible();
    if (!rows.length) { say('warn', 'ยังไม่มีข้อมูลให้บันทึก'); return; }
    var q = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    var lines = [['HN', 'VN', 'ชื่อผู้ป่วย', 'วันที่รับบริการ', 'วัน', 'เวลา', 'รหัสห้องตรวจ', 'ห้องตรวจ', 'โรคหลัก',
      'สิทธิ', 'ชื่อสิทธิ', 'hipdata', 'UC/AE ปัจจุบัน', 'UC/AE ตามโรคหลัก', 'ER-EXT', 'WALKIN', 'สถานะ'].map(q).join(',')];
    rows.forEach(function (x) {
      lines.push([x.hn, x.vn, x.ptname, x.vstdate, DOW[x.dow] || '', x.vsttime, x.depcode, x.department, x.pdx,
        x.pttype, x.pttype_name, x.hipdata, x.ucae, x.want, x.hasAdp ? 'มี' : 'ขาด', x.hasWalkin ? 'มี' : '', stText(x)].map(q).join(','));
    });
    var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'er_ucae_' + $('#dFrom').value + '_' + $('#dTo').value + '.csv';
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
      ' · ตรวจ ' + lr.scanned + ' vn · ทำ ' + (lr.done || 0) + ' vn (UC/AE A ' + (lr.setA || 0) + ', E ' + (lr.setE || 0) +
      ' · เพิ่ม ER-EXT ' + (lr.addedAdp || 0) + ' · ลบ WALKIN ' + (lr.removedWalkin || 0) + ') · บันทึก log ' + lr.logged + ' · ผิดพลาด ' + lr.errors +
      ' · ค้างอีก ' + lr.remain + ' · ใช้เวลา ' + (lr.elapsedMs / 1000).toFixed(1) + ' วินาที';
  }

  var timesLoaded = false;
  async function loadSetting() {
    try {
      var r = await API.guarded('er.get', {});
      var st = r.status || {};
      $('#caEnabled').checked = !!st.enabled;
      if (!$('#caFrom').value) $('#caFrom').value = st.fromDate || ymd(new Date());
      // โหลดเวลาครั้งแรกครั้งเดียว ไม่ทับค่าที่ผู้ใช้กำลังแก้อยู่ตอนรีเฟรชอัตโนมัติ
      if (!timesLoaded) { setTimes(st.times || DEFAULTS); timesLoaded = true; }
      $('#caOfficer').value = st.officerId ? 'officer_id ' + st.officerId : ((API.user() || {}).name || 'จะใช้ผู้ใช้ที่กดบันทึก');
      $('#caPending').value = r.pendingAuto == null ? '—' : r.pendingAuto + ' vn';
      var b = $('#caBadge');
      if (st.busy) { b.className = 'badge warn'; b.textContent = 'กำลังทำงาน…'; }
      else if (st.enabled) { b.className = 'badge on'; b.textContent = 'ตรวจทุก ' + st.checkEveryMin + ' นาที'; }
      else { b.className = 'badge off'; b.textContent = 'ปิดอยู่'; }
      $('#caSchedule').textContent = (st.enabled
        ? 'เปิดอยู่ · ตรวจทุก ' + st.checkEveryMin + ' นาที เฉพาะ visit ตั้งแต่วันที่ ' + st.fromDate +
          (st.nextCheckAt ? ' · ตรวจรอบถัดไป ' + st.nextCheckAt : '')
        : 'ปิดอยู่ · กดทำเองได้ด้วยปุ่ม "เพิ่มเฉพาะช่วงวันที่ที่เลือก"') +
        ' · เวลาที่ใช้อยู่ ' + timesText(st.times || DEFAULTS);
      paintLastRun(st.lastRun);
    } catch (e) {
      $('#caPending').value = 'อ่านสถานะไม่ได้';
    }
  }

  function checkTimes(t) {
    var groups = [['wd', 'จันทร์-ศุกร์'], ['we1', 'เสาร์-อาทิตย์ รอบที่ 1'], ['we2', 'เสาร์-อาทิตย์ รอบที่ 2']];
    for (var i = 0; i < groups.length; i++) {
      var a = t[groups[i][0] + 'From'], b = t[groups[i][0] + 'To'];
      if (!/^\d\d:\d\d$/.test(a) || !/^\d\d:\d\d$/.test(b)) return 'กรุณาระบุเวลา ' + groups[i][1] + ' ให้ครบ';
      if (a > b) return 'เวลาเริ่มของ ' + groups[i][1] + ' ต้องไม่เกินเวลาสิ้นสุด';
    }
    return '';
  }

  $('#btnSave').addEventListener('click', async function () {
    var on = $('#caEnabled').checked;
    var from = $('#caFrom').value;
    var times = getTimes();
    var bad = checkTimes(times);
    if (bad) { say('warn', bad); return; }
    if (on && !from) { say('warn', 'กรุณาเลือกวันที่เริ่มดีดอัตโนมัติ'); return; }
    if (on && !confirm('เปิดแล้วระบบจะตรวจทุก 1 นาที และเขียนลงฐานข้อมูลจริงโดยไม่ถามซ้ำ' +
        '\n- ใส่ visit_pttype.nhso_ucae_type_code (A/E) ที่ยังว่าง' +
        '\n- เพิ่ม ADP ER-EXT ลง opitemrece ถ้ายังไม่มี' +
        '\n- ลบ ADP WALKIN ออกจาก opitemrece ถ้ามี' +
        '\nเฉพาะสิทธิ UCS/WEL pt_priority 4-5 เวลา ' + timesText(times) + '\nvisit ตั้งแต่วันที่ ' + from + ' เป็นต้นไป\n\nยืนยันเปิดใช้งาน')) return;
    UI.busy(this, true, 'กำลังบันทึก…');
    try {
      var r = await API.guarded('er.save', { enabled: on, fromDate: from, times: times });
      say(r.ok ? 'ok' : 'warn', r.message);
      if (r.ok) { timesLoaded = false; await Promise.all([loadSetting(), load()]); }
    } catch (e) { say('error', e.message); }
    finally { UI.busy(this, false); }
  });

  $('#btnRun').addEventListener('click', async function () {
    var from = $('#dFrom').value, to = $('#dTo').value;
    if (!from || !to) { say('warn', 'กรุณาเลือกช่วงวันที่ในทะเบียนด้านล่างให้ครบ'); return; }
    if (!confirm('ยืนยันทำงานกับ visit สิทธิ UCS/WEL pt_priority 4-5 ในช่วงเวลา ER คุณภาพ (เวลาตามที่บันทึกไว้)' +
        '\nช่วงวันที่ ' + from + ' ถึง ' + to +
        '\n- ใส่ UC/AE (A/E) ที่ยังว่าง\n- เพิ่ม ADP ER-EXT ถ้ายังไม่มี\n- ลบ ADP WALKIN ถ้ามี' +
        '\n\nข้อมูลจะถูกเขียนลงฐานข้อมูลจริง ย้อนกลับเองไม่ได้')) return;
    var btn = this;
    UI.busy(btn, true, 'กำลังทำงาน…');
    try {
      var r = await API.guarded('er.run', { from: from, to: to });
      var s = r.summary || {};
      if (!r.ok) say('error', r.message || 'ทำงานไม่สำเร็จ');
      else say('ok', 'เสร็จ · ทำ ' + s.done + ' vn (UC/AE A ' + s.setA + ', E ' + s.setE + ' · เพิ่ม ER-EXT ' + s.addedAdp + ' · ลบ WALKIN ' + s.removedWalkin +
        ') จากที่ตรวจ ' + s.scanned + ' vn · ผิดพลาด ' + s.errors + ' · ค้างอีก ' + s.remain);
      paintLastRun(s);
      await Promise.all([load(), loadSetting()]);
    } catch (e) { say('error', e.message); }
    finally { UI.busy(btn, false); }
  });

  setInterval(function () { if (!document.hidden) { load(); loadSetting(); } }, 60 * 1000);

  load();
  loadSetting();
})();
