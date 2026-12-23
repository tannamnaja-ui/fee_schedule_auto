/* เงื่อนไขการดีดของแต่ละกล่อง (ชุดเดียว ใช้ทั้งหน้าหลักและหน้าย่อย)
   ปุ่มที่มี class="about-btn" data-about="<key>" จะเปิดป๊อปอัปของกล่องนั้น */
(function () {
  'use strict';
  var ABOUT = {
  "ksk": {
    "title": "🧾 รายการตัวเลือก fee_schedule ที่ผูกกับห้องตรวจ",
    "html": "<p class=\"about-tag off\">ไม่มีการดีดอัตโนมัติ · ดูอย่างเดียว</p>\n<ul>\n<li>อ่านจากตาราง <code>depcode_fee_schedule</code> ของ HOSxP ว่าห้องตรวจไหนผูกกับชนิด fee_schedule อะไร</li>\n<li>แสดงรหัสห้องตรวจ ชื่อห้อง รหัสและชื่อชนิด fee_schedule และ <code>adp_code</code></li>\n<li>ไม่มีการแก้ไขหรือเขียนอะไรลงฐาน · ค้นหาเฉพาะห้องได้ และ Export Excel ได้</li>\n<li>ตัวดีดของกล่องอื่น<b>ไม่ได้</b>ใช้การผูกห้องนี้เป็นเงื่อนไข</li>\n</ul>"
  },
  "adp": {
    "title": "📋 ทะเบียนผู้ได้รับ fee_schedule · ดีดค่าใช้จ่าย ADP",
    "html": "<p class=\"about-tag\">อัตโนมัติทุก 3 นาที (เมื่อเปิดสวิตช์) · ไม่จำกัดวันที่</p>\n<h4>เงื่อนไขที่จะถูกดีด</h4>\n<ul>\n<li>แถวใน <code>ovst_fee_schedule</code> ที่ <code>auto_opi_guid_1</code> ยังว่าง (ยังไม่เคยดีด)</li>\n<li>ชนิด fee_schedule นั้นมี <code>adp_code</code> ใน <code>nhso_fee_schedule_type</code></li>\n<li>มี <code>nondrugitems</code> ที่ <code>nhso_adp_code</code> ตรงกับ adp_code และเปิดใช้งาน (<code>istatus = 'Y'</code>)</li>\n<li>ไม่ดูห้องตรวจ: เลือก fee_schedule จากห้องไหนก็ดีด</li>\n</ul>\n<h4>สิ่งที่ระบบทำ</h4>\n<ul>\n<li>เพิ่มทุก nondrugitems ที่ผูกกับ adp_code ลง <code>opitemrece</code> จำนวน 1 ราคาตาม nondrugitems (<code>sp_use = ADD_fs</code>)</li>\n<li>ถ้า vn นั้นมี icode นั้นอยู่แล้ว ไม่เพิ่มซ้ำ แต่ผูก guid กับแถวเดิม</li>\n<li>เขียน hos_guid กลับที่ <code>auto_opi_guid_1</code> / <code>auto_opi_guid_2</code> และบันทึก <code>officer_activity_log</code></li>\n</ul>\n<h4>ปุ่มกดเอง</h4>\n<ul>\n<li><b>ดีดทั้งหมดที่ค้าง</b>: เงื่อนไขเดียวกับรอบอัตโนมัติ</li>\n<li><b>ดีดเฉพาะช่วงวันที่ที่เลือก</b>: เงื่อนไขเดียวกันในช่วงวันที่ <b>และ</b>ดีดชนิด 101–108 (ยกเว้น 104) ที่ HOSxP ตรวจไม่ผ่านเพราะ \"ไม่พบรหัสค่าบริการ … ADP Code X\" (เช่น WALKIN) ให้ด้วย · ส่วนนี้<b>ไม่</b>ทำในรอบอัตโนมัติ</li>\n</ul>\n<h4>สถานะในทะเบียน</h4>\n<ul>\n<li><b>ดีดจากโปรแกรม</b>: ชนิด 101–108 ยกเว้น 104 ที่ HOSxP ดีดเอง บอกว่าดีดแล้วหรือยังจาก <code>ovst_fee_schedule_summary.data_ok</code> หรือ guid</li>\n<li><b>รอดีด</b> / <b>เพิ่มค่าใช้จ่าย ADP แล้ว</b> / <b>ไม่มีรายการ ADP ให้ดีด</b> สำหรับชนิดอื่นและ 104</li>\n</ul>"
  },
  "cancer": {
    "title": "🎗️ เพิ่ม ADP CANCER ตามรหัสโรค",
    "html": "<p class=\"about-tag\">อัตโนมัติทุก 1 นาที (เมื่อเปิดสวิตช์) · เฉพาะ visit ตั้งแต่วันที่ที่ตั้งไว้</p>\n<h4>เงื่อนไขที่จะถูกเพิ่ม (ฟิกตายตัว)</h4>\n<ul>\n<li>visit ที่ลงรหัสโรคใน <code>ovstdiag</code> กลุ่ม <b>C00–C979</b> หรือ <b>D45, D471, D472, D473</b> (วินิจฉัยประเภทไหนก็ได้)</li>\n<li>vn นั้นยังไม่มีรายการใดใน <code>opitemrece</code> ที่ <code>nondrugitems.nhso_adp_code = 'CANCER'</code></li>\n<li>ไม่ดูสิทธิ ห้องตรวจ หรือ fee_schedule</li>\n</ul>\n<h4>สิ่งที่ระบบทำ</h4>\n<ul>\n<li>เพิ่ม nondrugitems ที่ <code>nhso_adp_code = 'CANCER'</code> และเปิดใช้งาน 1 รายการต่อ vn ราคาตาม nondrugitems (<code>sp_use = ADD_ca</code>)</li>\n<li>แพทย์ = แพทย์ผู้ลงรหัสโรคมะเร็ง (ถ้าไม่มีใช้แพทย์ของ visit) · ห้อง = <code>ovst.main_dep</code></li>\n<li>บันทึก <code>officer_activity_log</code> และประวัติการเพิ่ม</li>\n<li>vn ที่มี CANCER แล้ว ไม่ว่าจากคีย์มือ ตัวดีด fee_schedule 106 หรือรอบก่อน จะไม่เพิ่มซ้ำ</li>\n</ul>\n<h4>ขอบเขตวันที่</h4>\n<ul>\n<li><b>อัตโนมัติ</b>: เฉพาะ visit ตั้งแต่ \"วันที่เริ่มดีดอัตโนมัติ\" เป็นต้นไป เพราะย้อนหลังมีเป็นหมื่น visit</li>\n<li><b>เพิ่มเฉพาะช่วงวันที่ที่เลือก</b>: กดเองตามช่วงวันที่ในทะเบียน</li>\n</ul>"
  },
  "dent": {
    "title": "🦷 เพิ่ม ADP ทันตกรรมหญิงตั้งครรภ์",
    "html": "<p class=\"about-tag\">อัตโนมัติทุก 1 นาที (เมื่อเปิดสวิตช์) · เฉพาะ visit ตั้งแต่วันที่ที่ตั้งไว้</p>\n<h4>เงื่อนไขที่จะถูกเพิ่ม (ฟิกตายตัว)</h4>\n<ul>\n<li>vn มี ADP <b>30008</b> (ตรวจสุขภาพช่องปาก) หรือ <b>30009</b> (ขัดทำความสะอาดฟัน) อย่างใดอย่างหนึ่งใน <code>opitemrece</code> (ดูจาก <code>nondrugitems.nhso_adp_code</code>) แต่ยังไม่ครบคู่</li>\n<li>สิทธิของ visit เป็น <b>UCS หรือ WEL</b> (<code>pttype.hipdata_code</code>)</li>\n<li>ผู้ป่วยเป็น<b>คนไทย</b> (<code>patient.citizenship = 99</code>)</li>\n</ul>\n<h4>สิ่งที่ระบบทำ</h4>\n<ul>\n<li>เพิ่มตัวที่ขาด: nondrugitems ที่เปิดใช้งานของรหัสนั้น 1 รายการ ราคาตาม nondrugitems (<code>sp_use = ADD_dp</code>)</li>\n<li>แพทย์และห้องใช้ตามแถวของอีกตัวที่มีอยู่แล้วใน vn (ทันตแพทย์คนเดียวกัน) ถ้าไม่มีใช้ของ visit</li>\n<li>บันทึก <code>officer_activity_log</code> และประวัติการเพิ่ม · ครบคู่แล้วไม่เพิ่ม</li>\n</ul>\n<h4>สถานะในทะเบียน</h4>\n<ul>\n<li><b>ครบ 2 ตัว</b> · <b>ขาด 30008 / ขาด 30009</b> (จะเพิ่มให้) · <b>ขาด … ไม่เพิ่มให้</b> พร้อมเหตุผล เช่น สิทธิ SSS หรือไม่ใช่สัญชาติไทย</li>\n</ul>\n<h4>ขอบเขตวันที่</h4>\n<ul>\n<li><b>อัตโนมัติ</b>: เฉพาะ visit ตั้งแต่ \"วันที่เริ่มดีดอัตโนมัติ\" เป็นต้นไป</li>\n<li><b>เพิ่มเฉพาะช่วงวันที่ที่เลือก</b>: กดเองตามช่วงวันที่ในทะเบียน</li>\n</ul>"
  },
  "er": {
    "title": "🚑 เพิ่ม ucae_type_code ของ ER คุณภาพ",
    "html": "<p class=\"about-tag\">อัตโนมัติทุก 1 นาที (เมื่อเปิดสวิตช์) · เฉพาะ visit ตั้งแต่วันที่ที่ตั้งไว้</p>\n<h4>visit ที่เข้าเงื่อนไข</h4>\n<ul>\n<li>มีสิทธิ <b>UCS</b> หรือ <b>WEL</b> ใน <code>visit_pttype</code> (ดูจาก <code>pttype.hipdata_code</code>)</li>\n<li>ระดับความเร่งด่วน <code>ovst.pt_priority</code> เป็น <b>4</b> (Semi-Urgent) หรือ <b>5</b> (Non-Urgent) เท่านั้น</li>\n<li>เวลามารับบริการ (<code>ovst.vsttime</code>) อยู่ในช่วง ER คุณภาพ ตั้งค่าได้ในหน้ากล่อง ค่าเริ่มต้น:<br>จันทร์–ศุกร์ <b>16:30–20:30</b> · เสาร์–อาทิตย์ รอบ 1 <b>08:00–12:30</b> · รอบ 2 <b>16:30–20:30</b></li>\n<li>นอกช่วงเวลาไม่ทำ · ดูตามวันในสัปดาห์ (วันหยุดนักขัตฤกษ์ที่ตรงวันธรรมดาใช้เวลาจันทร์–ศุกร์)</li>\n</ul>\n<h4>สิ่งที่ระบบทำ</h4>\n<ul>\n<li>ใส่ <code>visit_pttype.nhso_ucae_type_code</code> ของแถวสิทธิ UCS/WEL ที่ยังว่าง ตามโรคหลัก (diagtype 1):<br>ขึ้นต้น <b>S</b> หรือ <b>T</b> → <b>A</b> อุบัติเหตุ (Accident / Accident + Emergency) · นอกนั้น → <b>E</b> ฉุกเฉิน (Emergency)</li>\n<li>ยังไม่ลงโรคหลัก จะรอก่อน แล้วรอบถัดไปค่อยใส่ให้</li>\n<li>มีค่า UC/AE อยู่แล้ว <b>ไม่ทับ</b></li>\n<li>เพิ่ม ADP <b>ER-EXT</b> (ER คุณภาพ) ลง <code>opitemrece</code> ถ้ายังไม่มี ราคาตาม nondrugitems (<code>sp_use = ADD_er</code>) แพทย์ใช้ผู้ลงโรคหลัก ห้องใช้ main_dep</li>\n<li>ถ้า visit มี ADP <b>WALKIN</b> (OP Anywhere 101/102) จะ<b>ลบ WALKIN ออก</b> แล้วใช้ ER-EXT แทน · เก็บ hos_guid เดิมไว้ในประวัติการเพิ่ม</li>\n<li>ถ้า UC/AE ถูกตั้งเป็นค่าอื่นไว้แล้ว (เช่น O, I, C, -) ถือว่าไม่ใช่ ER คุณภาพ <b>ไม่เพิ่ม ER-EXT</b></li>\n<li>บันทึก <code>officer_activity_log</code> และประวัติการเพิ่ม</li>\n</ul>\n<h4>สถานะในทะเบียน</h4>\n<ul>\n<li><b>ครบแล้ว</b> · <b>จะทำ</b> (ใส่ UC/AE / เพิ่ม ER-EXT / ลบ WALKIN) · <b>รอลงโรคหลัก</b> · <b>UC/AE เป็นค่าอื่น ไม่ทำ</b></li>\n</ul>\n<h4>ขอบเขตวันที่</h4>\n<ul>\n<li><b>อัตโนมัติ</b>: เฉพาะ visit ตั้งแต่ “วันที่เริ่มดีดอัตโนมัติ” เป็นต้นไป</li>\n<li><b>เพิ่มเฉพาะช่วงวันที่ที่เลือก</b>: กดเองตามช่วงวันที่ในทะเบียน</li>\n</ul>"
  },
  "pal": {
    "title": "🕊️ เพิ่ม ADP Palliative",
    "html": "<p class=\"about-tag\">อัตโนมัติทุก 1 นาที (เมื่อเปิดสวิตช์) · เฉพาะ visit ตั้งแต่วันที่ที่ตั้งไว้</p>\n<h4>เงื่อนไข (ฟิกตายตัว)</h4>\n<ul>\n<li>vn มีรหัสโรค <b>Z515</b> และ <b>Z718</b> ทั้งคู่ใน <code>ovstdiag</code></li>\n<li>vn นั้นต้องมี ADP ครบ 4 ตัว: <b>Cons01</b> (ให้คำแนะนำในการดูแลผู้ป่วย Palliative), <b>55911</b> (ให้คำปรึกษาโดยพยาบาล &gt; 30 นาที), <b>Eva001</b> (ประเมินอาการผู้ป่วย Palliative) และ <b>30001</b> (เยี่ยมบ้าน Palliative care)</li>\n</ul>\n<h4>สิ่งที่ระบบทำ</h4>\n<ul>\n<li><b>ขาดตัวไหนเพิ่มตัวนั้น · ขาดหลายตัวเพิ่มทุกตัวที่ขาด</b> (เพิ่ม Cons01 ก่อน แล้วตามด้วย 55911, Eva001, 30001) ราคาตาม nondrugitems (<code>sp_use = ADD_pc</code>)</li>\n<li>Cons01 ใช้แพทย์ที่ลง Z515 · ตัวอื่นใช้แพทย์และห้องตามแถว Cons01 · ถ้าไม่มีใช้ของ visit</li>\n<li>บันทึก <code>officer_activity_log</code> และประวัติการเพิ่ม · มีแล้วไม่เพิ่มซ้ำ</li>\n<li><b>ไม่ทำกลุ่มข้าราชการ</b>: สิทธิ hipdata_code OFC / LGO / BKK หรือชื่อสิทธิมีคำว่า “ข้าราชการ” / “ต้นสังกัด” จะไม่ถูกเพิ่ม</li>\n<li>ไม่ดูห้องตรวจหรือสัญชาติ</li>\n</ul>\n<h4>สถานะในทะเบียน</h4>\n<ul>\n<li><b>ครบ 4 ตัว</b> · <b>ขาด … (ระบุรหัสที่ขาด) จะเพิ่มให้</b></li>\n<li>ทะเบียนแสดงเฉพาะ vn ที่มี Z515 และ Z718 ทั้งคู่ และไม่ใช่สิทธิกลุ่มข้าราชการ</li>\n</ul>\n<h4>ขอบเขตวันที่</h4>\n<ul>\n<li><b>อัตโนมัติ</b>: เฉพาะ visit ตั้งแต่ \"วันที่เริ่มดีดอัตโนมัติ\" เป็นต้นไป</li>\n<li><b>เพิ่มเฉพาะช่วงวันที่ที่เลือก</b>: กดเองตามช่วงวันที่ในทะเบียน</li>\n</ul>"
  }
};

  var back, titleEl, bodyEl, closeBtn;
  function build() {
    back = document.createElement('div');
    back.className = 'about-back';
    back.hidden = true;
    back.innerHTML = '<div class="about-box" role="dialog" aria-modal="true" aria-labelledby="aboutTitle">' +
      '<div class="about-head"><h3 id="aboutTitle"></h3>' +
      '<button type="button" class="about-x" aria-label="ปิด">✕</button></div>' +
      '<div class="about-body"></div></div>';
    document.body.appendChild(back);
    titleEl = back.querySelector('h3');
    bodyEl = back.querySelector('.about-body');
    closeBtn = back.querySelector('.about-x');
    closeBtn.addEventListener('click', close);
    back.addEventListener('click', function (ev) { if (ev.target === back) close(); });
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !back.hidden) close(); });
  }
  function close() { back.hidden = true; }
  function open(key) {
    var a = ABOUT[key];
    if (!a) return;
    if (!back) build();
    titleEl.textContent = a.title;
    bodyEl.innerHTML = a.html;
    back.hidden = false;
    closeBtn.focus();
  }

  // ปุ่มบางอันอยู่ในการ์ดที่เป็นลิงก์ ต้องกันไม่ให้พาไปหน้าอื่น
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('.about-btn[data-about]');
    if (!b) return;
    ev.preventDefault();
    ev.stopPropagation();
    open(b.getAttribute('data-about'));
  }, true);

  window.ABOUT = { open: open, items: ABOUT };
})();
