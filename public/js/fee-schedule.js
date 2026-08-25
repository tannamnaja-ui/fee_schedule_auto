/* กล่องที่ 1 · รายการตัวเลือก fee_schedule ที่ผูกกับห้องตรวจ */
(function () {
  'use strict';
  if (!UI.requireLogin()) return;

  var $ = UI.$;
  var say = SHELL.say;
  var meta = null;
  var editBindId = 0;

  SHELL.initHeader();

  // ---------------------------------------------------------------- เริ่มทำงาน
  (async function boot() {
    try {
      var m = await API.guarded('meta.discover', {});
      meta = m.meta;
    } catch (e) {
      say('error', 'อ่านโครงสร้างฐานข้อมูลไม่สำเร็จ: ' + e.message);
      return;
    }

    var warn = [];
    if (!meta.fee) warn.push('ไม่พบตารางรายการ fee_schedule');
    if (!meta.room) warn.push('ไม่พบตารางห้องตรวจ');
    if (warn.length) {
      UI.alertBox($('#msg'), 'warn', 'ข้อควรทราบ: ' + warn.join(' · ') +
        ' — กดปุ่ม "แหล่งข้อมูล" มุมขวาบนเพื่อผูกตารางเอง');
    }

    fillMappingForm();
    await loadRefs();
    await loadBinds();
  })();

  async function loadRefs() {
    SHELL.resetRefs();
    var refs = await SHELL.loadRefs();
    $('#bindSource').textContent = refs.feeSource
      ? 'อ่านรายการจากตาราง ' + refs.feeSource + ' · ' + refs.fee.length + ' รายการ'
      : (refs.feeMessage || 'กำหนดว่า fee_schedule ใดใช้กับห้องตรวจใด');
    SHELL.fillSelect('#bindFs', refs.fee, '— เลือก fee_schedule —');
    SHELL.fillSelect('#bindRoom', refs.room, '— เลือกห้องตรวจ —');
  }

  // ---------------------------------------------------------------- แผงผูกแหล่งข้อมูลเอง
  var tablesLoaded = false;

  function fillMappingForm() {
    var m = (meta && meta.mapping) || {};
    $('#mapFeeTable').value = (m.fee && m.fee.table) || '';
    $('#mapRoomTable').value = (m.room && m.room.table) || '';
    $('#mapItemTable').value = (m.item && m.item.table) || '';
    $('#mapFeeTable').placeholder = meta.fee ? 'ระบบเดาให้: ' + meta.fee.table : 'ระบบเดาให้';
    $('#mapRoomTable').placeholder = meta.room ? 'ระบบเดาให้: ' + meta.room.table : 'ระบบเดาให้';
    $('#mapItemTable').placeholder = meta.item ? 'ระบบเดาให้: ' + meta.item.table : 'ระบบเดาให้';
    if (m.fee && m.fee.table) syncMapCols('fee');
    if (m.room && m.room.table) syncMapCols('room');
    if (m.item && m.item.table) syncMapCols('item');
  }

  async function ensureTableList() {
    if (tablesLoaded) return;
    try {
      var r = await API.guarded('meta.tables', {});
      $('#tableList').innerHTML = (r.tables || []).map(function (t) {
        return '<option value="' + UI.esc(t) + '"></option>';
      }).join('');
      tablesLoaded = true;
    } catch (e) { /* พิมพ์ชื่อตารางเองก็ได้ */ }
  }

  /** เติมรายการคอลัมน์ของตารางที่ผู้ใช้ระบุ ลงในกล่องเลือกคอลัมน์ */
  async function syncMapCols(kind) {
    var cap = kind.charAt(0).toUpperCase() + kind.slice(1);
    var table = $('#map' + cap + 'Table').value.trim();
    var targets = kind === 'item'
      ? ['#mapItemId', '#mapItemName', '#mapItemPrice']
      : ['#map' + cap + 'Id', '#map' + cap + 'Name'];
    if (!table) {
      targets.forEach(function (t) { $(t).innerHTML = '<option value="">อัตโนมัติ</option>'; });
      return;
    }
    var cols = [];
    try {
      var r = await API.guarded('meta.columns', { table: table });
      cols = (r.columns || []).map(function (c) { return c.name; });
    } catch (e) { /* ตารางไม่มีจริง */ }
    var opts = '<option value="">อัตโนมัติ</option>' + cols.map(function (c) {
      return '<option value="' + UI.esc(c) + '">' + UI.esc(c) + '</option>';
    }).join('');
    var saved = ((meta && meta.mapping) || {})[kind] || {};
    targets.forEach(function (t) {
      var keep = $(t).value;
      $(t).innerHTML = opts;
      var want = keep ||
        (t.indexOf('Price') > 0 ? saved.priceCol : t.indexOf('Id') > 0 ? saved.idCol : saved.nameCol);
      if (want && cols.indexOf(want) >= 0) $(t).value = want;
    });
  }

  ['fee', 'room', 'item'].forEach(function (kind) {
    var cap = kind.charAt(0).toUpperCase() + kind.slice(1);
    $('#map' + cap + 'Table').addEventListener('change', function () { syncMapCols(kind); });
  });

  $('#btnMapping').addEventListener('click', async function () {
    var panel = $('#mappingPanel');
    var open = panel.style.display === 'none';
    panel.style.display = open ? '' : 'none';
    if (open) await ensureTableList();
  });

  $('#btnMappingClose').addEventListener('click', function () {
    $('#mappingPanel').style.display = 'none';
  });

  $('#btnMappingSave').addEventListener('click', async function () {
    UI.busy(this, true, 'กำลังบันทึก…');
    try {
      var r = await API.guarded('mapping.save', {
        fee:  { table: $('#mapFeeTable').value.trim(),  idCol: $('#mapFeeId').value,  nameCol: $('#mapFeeName').value },
        room: { table: $('#mapRoomTable').value.trim(), idCol: $('#mapRoomId').value, nameCol: $('#mapRoomName').value },
        item: { table: $('#mapItemTable').value.trim(), idCol: $('#mapItemId').value, nameCol: $('#mapItemName').value, priceCol: $('#mapItemPrice').value }
      });
      if (!r.ok) { say('warn', r.message); return; }
      meta = r.meta;
      say('ok', r.message);
      await loadRefs();
      await loadBinds();
    } catch (e) {
      say('error', e.message);
    } finally {
      UI.busy(this, false);
    }
  });

  // ---------------------------------------------------------------- รายการที่ผูกไว้
  async function loadBinds() {
    var body = $('#bindRows');
    try {
      var r = await API.guarded('bind.list', {});
      var rows = r.rows || [];
      $('#bindCount').textContent = rows.length;
      if (!rows.length) {
        body.innerHTML = '<tr><td colspan="5"><div class="empty">ยังไม่มีการผูก fee_schedule กับห้องตรวจ</div></td></tr>';
        body.__rows = [];
        return;
      }
      body.innerHTML = rows.map(function (b) {
        return '<tr>' +
          '<td>' + UI.esc(SHELL.label(b.fee_schedule_id, b.fee_schedule_name || SHELL.feeName(b.fee_schedule_id))) + '</td>' +
          '<td>' + UI.esc(SHELL.label(b.room_code, b.room_name || SHELL.roomName(b.room_code))) + '</td>' +
          '<td>' + UI.esc(b.note || '') + '</td>' +
          '<td><span class="badge ' + (b.active === 'Y' ? 'on' : 'off') + '">' + (b.active === 'Y' ? 'ใช้งาน' : 'ปิด') + '</span></td>' +
          '<td style="white-space:nowrap">' +
            '<button class="btn sm ghost" data-bind-toggle="' + b.id + '">' + (b.active === 'Y' ? 'ปิด' : 'เปิด') + '</button> ' +
            '<button class="btn sm ghost" data-bind-edit="' + b.id + '">แก้ไข</button> ' +
            '<button class="btn sm danger" data-bind-del="' + b.id + '">ลบ</button>' +
          '</td></tr>';
      }).join('');
      body.__rows = rows;
    } catch (e) {
      body.innerHTML = '<tr><td colspan="5"><div class="empty">' + UI.esc(e.message) + '</div></td></tr>';
    }
  }

  $('#btnBindSave').addEventListener('click', async function () {
    var fsId = $('#bindFs').value;
    var room = $('#bindRoom').value;
    if (!fsId || !room) { say('warn', 'กรุณาเลือก fee_schedule และห้องตรวจ'); return; }
    UI.busy(this, true);
    try {
      var r = await API.guarded('bind.save', {
        id: editBindId || 0,
        feeScheduleId: fsId, feeScheduleName: SHELL.feeName(fsId),
        roomCode: room, roomName: SHELL.roomName(room),
        note: $('#bindNote').value.trim(), active: true
      });
      say(r.ok ? 'ok' : 'warn', r.message);
      if (r.ok) { resetBindForm(); await loadBinds(); }
    } catch (e) {
      say('error', e.message);
    } finally {
      UI.busy(this, false);
    }
  });

  function resetBindForm() {
    editBindId = 0;
    $('#bindNote').value = '';
    $('#btnBindSave').innerHTML = '➕ เพิ่มการผูก';
    $('#btnBindReset').style.display = 'none';
  }

  $('#btnBindReset').addEventListener('click', resetBindForm);

  $('#bindRows').addEventListener('click', async function (ev) {
    var t = ev.target;
    var rows = $('#bindRows').__rows || [];
    if (t.dataset.bindDel) {
      if (!confirm('ยืนยันลบรายการนี้')) return;
      try { await API.guarded('bind.delete', { id: Number(t.dataset.bindDel) }); say('ok', 'ลบรายการเรียบร้อย'); await loadBinds(); }
      catch (e) { say('error', e.message); }
    } else if (t.dataset.bindEdit) {
      var b = rows.find(function (x) { return String(x.id) === t.dataset.bindEdit; });
      if (!b) return;
      editBindId = b.id;
      $('#bindFs').value = b.fee_schedule_id;
      $('#bindRoom').value = b.room_code;
      $('#bindNote').value = b.note || '';
      $('#btnBindSave').innerHTML = '💾 บันทึกการแก้ไข';
      $('#btnBindReset').style.display = '';
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (t.dataset.bindToggle) {
      var c = rows.find(function (x) { return String(x.id) === t.dataset.bindToggle; });
      if (!c) return;
      try {
        await API.guarded('bind.save', {
          id: c.id, feeScheduleId: c.fee_schedule_id, feeScheduleName: c.fee_schedule_name,
          roomCode: c.room_code, roomName: c.room_name, note: c.note,
          active: c.active !== 'Y'
        });
        await loadBinds();
      } catch (e) { say('error', e.message); }
    }
  });
})();
