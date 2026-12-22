/**
 * บ้านกัปตัน — GOOGLE APPS SCRIPT API (ออกใบส่งของ / ใบเสร็จ)
 *
 * วิธี Deploy:
 * 1. สร้าง Google Sheet เปล่า → Extensions > Apps Script → วางโค้ดนี้
 * 2. Deploy > New deployment > type: Web app
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 3. คัดลอก Web App URL ไปวางที่ js/api.js (ตัวแปร API_URL)
 * (ชีตทั้ง 5 จะถูกสร้างให้อัตโนมัติเมื่อเรียกใช้ครั้งแรก)
 */

const SS_ID = SpreadsheetApp.getActiveSpreadsheet().getId();

// ==========================================
// ROUTERS
// ==========================================
function doGet(e) {
  return handle_(() => {
    const action = e.parameter.action;
    requireKey_(e.parameter.key);
    switch (action) {
      case 'getSettings': return getSettings_();
      case 'getShops':    return getShops_();
      case 'getProducts': return getProducts_();
      case 'getBills':    return getBills_();
      case 'getBill':     return getBill_(e.parameter.billId);
      default: throw new Error('Invalid GET action: ' + action);
    }
  });
}

function doPost(e) {
  return handle_(() => {
    const body = JSON.parse(e.postData.contents);
    // ล็อกทั้งคำสั่งเขียน กันสองเครื่องบันทึกชนกัน (ฟังก์ชันข้างในห้ามขอ lock ซ้ำ)
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { return route_(body); }
    finally { SpreadsheetApp.flush(); lock.releaseLock(); }
  });
}

function route_(body) {
    if (body.action === 'login') return login_(body.pin);
    requireKey_(body.key);
    switch (body.action) {
      case 'changePin':    return changePin_(body.pin);
      case 'saveSettings': return saveSettings_(body.data);
      case 'addShop':      return addShop_(body.data);
      case 'saveBill':     return saveBill_(body.data);
      case 'updateBill':   return updateBill_(body.data);
      case 'voidBill':     return voidBill_(body.billId);
      case 'unvoidBill':   return unvoidBill_(body.billId);
      default: throw new Error('Invalid POST action: ' + body.action);
    }
}

// ==========================================
// PIN — กรอกครั้งเดียวต่อเครื่อง แล้วได้ key ไว้แนบทุกคำขอ
// เก็บใน Script Properties: APP_PIN, APP_KEY (ห้ามเขียนค่าจริงลง repo เพราะเป็น public)
// ==========================================
const PIN_MAX_FAILS = 10;       // ผิดครบแล้วพักการกรอก PIN (เครื่องที่มี key แล้วใช้ต่อได้ปกติ)
const PIN_LOCK_SECONDS = 900;

function requireKey_(key) {
  const real = PropertiesService.getScriptProperties().getProperty('APP_KEY');
  if (!real || String(key || '') !== real) throw new Error('AUTH_REQUIRED');
}

function checkPinFormat_(pin) {
  if (!/^[0-9]{6}$/.test(String(pin || ''))) throw new Error('PIN ต้องเป็นตัวเลข 6 หลัก');
}

/** ตั้ง PIN + ออก key ใหม่ (เครื่องอื่นต้องกรอก PIN ใหม่) */
function setPin_(pin) {
  checkPinFormat_(pin);
  const key = Utilities.getUuid() + Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperties({ APP_PIN: String(pin), APP_KEY: key });
  return { key: key };
}

function login_(pin) {
  checkPinFormat_(pin);
  const props = PropertiesService.getScriptProperties();
  const real = props.getProperty('APP_PIN');
  if (!real) return setPin_(pin);   // ยังไม่เคยตั้ง → ครั้งแรกคือการตั้ง PIN

  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('PIN_FAILS')) || 0;
  if (fails >= PIN_MAX_FAILS) throw new Error('กรอก PIN ผิดหลายครั้ง กรุณารอ 15 นาที');
  if (String(pin) !== real) {
    cache.put('PIN_FAILS', String(fails + 1), PIN_LOCK_SECONDS);
    throw new Error('PIN ไม่ถูกต้อง');
  }
  cache.remove('PIN_FAILS');
  return { key: props.getProperty('APP_KEY') };
}

function changePin_(pin) { return setPin_(pin); }

function handle_(fn) {
  let result;
  try { result = { success: true, data: fn() }; }
  catch (err) { result = { success: false, error: err.toString() }; }
  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

// ==========================================
// SHEET CORE
// ==========================================
const HEADERS = {
  'Settings':  ['storeName', 'tagline', 'phone', 'logoBase64'],
  'Shops':     ['shopId', 'name', 'phone', 'address', 'taxId', 'createdAt'],
  'Products':  ['productId', 'name', 'defaultPrice'],
  'Bills':     ['billId', 'docType', 'date', 'shopId', 'shopName', 'shopAddress', 'shopTaxId', 'totalAmount', 'itemCount', 'createdAt', 'status', 'voidedAt', 'updatedAt'],
  'BillItems': ['billId', 'lineNo', 'productName', 'qty', 'unitPrice', 'amount']
};

// คอลัมน์ที่เป็นตัวเลขแต่ต้องเก็บเป็นข้อความ ไม่งั้น Sheet ตัด 0 ตัวหน้าทิ้ง
const TEXT_COLS = ['taxId', 'shopTaxId', 'phone'];

function writeCell_(sh, rowNum, col, header, val) {
  const cell = sh.getRange(rowNum, col);
  if (TEXT_COLS.indexOf(header) !== -1) cell.setNumberFormat('@').setValue(String(val));
  else cell.setValue(val);
}

/** อ่านเลขผู้เสียภาษี: แถวเก่าที่ถูกเก็บเป็นตัวเลขจะเติม 0 หน้าคืนให้ครบ 13 หลัก */
function taxStr_(v) {
  return typeof v === 'number' ? ('0000000000000' + v).slice(-13) : String(v || '');
}

function sheet_(name) {
  const ss = SpreadsheetApp.openById(SS_ID);
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(HEADERS[name]);
    sh.getRange(1, 1, 1, HEADERS[name].length).setFontWeight('bold').setBackground('#CDEBE3');
    if (name === 'Settings') {
      sh.appendRow(['บ้านกัปตัน', 'ขนมโฮมเมด · เบเกอรี่', '', '']);
    }
  } else if (HEADERS[name]) {
    ensureColumns_(sh, HEADERS[name]); // migrate ชีตเดิมให้มีคอลัมน์ใหม่
  }
  return sh;
}

/** เพิ่ม header คอลัมน์ที่ยังไม่มี (ต่อท้าย) — รองรับสคีมาใหม่บนชีตเดิม */
function ensureColumns_(sh, headers) {
  const lastCol = sh.getLastColumn();
  const current = lastCol > 0 ? sh.getRange(1, 1, 1, lastCol).getValues()[0] : [];
  const missing = headers.filter(h => current.indexOf(h) === -1);
  if (missing.length > 0) {
    sh.getRange(1, current.length + 1, 1, missing.length).setValues([missing])
      .setFontWeight('bold').setBackground('#CDEBE3');
  }
}

/** เพิ่มแถวโดยจับคู่ค่าตาม header (ไม่พึ่งลำดับคอลัมน์คงที่ — ปลอดภัยเมื่อสคีมาเปลี่ยน) */
function appendByHeader_(sh, obj) {
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const row = headers.map(h => (obj[h] !== undefined && obj[h] !== null) ? obj[h] : '');
  sh.appendRow(row);
  const rowNum = sh.getLastRow();
  headers.forEach((h, i) => {
    if (row[i] !== '' && TEXT_COLS.indexOf(h) !== -1) writeCell_(sh, rowNum, i + 1, h, row[i]);
  });
}

/** เขียนทับค่าในแถวเดิมโดยจับคู่ตาม header (ข้าม key ที่ไม่มีคอลัมน์) */
function setByHeader_(sh, rowNum, obj) {
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  Object.keys(obj).forEach(k => {
    const col = headers.indexOf(k) + 1;
    if (col > 0) writeCell_(sh, rowNum, col, k, obj[k]);
  });
}

function rows_(sh) {
  const values = sh.getDataRange().getValues();
  if (values.length <= 1) return [];
  const headers = values[0];
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const row = {};
    for (let j = 0; j < headers.length; j++) row[headers[j]] = values[i][j];
    row._rowNum = i + 1;
    out.push(row);
  }
  return out;
}

function dateStr_(v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, 'GMT+7', 'yyyy-MM-dd');
  }
  return v ? String(v) : '';
}

// ==========================================
// SETTINGS (แถวเดียว)
// ==========================================
function getSettings_() {
  const sh = sheet_('Settings');
  const r = rows_(sh)[0];
  if (!r) return { storeName: 'บ้านกัปตัน', tagline: 'ขนมโฮมเมด · เบเกอรี่', phone: '', logoBase64: '' };
  return { storeName: r.storeName, tagline: r.tagline, phone: r.phone, logoBase64: r.logoBase64 };
}

function saveSettings_(data) {
  const sh = sheet_('Settings');
  const row = [data.storeName || 'บ้านกัปตัน', data.tagline || '', data.phone || '', data.logoBase64 || ''];
  sh.getRange(2, HEADERS['Settings'].indexOf('phone') + 1).setNumberFormat('@');
  sh.getRange(2, 1, 1, row.length).setValues([row]);
  return { success: true };
}

// ==========================================
// SHOPS
// ==========================================
function getShops_() {
  return rows_(sheet_('Shops')).map(r => ({ shopId: r.shopId, name: r.name, phone: r.phone, address: r.address, taxId: taxStr_(r.taxId) }));
}

/** หาร้านตามชื่อ: มีอยู่แล้ว → อัปเดต address/taxId/phone (เฉพาะที่ส่งมา); ไม่มี → สร้างใหม่ */
function upsertShop_(data) {
  const sh = sheet_('Shops');
  const name = String(data.name || '').trim();
  const existing = rows_(sh).find(r => String(r.name).trim() === name);
  if (existing) {
    const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    const setIf = (key, val) => {
      if (val === undefined || val === null || val === '') return;
      const col = headers.indexOf(key) + 1;
      if (col > 0) writeCell_(sh, existing._rowNum, col, key, val);
    };
    setIf('address', data.address);
    setIf('taxId', data.taxId);
    setIf('phone', data.phone);
    return { shopId: existing.shopId };
  }
  const shopId = 'SH-' + new Date().getTime();
  appendByHeader_(sh, { shopId, name, phone: data.phone || '', address: data.address || '', taxId: data.taxId || '', createdAt: new Date() });
  return { shopId: shopId };
}

function addShop_(data) { return upsertShop_(data); }

// ==========================================
// PRODUCTS
// ==========================================
function getProducts_() {
  return rows_(sheet_('Products')).map(r => ({ productId: r.productId, name: r.name, defaultPrice: Number(r.defaultPrice) || 0 }));
}

/** เพิ่มสินค้าใหม่ / อัปเดตราคาล่าสุด */
function upsertProducts_(items) {
  const sh = sheet_('Products');
  const existing = rows_(sh);
  items.forEach(it => {
    const nm = String(it.productName || '').trim();
    if (!nm) return;
    const found = existing.find(r => String(r.name).trim() === nm);
    if (found) {
      if (Number(it.unitPrice) > 0) sh.getRange(found._rowNum, 3).setValue(Number(it.unitPrice));
    } else {
      const pid = 'PD-' + new Date().getTime() + '-' + Math.floor(Math.random() * 999);
      sh.appendRow([pid, nm, Number(it.unitPrice) || 0]);
      existing.push({ name: nm, _rowNum: sh.getLastRow() });
    }
  });
}

// ==========================================
// BILLS
// ==========================================
function nextBillId_() {
    // doPost ถือ lock อยู่แล้ว
    const props = PropertiesService.getScriptProperties();
    const seq = (Number(props.getProperty('BILL_SEQ')) || 0) + 1;
    props.setProperty('BILL_SEQ', String(seq));
    const now = new Date();
    const yy = String(now.getFullYear() + 543).slice(-2); // พ.ศ. 2 หลัก
    const mm = ('0' + (now.getMonth() + 1)).slice(-2);
    return yy + mm + '-' + ('00' + seq).slice(-3);
}

function saveBill_(data) {
  const items = data.items || [];
  const billId = nextBillId_();

  // เพิ่มร้านถ้ายังไม่มี
  let shopId = data.shopId || '';
  if (data.shopName) {
    shopId = upsertShop_({ name: data.shopName, address: data.shopAddress, taxId: data.shopTaxId }).shopId;
  }

  upsertProducts_(items);

  const total = items.reduce((s, it) => s + (Number(it.amount) || 0), 0);
  appendByHeader_(sheet_('Bills'), {
    billId: billId, docType: data.docType || 'delivery', date: data.date || '', shopId: shopId,
    shopName: data.shopName || '', shopAddress: data.shopAddress || '', shopTaxId: data.shopTaxId || '',
    totalAmount: total, itemCount: items.length, createdAt: new Date(), status: 'active'
  });

  writeBillItems_(billId, items);

  return { billId: billId };
}

/** ลบรายการเดิมของบิลแล้วเขียนใหม่ทั้งชุด (ใช้ทั้งตอนสร้างและตอนแก้ไข) */
function writeBillItems_(billId, items) {
  const itemSheet = sheet_('BillItems');
  rows_(itemSheet).filter(r => String(r.billId) === String(billId))
    .sort((a, b) => b._rowNum - a._rowNum)
    .forEach(r => itemSheet.deleteRow(r._rowNum));
  items.forEach((it, idx) => {
    appendByHeader_(itemSheet, { billId: billId, lineNo: idx + 1, productName: it.productName, qty: Number(it.qty) || 0, unitPrice: Number(it.unitPrice) || 0, amount: Number(it.amount) || 0 });
  });
}

/** แก้ไขบิลเดิม — คงเลขบิลไว้ (ไม่กินเลขใหม่) บิลที่ยกเลิกแล้วแก้ไม่ได้ */
function updateBill_(data) {
  const billId = String(data.billId || '');
  const items = data.items || [];
  const bSheet = sheet_('Bills');
  const bill = rows_(bSheet).find(r => String(r.billId) === billId);
  if (!bill) throw new Error('ไม่พบบิล ' + billId);
  if (String(bill.status) === 'voided') throw new Error('บิล ' + billId + ' ถูกยกเลิกแล้ว แก้ไขไม่ได้');

  let shopId = bill.shopId || '';
  if (data.shopName) {
    shopId = upsertShop_({ name: data.shopName, address: data.shopAddress, taxId: data.shopTaxId }).shopId;
  }
  upsertProducts_(items);

  const total = items.reduce((s, it) => s + (Number(it.amount) || 0), 0);
  setByHeader_(bSheet, bill._rowNum, {
    docType: data.docType || 'delivery', date: data.date || '', shopId: shopId,
    shopName: data.shopName || '', shopAddress: data.shopAddress || '', shopTaxId: data.shopTaxId || '',
    totalAmount: total, itemCount: items.length, updatedAt: new Date()
  });

  writeBillItems_(billId, items);

  return { billId: billId };
}

/** ยกเลิกบิล — เก็บแถวไว้ (เลขบิลไม่หาย ตรวจย้อนหลังได้) แค่ติดสถานะ voided */
function voidBill_(billId) {
  const bSheet = sheet_('Bills');
  const bill = rows_(bSheet).find(r => String(r.billId) === String(billId));
  if (!bill) throw new Error('ไม่พบบิล ' + billId);
  setByHeader_(bSheet, bill._rowNum, { status: 'voided', voidedAt: new Date() });
  return { success: true, billId: billId };
}

/** กู้บิลที่เผลอกดยกเลิกกลับมา */
function unvoidBill_(billId) {
  const bSheet = sheet_('Bills');
  const bill = rows_(bSheet).find(r => String(r.billId) === String(billId));
  if (!bill) throw new Error('ไม่พบบิล ' + billId);
  setByHeader_(bSheet, bill._rowNum, { status: 'active', voidedAt: '' });
  return { success: true, billId: billId };
}

function getBills_() {
  return rows_(sheet_('Bills')).map(r => ({
    billId: r.billId, docType: r.docType, date: dateStr_(r.date),
    shopName: r.shopName, totalAmount: Number(r.totalAmount) || 0,
    itemCount: Number(r.itemCount) || 0, createdAt: r.createdAt,
    status: r.status === 'voided' ? 'voided' : 'active'   // แถวเก่าที่ยังไม่มีคอลัมน์ = active
  })).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function getBill_(billId) {
  const bill = rows_(sheet_('Bills')).find(r => String(r.billId) === String(billId));
  if (!bill) throw new Error('ไม่พบบิล ' + billId);
  const items = rows_(sheet_('BillItems'))
    .filter(r => String(r.billId) === String(billId))
    .sort((a, b) => Number(a.lineNo) - Number(b.lineNo))
    .map(r => ({ productName: r.productName, qty: Number(r.qty) || 0, unitPrice: Number(r.unitPrice) || 0, amount: Number(r.amount) || 0 }));
  return {
    bill: {
      billId: bill.billId, docType: bill.docType, date: dateStr_(bill.date),
      shopName: bill.shopName, shopAddress: bill.shopAddress || '', shopTaxId: taxStr_(bill.shopTaxId),
      totalAmount: Number(bill.totalAmount) || 0,
      status: bill.status === 'voided' ? 'voided' : 'active'
    },
    items: items
  };
}

// ==========================================
// SETUP (รันครั้งเดียวใน editor เพื่อสร้างชีตล่วงหน้าได้ ถ้าต้องการ)
// ==========================================
function setup() {
  ['Settings', 'Shops', 'Products', 'Bills', 'BillItems'].forEach(sheet_);
}
