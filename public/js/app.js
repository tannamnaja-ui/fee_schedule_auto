(function () {
  'use strict';
  if (!UI.requireLogin()) return;

  var $ = UI.$;
  var msg = $('#msg');
  var meta = null;
  var feeList = [];
  var roomList = [];
  var itemMap = {};
  var editBindId = 0;
  var editRuleId = 0;

  function say(kind, text) {
    UI.alertBox(msg, kind, text);
    if (kind === 'ok') setTimeout(function () { UI.alertBox(msg, '', ''); }, 3500);
  }

  function fill(sel, rows, placeholder, valueKey, labelFn) {
    var el = $(sel);
    var keep = el.value;
    var html = placeholder ? '<option value="">' + UI.esc(placeholder) + '</option>' : '';
    rows.forEach(function (r) {
      html += '<option value="' + UI.esc(r[valueKey]) + '">' + UI.esc(labelFn(r)) + '</option>';
    });
    el.innerHTML = html;
    if (keep) el.value = keep;
  }

  function feeName(id) {
    var hit = feeList.find(function (f) { return String(f.id) === String(id); });
    return hit ? hit.name : '';
  }

  function roomName(code) {
    var hit = roomList.find(function (r) { return String(r.id) === String(code); });
    return hit ? hit.name : '';
  }

  function label(id, name) {
    return name ? id + ' · ' + name : String(id);
  }

  // ---------------------------------------------------------------- ส่วนหัว
  var u = API.user() || {};
  $('#whoName').textContent = u.name || u.loginName || 'ผู้ใช้งาน';
  $('#avatar').textContent = (u.name || u.loginName || '?').trim().charAt(0);

  API.call('boot', {}).then(function (b) {
    $('#hospLine').textContent = b.hospitalName
      ? b.hospitalName + ' (' + b.hospitalCode + ')'
      : (b.hospitalCode ? 'รหัสสถานพยาบาล ' + b.hospitalCode : ' ');
  }).catch(function () {});

  $('#btnLogout').addEventListener('click', function () {
    API.call('auth.logout', {}).catch(function () {}).then(function () {
      API.setSid(''); API.setUser(null); location.href = '/';
    });
  });

  // ---------------------------------------------------------------- โหลดข้อมูลตั้งต้น
  async function boot() {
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
    if (!meta.item) warn.push('ไม่พบตารางค่าบริการ');
    if (!meta.hasOpitemrece) warn.push('ไม่พบตาราง opitemrece');
    if (warn.length) {
      UI.alertBox(msg, 'warn', 'ข้อควรทราบ: ' + warn.join(' · ') +
        ' — กดปุ่ม "แหล่งข้อมูล" ในกล่องซ้ายเพื่อผูกตารางเอง');
    }

    fillMappingForm();
    await Promise.all([loadFee(), loadRoom()]);
    await loadSources();
    await Promise.all([loadBinds(), loadRules(), loadEngine(), loadLog()]);
  }

  async function loadFee() {
    var r = await API.guarded('fs.list', {});
    feeList = r.rows || [];
    $('#bindSource').textContent = r.source
      ? 'อ่านรายการจากตาราง ' + r.source + ' · ' + feeList.length + ' รายการ'
      : (r.message || 'กำหนดว่า fee_schedule ใดใช้กับห้องตรวจใด');
    fill('#bindFs', feeList, '— เลือก fee_schedule —', 'id', function (f) { return label(f.id, f.name); });
    fill('#ruleFs', feeList, '— เลือก fee_schedule —', 'id', function (f) { return label(f.id, f.name); });
  }

  async function loadRoom() {
    var r = await API.guarded('room.list', {});
    roomList = r.rows || [];
    fill('#bindRoom', roomList, '— เลือกห้องตรวจ —', 'id', function (x) { return label(x.id, x.name); });
    fill('#ruleRoom', roomList, 'ทุกห้องตรวจ', 'id', function (x) { return label(x.id, x.name); });
  }

  // ---------------------------------------------------------------- แผงผูกแหล่งข้อมูลเอง
  var tablesLoaded = false;

  function fillMappingForm() {
    var m = (meta && meta.mapping) || {};
    $('#mapFeeTable').value = (m.fee && m.fee.table) || (meta.fee && !meta.fee.custom ? '' : '');
    $('#mapRoomTable').value = (m.room && m.room.table) || '';
    $('#mapItemTable').value = (m.item && m.item.table) || '';
    // ถ้ายังไม่เคยผูกเอง ให้โชว์ค่าที่ระบบเดาได้เป็น placeholder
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
    } catch (e) { /* เลือกเองด้วยการพิมพ์ก็ได้ */ }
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
    var m = (meta && meta.mapping) || {};
    var saved = m[kind] || {};
    targets.forEach(function (t) {
      var keep = $(t).value;
      $(t).innerHTML = opts;
      var want = keep ||
        (t.indexOf('Id') > 0 ? saved.idCol : t.indexOf('Price') > 0 ? saved.priceCol : saved.nameCol);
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
      await Promise.all([loadFee(), loadRoom()]);
      await Promise.all([loadBinds(), loadRules()]);
    } catch (e) {
      say('error', e.message);
    } finally {
      UI.busy(this, false);
    }
  });

  // ---------------------------------------------------------------- กล่องที่ 1
  async function loadBinds() {
    var body = $('#bindRows');
    try {
      var r = await API.guarded('bind.list', {});
      var rows = r.rows || [];
      $('#bindCount').textContent = rows.length;
      if (!rows.length) {
        body.innerHTML = '<tr><td colspan="4"><div class="empty">ยังไม่มีการผูก fee_schedule กับห้องตรวจ</div></td></tr>';
        return;
      }
      body.innerHTML = rows.map(function (b) {
        return '<tr>' +
          '<td>' + UI.esc(label(b.fee_schedule_id, b.fee_schedule_name || feeName(b.fee_schedule_id))) + '</td>' +
          '<td>' + UI.esc(label(b.room_code, b.room_name || roomName(b.room_code))) + '</td>' +
          '<td><span class="badge ' + (b.active === 'Y' ? 'on' : 'off') + '">' + (b.active === 'Y' ? 'ใช้งาน' : 'ปิด') + '</span></td>' +
          '<td style="white-space:nowrap">' +
            '<button class="btn sm ghost" data-bind-toggle="' + b.id + '">' + (b.active === 'Y' ? 'ปิด' : 'เปิด') + '</button> ' +
            '<button class="btn sm ghost" data-bind-edit="' + b.id + '">แก้ไข</button> ' +
            '<button class="btn sm danger" data-bind-del="' + b.id + '">ลบ</button>' +
          '</td></tr>';
      }).join('');
      body.__rows = rows;
    } catch (e) {
      body.innerHTML = '<tr><td colspan="4"><div class="empty">' + UI.esc(e.message) + '</div></td></tr>';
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
        feeScheduleId: fsId, feeScheduleName: feeName(fsId),
        roomCode: room, roomName: roomName(room),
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

  // ---------------------------------------------------------------- กล่องที่ 2
  var sourceList = [];

  async function loadSources() {
    var el = $('#engSource');
    try {
      var r = await API.guarded('meta.sources', {});
      sourceList = r.sources || [];
    } catch (e) {
      sourceList = [];
    }
    if (!sourceList.length) {
      el.innerHTML = '<option value="">— ไม่พบคอลัมน์ที่น่าจะเป็น fee_schedule —</option>';
      return;
    }
    el.innerHTML = '<option value="">— เลือกแหล่งข้อมูล —</option>' + sourceList.map(function (c) {
      var v = c.table + '.' + c.column;
      return '<option value="' + UI.esc(v) + '">' + UI.esc(v) + '</option>';
    }).join('');
  }

  async function loadSourceColumns(table) {
    var dateSel = $('#engDateCol'), roomSel = $('#engRoomCol'), vnSel = $('#engVnCol');
    if (!table) {
      dateSel.innerHTML = '<option value="">— ไม่กรองวันที่ —</option>';
      roomSel.innerHTML = '<option value="">— ไม่ใช้ —</option>';
      vnSel.innerHTML = '<option value="vn">vn</option>';
      return;
    }
    var r = await API.guarded('meta.columns', { table: table });
    var cols = (r.columns || []).map(function (c) { return c.name; });
    dateSel.innerHTML = '<option value="">— ไม่กรองวันที่ —</option>' +
      cols.map(function (c) { return '<option value="' + UI.esc(c) + '">' + UI.esc(c) + '</option>'; }).join('');
    roomSel.innerHTML = '<option value="">— ไม่ใช้ —</option>' +
      cols.map(function (c) { return '<option value="' + UI.esc(c) + '">' + UI.esc(c) + '</option>'; }).join('');
    vnSel.innerHTML = cols.map(function (c) { return '<option value="' + UI.esc(c) + '">' + UI.esc(c) + '</option>'; }).join('');
    // เดาค่าเริ่มต้นให้
    if (cols.indexOf('vstdate') >= 0) dateSel.value = 'vstdate';
    if (cols.indexOf('spclty') >= 0) roomSel.value = 'spclty';
    if (cols.indexOf('vn') >= 0) vnSel.value = 'vn';
  }

  $('#engSource').addEventListener('change', async function () {
    var v = this.value;
    await loadSourceColumns(v ? v.split('.')[0] : '');
  });

  async function loadEngine() {
    var r = await API.guarded('engine.get', {});
    var s = r.status || {};
    $('#engEnabled').checked = !!s.enabled;
    $('#engDryRun').checked = s.dryRun !== false;
    $('#engInterval').value = s.intervalSec || 60;
    var src = s.source || {};
    if (src.table && src.feeCol) {
      var v = src.table + '.' + src.feeCol;
      if (!Array.prototype.some.call($('#engSource').options, function (o) { return o.value === v; })) {
        $('#engSource').insertAdjacentHTML('beforeend', '<option value="' + UI.esc(v) + '">' + UI.esc(v) + '</option>');
      }
      $('#engSource').value = v;
      await loadSourceColumns(src.table);
      if (src.dateCol) $('#engDateCol').value = src.dateCol;
      if (src.roomCol) $('#engRoomCol').value = src.roomCol;
      if (src.vnCol) $('#engVnCol').value = src.vnCol;
    }
    paintEngineBadge(s);
    if (s.lastRun) showLastRun(s.lastRun);
  }

  function paintEngineBadge(s) {
    var el = $('#engineBadge');
    if (!s.enabled) { el.className = 'badge off'; el.textContent = 'ปิดอยู่'; return; }
    if (s.dryRun) { el.className = 'badge warn'; el.textContent = 'ทำงาน (โหมดทดลอง)'; return; }
    el.className = 'badge on';
    el.textContent = 'ทำงานอยู่';
  }

  function showLastRun(lr) {
    var s = lr.summary || {};
    if (s.error) {
      $('#lastRunLine').textContent = 'รอบล่าสุด ' + lr.at + ' · ผิดพลาด: ' + s.error;
      return;
    }
    $('#lastRunLine').textContent = 'รอบล่าสุด ' + lr.at +
      ' · ตรวจ ' + (s.scanned || 0) + ' visit · เข้าเงื่อนไข ' + (s.matched || 0) +
      ' · เพิ่ม ' + (s.inserted || 0) + ' · ข้าม ' + (s.skipped || 0) + ' · ผิดพลาด ' + (s.errors || 0);
  }

  $('#btnEngSave').addEventListener('click', async function () {
    var v = $('#engSource').value;
    if ($('#engEnabled').checked && !v) { say('warn', 'กรุณาเลือกแหล่งข้อมูล fee_schedule ก่อนเปิดใช้งาน'); return; }
    var parts = v ? v.split('.') : ['', ''];
    UI.busy(this, true, 'กำลังบันทึก…');
    try {
      var r = await API.guarded('engine.save', {
        enabled: $('#engEnabled').checked,
        dryRun: $('#engDryRun').checked,
        intervalSec: Number($('#engInterval').value) || 60,
        source: {
          table: parts[0], feeCol: parts.slice(1).join('.'),
          vnCol: $('#engVnCol').value, hnCol: 'hn',
          dateCol: $('#engDateCol').value, roomCol: $('#engRoomCol').value
        }
      });
      say(r.ok ? 'ok' : 'warn', r.message);
      paintEngineBadge(r.status || {});
    } catch (e) {
      say('error', e.message);
    } finally {
      UI.busy(this, false);
    }
  });

  $('#btnRunNow').addEventListener('click', async function () {
    UI.busy(this, true, 'กำลังประมวลผล…');
    try {
      var r = await API.guarded('engine.run', {});
      var s = r.summary || {};
      showLastRun({ at: 'เมื่อสักครู่', summary: s });
      say('ok', 'ประมวลผลเสร็จ · ตรวจ ' + (s.scanned || 0) + ' visit · เพิ่ม ' + (s.inserted || 0) +
        ' · ข้าม ' + (s.skipped || 0) + ' · ผิดพลาด ' + (s.errors || 0) +
        (s.dryRun ? ' (โหมดทดลอง ยังไม่บันทึกจริง)' : ''));
      await loadLog();
    } catch (e) {
      say('error', e.message);
    } finally {
      UI.busy(this, false);
    }
  });

  // ---------------------------------------------------------------- กฎการดีดค่าบริการ
  var itemTimer = null;
  $('#ruleItem').addEventListener('input', function () {
    var kw = this.value.trim();
    clearTimeout(itemTimer);
    if (kw.length < 2) return;
    itemTimer = setTimeout(async function () {
      try {
        var r = await API.guarded('item.search', { keyword: kw });
        var rows = (r.rows || []).slice(0, 60);
        itemMap = {};
        $('#itemList').innerHTML = rows.map(function (it) {
          var v = it.icode + ' · ' + it.name;
          itemMap[v] = it;
          return '<option value="' + UI.esc(v) + '"></option>';
        }).join('');
      } catch (e) { /* ค้นไม่ได้ก็ปล่อยให้พิมพ์รหัสเอง */ }
    }, 280);
  });

  async function loadRules() {
    var body = $('#ruleRows');
    try {
      var r = await API.guarded('rule.list', {});
      var rows = r.rows || [];
      $('#ruleCount').textContent = rows.length;
      if (!rows.length) {
        body.innerHTML = '<tr><td colspan="5"><div class="empty">ยังไม่มีกฎการดีดค่าบริการ</div></td></tr>';
        return;
      }
      body.innerHTML = rows.map(function (x) {
        return '<tr>' +
          '<td>' + UI.esc(label(x.fee_schedule_id, feeName(x.fee_schedule_id))) + '</td>' +
          '<td>' + UI.esc(x.room_code ? label(x.room_code, roomName(x.room_code)) : 'ทุกห้อง') + '</td>' +
          '<td><span class="mono">' + UI.esc(x.icode) + '</span> ' + UI.esc(x.item_name || '') + '</td>' +
          '<td>' + UI.esc(x.qty) + '</td>' +
          '<td style="white-space:nowrap">' +
            '<button class="btn sm ghost" data-rule-toggle="' + x.id + '">' + (x.active === 'Y' ? 'ปิด' : 'เปิด') + '</button> ' +
            '<button class="btn sm ghost" data-rule-edit="' + x.id + '">แก้ไข</button> ' +
            '<button class="btn sm danger" data-rule-del="' + x.id + '">ลบ</button>' +
          '</td></tr>';
      }).join('');
      body.__rows = rows;
    } catch (e) {
      body.innerHTML = '<tr><td colspan="5"><div class="empty">' + UI.esc(e.message) + '</div></td></tr>';
    }
  }

  function parseItem() {
    var raw = $('#ruleItem').value.trim();
    if (!raw) return null;
    if (itemMap[raw]) return { icode: itemMap[raw].icode, name: itemMap[raw].name, price: itemMap[raw].unitprice || 0 };
    var i = raw.indexOf(' · ');
    if (i > 0) return { icode: raw.slice(0, i).trim(), name: raw.slice(i + 3).trim(), price: 0 };
    return { icode: raw, name: '', price: 0 };
  }

  $('#btnRuleSave').addEventListener('click', async function () {
    var fsId = $('#ruleFs').value;
    var item = parseItem();
    if (!fsId) { say('warn', 'กรุณาเลือก fee_schedule'); return; }
    if (!item) { say('warn', 'กรุณาระบุรายการค่าบริการ'); return; }
    UI.busy(this, true);
    try {
      var r = await API.guarded('rule.save', {
        id: editRuleId || 0,
        feeScheduleId: fsId,
        roomCode: $('#ruleRoom').value,
        icode: item.icode,
        itemName: item.name,
        qty: Number($('#ruleQty').value) || 1,
        unitprice: item.price || 0,
        active: true
      });
      say(r.ok ? 'ok' : 'warn', r.message);
      if (r.ok) { resetRuleForm(); await loadRules(); }
    } catch (e) {
      say('error', e.message);
    } finally {
      UI.busy(this, false);
    }
  });

  function resetRuleForm() {
    editRuleId = 0;
    $('#ruleItem').value = '';
    $('#ruleQty').value = 1;
    $('#btnRuleSave').innerHTML = '➕ เพิ่มกฎ';
    $('#btnRuleReset').style.display = 'none';
  }

  $('#btnRuleReset').addEventListener('click', resetRuleForm);

  $('#ruleRows').addEventListener('click', async function (ev) {
    var t = ev.target;
    var rows = $('#ruleRows').__rows || [];
    if (t.dataset.ruleDel) {
      if (!confirm('ยืนยันลบกฎนี้')) return;
      try { await API.guarded('rule.delete', { id: Number(t.dataset.ruleDel) }); say('ok', 'ลบกฎเรียบร้อย'); await loadRules(); }
      catch (e) { say('error', e.message); }
    } else if (t.dataset.ruleEdit) {
      var x = rows.find(function (r) { return String(r.id) === t.dataset.ruleEdit; });
      if (!x) return;
      editRuleId = x.id;
      $('#ruleFs').value = x.fee_schedule_id;
      $('#ruleRoom').value = x.room_code || '';
      $('#ruleItem').value = x.icode + (x.item_name ? ' · ' + x.item_name : '');
      $('#ruleQty').value = x.qty;
      $('#btnRuleSave').innerHTML = '💾 บันทึกการแก้ไข';
      $('#btnRuleReset').style.display = '';
    } else if (t.dataset.ruleToggle) {
      var y = rows.find(function (r) { return String(r.id) === t.dataset.ruleToggle; });
      if (!y) return;
      try {
        await API.guarded('rule.save', {
          id: y.id, feeScheduleId: y.fee_schedule_id, roomCode: y.room_code,
          icode: y.icode, itemName: y.item_name, qty: y.qty, unitprice: y.unitprice,
          active: y.active !== 'Y'
        });
        await loadRules();
      } catch (e) { say('error', e.message); }
    }
  });

  // ---------------------------------------------------------------- ประวัติ
  async function loadLog() {
    var body = $('#logRows');
    try {
      var r = await API.guarded('engine.log', { limit: 150 });
      var rows = r.rows || [];
      if (!rows.length) {
        body.innerHTML = '<tr><td colspan="8"><div class="empty">ยังไม่มีประวัติ</div></td></tr>';
        return;
      }
      var cls = { insert: 'on', skip: 'off', dryrun: 'warn', error: 'err' };
      var text = { insert: 'เพิ่มแล้ว', skip: 'ข้าม', dryrun: 'ทดลอง', error: 'ผิดพลาด' };
      body.innerHTML = rows.map(function (l) {
        return '<tr>' +
          '<td class="mono">' + UI.esc(l.log_time) + '</td>' +
          '<td class="mono">' + UI.esc(l.vn) + '</td>' +
          '<td class="mono">' + UI.esc(l.hn) + '</td>' +
          '<td>' + UI.esc(l.fee_schedule_id) + '</td>' +
          '<td class="mono">' + UI.esc(l.icode) + '</td>' +
          '<td>' + UI.esc(l.qty) + '</td>' +
          '<td><span class="badge ' + (cls[l.status] || 'off') + '">' + UI.esc(text[l.status] || l.status) + '</span></td>' +
          '<td>' + UI.esc(l.message) + '</td>' +
          '</tr>';
      }).join('');
    } catch (e) {
      body.innerHTML = '<tr><td colspan="8"><div class="empty">' + UI.esc(e.message) + '</div></td></tr>';
    }
  }

  $('#btnLogReload').addEventListener('click', function () { loadLog(); });

  $('#btnLogClear').addEventListener('click', async function () {
    if (!confirm('ยืนยันล้างประวัติทั้งหมด')) return;
    try { await API.guarded('engine.clearLog', {}); say('ok', 'ล้างประวัติเรียบร้อย'); await loadLog(); }
    catch (e) { say('error', e.message); }
  });

  boot();
})();
