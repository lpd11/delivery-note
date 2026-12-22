/**
 * บ้านกัปตัน — หน้าออกบิล (index.html)
 * เลือกประเภท / ร้าน / รายการ + คำนวณยอด + บันทึก
 */

let docType = 'delivery';
let productPriceMap = {}; // ชื่อสินค้า -> ราคาล่าสุด (เติมราคาให้อัตโนมัติ)
let shopInfoMap = {};     // ชื่อร้าน -> {address, taxId} (เติมอัตโนมัติเมื่อเลือกร้านเดิม)
let editingBillId = null; // ถ้ามี = โหมดแก้ไขบิลเดิม (index.html?billId=...)

document.addEventListener('DOMContentLoaded', init);

async function init() {
  document.getElementById('bill-date').value = getTodayDateString();

  // toggle ประเภทเอกสาร (โชว์ช่องที่อยู่/เลขภาษีเฉพาะใบเสร็จ)
  document.getElementById('doc-toggle').addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    setDocType(btn.dataset.type);
  });

  document.getElementById('btn-add-item').addEventListener('click', () => addItemRow());
  document.getElementById('btn-save').addEventListener('click', saveCurrentBill);

  // เลือก/พิมพ์ร้านที่เคยมี -> เติมที่อยู่/เลขภาษีให้อัตโนมัติ
  document.getElementById('shop').addEventListener('change', autofillShopInfo);

  // โหลดร้าน + สินค้า (ไม่บล็อกการกรอก)
  loadShopsAndProducts();

  const editId = getUrlParam('billId');
  const copyId = getUrlParam('copyFrom');
  if (editId) await loadForEdit(editId);
  else if (copyId) await loadForCopy(copyId);
  else addItemRow(); // แถวแรก
}

/** โหมดแก้ไข: ดึงบิลเดิมมาเติมฟอร์ม (บิลที่ยกเลิกแล้วแก้ไม่ได้) */
async function loadForEdit(billId) {
  showLoading('กำลังเปิดบิลเดิม...');
  try {
    const { bill, items } = await getBill(billId);
    if (bill.status === 'voided') {
      hideLoading();
      toast(`บิล ${billId} ถูกยกเลิกแล้ว แก้ไขไม่ได้ — กู้คืนก่อน`, 'error');
      setTimeout(() => { location.href = 'history.html'; }, 1800);
      return;
    }

    editingBillId = bill.billId;
    fillForm(bill, items);
    document.getElementById('bill-date').value = bill.date || getTodayDateString();

    document.getElementById('edit-bill-no').textContent = bill.billId;
    document.getElementById('edit-banner').hidden = false;
    document.getElementById('btn-save').textContent = '💾 บันทึกการแก้ไข & พิมพ์';
    document.title = `แก้ไขบิล ${bill.billId} — บ้านกัปตัน`;
  } catch (e) {
    toast('เปิดบิลไม่สำเร็จ: ' + e.message, 'error');
    addItemRow();
  } finally {
    hideLoading();
  }
}

/** ออกบิลซ้ำ: คัดลอกร้าน+รายการจากบิลเดิม เป็นบิลใหม่วันที่วันนี้ (ได้เลขใหม่ตอนบันทึก) */
async function loadForCopy(billId) {
  showLoading('กำลังคัดลอกบิล...');
  try {
    const { bill, items } = await getBill(billId);
    fillForm(bill, items);
    toast(`คัดลอกจากบิล ${bill.billId} แล้ว ตรวจแล้วกดบันทึกได้เลย`);
  } catch (e) {
    toast('คัดลอกบิลไม่สำเร็จ: ' + e.message, 'error');
    addItemRow();
  } finally {
    hideLoading();
  }
}

/** เติมร้าน+รายการจากบิลเดิม (ไม่แตะวันที่) */
function fillForm(bill, items) {
  setDocType(bill.docType === 'receipt' ? 'receipt' : 'delivery');
  document.getElementById('shop').value = bill.shopName || '';
  document.getElementById('cust-address').value = bill.shopAddress || '';
  document.getElementById('cust-taxid').value = bill.shopTaxId || '';
  document.getElementById('items-container').innerHTML = '';
  (items && items.length ? items : [null]).forEach(it => addItemRow(it || undefined));
}

/** ตั้งประเภทเอกสาร + ซิงก์ปุ่ม toggle และช่องเฉพาะใบเสร็จ */
function setDocType(type) {
  docType = type;
  document.querySelectorAll('#doc-toggle button').forEach(b => b.classList.toggle('active', b.dataset.type === type));
  document.getElementById('receipt-fields').hidden = (type !== 'receipt');
}

function autofillShopInfo() {
  const key = document.getElementById('shop').value.trim();
  const info = shopInfoMap[key];
  if (!info) return;
  if (info.address) document.getElementById('cust-address').value = info.address;
  if (info.taxId) document.getElementById('cust-taxid').value = info.taxId;
}

async function loadShopsAndProducts() {
  try {
    const [shops, products] = await Promise.all([getShops(), getProducts()]);
    const shopList = document.getElementById('shops-list');
    shopList.innerHTML = (shops || []).map(s => `<option value="${escapeHtml(s.name)}">`).join('');
    shopInfoMap = {};
    (shops || []).forEach(s => { shopInfoMap[s.name.trim()] = { address: s.address || '', taxId: s.taxId || '' }; });

    const prodList = document.getElementById('products-list');
    prodList.innerHTML = (products || []).map(p => `<option value="${escapeHtml(p.name)}">`).join('');
    productPriceMap = {};
    (products || []).forEach(p => { productPriceMap[p.name.trim()] = Number(p.defaultPrice) || 0; });
  } catch (e) {
    // ทำงานต่อได้แม้โหลดไม่ได้ (พิมพ์เองได้)
    console.warn('load shops/products failed', e);
  }
}

function addItemRow(data) {
  const container = document.getElementById('items-container');
  const row = document.createElement('div');
  row.className = 'item-row';
  row.innerHTML = `
    <input type="text" class="name" list="products-list" placeholder="ชื่อสินค้า" autocomplete="off" value="${data ? escapeAttr(data.productName) : ''}">
    <input type="number" class="qty" inputmode="decimal" placeholder="จำนวน" min="0" step="any" value="${data ? data.qty : ''}">
    <input type="number" class="price" inputmode="decimal" placeholder="ราคา/หน่วย" min="0" step="any" value="${data ? data.unitPrice : ''}">
    <span class="amount">0.00</span>
    <button type="button" class="del" title="ลบรายการ">×</button>
  `;
  container.appendChild(row);

  const nameEl = row.querySelector('.name');
  const qtyEl = row.querySelector('.qty');
  const priceEl = row.querySelector('.price');

  // เลือกสินค้าที่เคยมี -> เติมราคาให้ ถ้ายังไม่กรอกราคา
  nameEl.addEventListener('change', () => {
    const key = nameEl.value.trim();
    if (productPriceMap[key] != null && !priceEl.value) {
      priceEl.value = productPriceMap[key];
      recalc();
    }
  });

  qtyEl.addEventListener('input', recalc);
  priceEl.addEventListener('input', recalc);
  row.querySelector('.del').addEventListener('click', () => {
    if (document.querySelectorAll('.item-row').length <= 1) {
      // เหลือแถวเดียว: เคลียร์แทนการลบ
      nameEl.value = ''; qtyEl.value = ''; priceEl.value = '';
      recalc();
      return;
    }
    row.remove();
    recalc();
  });

  recalc();
}

function recalc() {
  let grand = 0;
  document.querySelectorAll('.item-row').forEach(row => {
    const qty = parseFloat(row.querySelector('.qty').value) || 0;
    const price = parseFloat(row.querySelector('.price').value) || 0;
    const amt = qty * price;
    row.querySelector('.amount').textContent = formatMoney(amt);
    grand += amt;
  });
  document.getElementById('grand-total').textContent = formatCurrency(grand);
}

function collectItems() {
  const items = [];
  document.querySelectorAll('.item-row').forEach(row => {
    const productName = row.querySelector('.name').value.trim();
    const qty = parseFloat(row.querySelector('.qty').value) || 0;
    const unitPrice = parseFloat(row.querySelector('.price').value) || 0;
    if (!productName && qty === 0 && unitPrice === 0) return; // ข้ามแถวว่าง
    items.push({ productName, qty, unitPrice, amount: qty * unitPrice });
  });
  return items;
}

async function saveCurrentBill() {
  const shopName = document.getElementById('shop').value.trim();
  const date = document.getElementById('bill-date').value;
  const items = collectItems();

  if (!shopName) { toast('กรุณาใส่ชื่อร้านค้า', 'error'); document.getElementById('shop').focus(); return; }
  if (items.length === 0) { toast('กรุณาเพิ่มรายการสินค้าอย่างน้อย 1 รายการ', 'error'); return; }
  const bad = items.find(it => !it.productName || it.qty <= 0 || it.unitPrice < 0);
  if (bad) { toast('กรอกชื่อสินค้าและจำนวนให้ครบทุกรายการ', 'error'); return; }

  const total = items.reduce((s, it) => s + it.amount, 0);
  // ที่อยู่/เลขภาษี เก็บเฉพาะใบเสร็จ
  const shopAddress = docType === 'receipt' ? document.getElementById('cust-address').value.trim() : '';
  const shopTaxId = docType === 'receipt' ? document.getElementById('cust-taxid').value.replace(/[\s-]/g, '') : '';
  if (shopTaxId && !/^[0-9]{13}$/.test(shopTaxId)
    && !confirm(`เลขประจำตัวผู้เสียภาษีต้องมี 13 หลัก แต่กรอกไว้ ${shopTaxId.length} ตัว\n\nบันทึกทั้งแบบนี้เลยไหม?`)) {
    document.getElementById('cust-taxid').focus();
    return;
  }

  showLoading(editingBillId ? 'กำลังบันทึกการแก้ไข...' : 'กำลังบันทึก...');
  try {
    const payload = { docType, date, shopName, shopAddress, shopTaxId, items, totalAmount: total };
    const res = editingBillId
      ? await updateBill({ ...payload, billId: editingBillId })   // แก้ไขบิลเดิม — เลขบิลไม่เปลี่ยน
      : await saveBill(payload);
    invalidateBillsCache();
    hideLoading();
    // ไปหน้าพิมพ์
    location.href = `print.html?billId=${encodeURIComponent(res.billId)}`;
  } catch (e) {
    // POST ไป Apps Script บางครั้ง "บันทึกสำเร็จแล้วแต่คำตอบหายกลางทาง"
    // (redirect หลังโพสต์หลุดบนมือถือ → ได้ error แปลกๆ เช่น "Invalid GET action: undefined")
    // ถ้าเด้ง error ทันทีแล้วผู้ใช้กดบันทึกซ้ำ = บิลซ้ำ 2 ใบ → เช็คก่อนว่าเข้าไปแล้วจริงไหม
    showLoading('กำลังตรวจสอบว่าบันทึกเข้าไปแล้วหรือยัง...');
    const savedId = await verifySaved({ date, shopName, items, total });
    hideLoading();
    if (savedId) {
      invalidateBillsCache();
      toast('บันทึกสำเร็จ (สัญญาณสะดุดตอนตอบกลับ)');
      location.href = `print.html?billId=${encodeURIComponent(savedId)}`;
      return;
    }
    toast('บันทึกไม่สำเร็จ: ' + e.message, 'error');
  }
}

/** เช็คกับฐานข้อมูลว่าบิลที่เพิ่งกดบันทึกเข้าไปแล้วจริงไหม — คืนเลขบิลถ้าเจอ */
async function verifySaved({ date, shopName, items, total }) {
  const same = (b) => String(b.shopName || '').trim() === shopName
    && Number(b.totalAmount) === Number(total)
    && Number(b.itemCount) === items.length;
  try {
    if (editingBillId) {
      const { bill } = await getBill(editingBillId);
      return (same(bill) && String(bill.date) === String(date)) ? editingBillId : null;
    }
    const bills = await getBills(true);          // เรียงใหม่สุดขึ้นก่อน
    const newest = (bills || [])[0];
    if (!newest || !same(newest)) return null;
    const age = Date.now() - new Date(newest.createdAt).getTime();
    return (age >= 0 && age < 5 * 60 * 1000) ? newest.billId : null;  // ต้องเพิ่งสร้างจริงๆ
  } catch (err) {
    return null;   // ตรวจไม่ได้ (เน็ตล่ม) → ถือว่ายังไม่สำเร็จ
  }
}

// ---------- utils ----------
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeAttr(s) { return escapeHtml(s); }
