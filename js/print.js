/**
 * บ้านกัปตัน — หน้าพิมพ์ A4 (print.html)
 * ดึงบิล + ตั้งค่าหัวบิล แล้วเรนเดอร์ตามประเภท (ใบส่งของ / ใบเสร็จ)
 */
document.addEventListener('DOMContentLoaded', () => { initSize(); render(); });

// จำนวนแถวขั้นต่ำในตาราง (เติมแถวว่างให้ใบดูเต็ม) 
const MIN_ROWS = 6;
const MIN_ROWS_A5 = 10;
const A5_MIN_SCALE = 0.6; // ย่อต่ำกว่านี้อ่านยาก → ให้ใช้ A4
let curItems = [];

/** เติมแถวรายการ + แถวว่างตามขนาดกระดาษปัจจุบัน (เรียกซ้ำได้เมื่อสลับ A4/A5) */
function fillItems() {
  const items = curItems;
  const min = document.body.classList.contains('size-a5') ? MIN_ROWS_A5 : MIN_ROWS;
  const rows = items.map((it, i) => `
    <tr>
      <td class="c-no">${i + 1}</td>
      <td>${escapeHtml(it.productName)}</td>
      <td class="c-qty">${trimNum(it.qty)}</td>
      <td class="c-price">${formatMoney(it.unitPrice)}</td>
      <td class="c-amt">${formatMoney(it.amount)}</td>
    </tr>`);
  for (let i = items.length; i < min; i++) {
    rows.push(`<tr class="empty-cell"><td class="c-no"></td><td></td><td></td><td></td><td></td></tr>`);
  }
  document.getElementById('doc-items').innerHTML = rows.join('');
}

// ==========================================
// เลือกขนาดพิมพ์ A4 (เต็มแผ่น) / A5 แนวตั้ง (พิมพ์ตะแคงบนครึ่งบนของ A4)
// ==========================================
function initSize() {
  const saved = localStorage.getItem('bk_paper_size') || 'a4';
  document.getElementById('size-toggle').addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (btn) applySize(btn.dataset.size);
  });
  applySize(saved);
}

function applySize(size) {
  if (size !== 'a5') size = 'a4';
  localStorage.setItem('bk_paper_size', size);
  document.body.classList.toggle('size-a5', size === 'a5');
  document.querySelectorAll('#size-toggle button').forEach(b => b.classList.toggle('active', b.dataset.size === size));

  // กระดาษเป็น A4 แนวตั้งเสมอ — A5 แนวตั้งถูกหมุน 90° ไปอยู่ครึ่งบนด้วย CSS ตอนพิมพ์
  document.getElementById('page-style').textContent = '@page{size:A4;margin:0;}';

  fillItems();  // ปรับจำนวนแถวว่างให้พอดีขนาด
  fitPaper();
  updateHint();
}

const VOID_HINT = 'บิลนี้ถูกยกเลิกแล้ว — พิมพ์ไม่ได้ (กู้คืนได้ที่หน้าประวัติ)';
const A5_HINT = 'A5 แนวตั้ง: ใส่กระดาษ A4 และพิมพ์ตามปกติ บิลจะออกมาตะแคงอยู่ครึ่งบน — ตัดตามเส้นประแล้วหมุนใบ (ถ้าจะส่ง PDF เข้า LINE ให้เลือก A4)';
const A5_FULL_HINT = 'รายการเยอะเกินกว่าจะลง A5 ได้ครบ — กรุณาเลือก A4';
let a5Overflow = false;

/** ข้อความใต้ปุ่ม: บิลยกเลิกสำคัญกว่าคำอธิบายขนาดกระดาษ */
function updateHint() {
  const voided = document.body.classList.contains('bill-voided');
  const a5 = document.body.classList.contains('size-a5');
  document.getElementById('size-hint').textContent = voided ? VOID_HINT : (a5 ? (a5Overflow ? A5_FULL_HINT : A5_HINT) : '');
}

async function render() {
  const billId = getUrlParam('billId');
  if (!billId) { document.getElementById('party-shop').textContent = 'ไม่พบเลขที่บิล'; return; }

  showLoading('กำลังเตรียมเอกสาร...');
  try {
    const [{ bill, items }, settings] = await Promise.all([getBill(billId), getSettings().catch(() => null)]);
    applySettings(settings);
    applyBill(bill, items);
    fitPaper();
    updateHint();
  } catch (e) {
    document.getElementById('party-shop').textContent = 'โหลดบิลไม่สำเร็จ: ' + e.message;
  } finally {
    hideLoading();
  }
}

/** ย่อกระดาษ A4 (210mm) ให้พอดีความกว้างจอมือถือ — พรีวิวเหมือน PDF ทั้งหน้า ไม่ตัดคำ/ล้นขอบ */
function fitPaper() {
  const paper = document.getElementById('paper');
  const stage = document.querySelector('.doc-stage');
  if (!paper || !stage) return;
  paper.style.zoom = '1';
  fitA5Content(paper);
  const cs = getComputedStyle(stage);
  const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const avail = stage.clientWidth - padX;
  const pw = paper.offsetWidth; // ความกว้าง A4 จริง (~794px)
  if (pw > avail + 1) paper.style.zoom = avail / pw;
}
window.addEventListener('resize', fitPaper);

/** A5 สูงตายตัว: รายการเยอะให้ย่อเนื้อหาลงจนช่องเซ็นและท้ายบิลอยู่ครบ */
function fitA5Content(paper) {
  const body = document.getElementById('paper-body');
  body.style.width = body.style.transform = '';
  a5Overflow = false;
  if (!document.body.classList.contains('size-a5')) return;
  const cs = getComputedStyle(paper);
  const avail = paper.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  let k = 1;
  while (body.offsetHeight * k > avail) {
    k = Math.round((k - 0.02) * 100) / 100;
    if (k < A5_MIN_SCALE) { a5Overflow = true; return; }
    body.style.width = (100 / k) + '%';
    body.style.transform = `scale(${k})`;
  }
}

function applySettings(s) {
  if (!s) return;
  if (s.storeName) document.getElementById('biz-name').textContent = s.storeName;
  document.getElementById('biz-tag').textContent = s.tagline || '';
  document.getElementById('biz-tel').textContent = s.phone ? ('โทร. ' + s.phone) : '';
  if (s.logoBase64) document.getElementById('biz-logo').src = s.logoBase64;
}

function applyBill(bill, items) {
  const isReceipt = bill.docType === 'receipt';
  const stage = document.getElementById('doc-stage');
  stage.setAttribute('data-doc', bill.docType || 'delivery');
  document.title = `${isReceipt ? 'ใบเสร็จรับเงิน' : 'ใบส่งของ'} ${bill.billId} — บ้านกัปตัน`;

  document.getElementById('doc-title').textContent = isReceipt ? 'ใบเสร็จรับเงิน' : 'ใบส่งของ';
  document.getElementById('party-label').textContent = isReceipt ? 'ได้รับเงินจาก' : 'ส่งให้ร้าน';
  document.getElementById('party-shop').textContent = bill.shopName || '-';
  document.getElementById('doc-no').textContent = bill.billId || '-';
  document.getElementById('doc-date').textContent = thaiShortDate(bill.date);

  // ที่อยู่ + เลขประจำตัวผู้เสียภาษี (เฉพาะใบเสร็จ — เว้นบรรทัดว่างไว้เขียนมือได้ถ้าไม่กรอก)
  const addrRow = document.getElementById('party-address-row');
  const taxRow = document.getElementById('party-taxid-row');
  addrRow.hidden = !isReceipt;
  taxRow.hidden = !isReceipt;
  if (isReceipt) {
    document.getElementById('party-address').textContent = (bill.shopAddress || '').replace(/\r?\n/g, ' ') || ' ';
    document.getElementById('party-taxid').textContent = bill.shopTaxId || ' ';
  }

  // รายการ (เติมแถวว่างตามขนาดกระดาษ)
  curItems = items || [];
  fillItems();

  // ยอดรวม
  const total = Number(bill.totalAmount) || (items || []).reduce((s, it) => s + (Number(it.amount) || 0), 0);
  document.getElementById('tot-amt').textContent = formatMoney(total);
  document.getElementById('tot-words').innerHTML = isReceipt ? `( ${bahtText(total)} )` : '';

  // ช่องเซ็น
  document.getElementById('signs').innerHTML = isReceipt ? signsReceipt() : signsDelivery();

  // บิลที่ยกเลิกแล้ว: ดูย้อนหลังได้ แต่ประทับตรา "ยกเลิก" และพิมพ์ไม่ได้
  applyVoided(bill.status === 'voided');
}

function applyVoided(isVoided) {
  document.body.classList.toggle('bill-voided', isVoided);
  const paper = document.getElementById('paper');
  const old = paper.querySelector('.void-stamp');
  if (old) old.remove();
  if (!isVoided) return;
  const stamp = document.createElement('div');
  stamp.className = 'void-stamp';
  stamp.textContent = 'ยกเลิก';
  paper.appendChild(stamp);
  updateHint();
}

function signBox(role) {
  return `
    <div class="sign">
      <div class="line"></div>
      <div class="role">${role}</div>
      <div class="paren">( .................................. )</div>
      <div class="date">วันที่ ......./......./..........</div>
    </div>`;
}
function signsDelivery() {
  return signBox('ผู้ส่งสินค้า') + signBox('ผู้รับสินค้า');
}
function signsReceipt() {
  return signBox('ผู้ส่งของ') + signBox('ผู้รับเงิน');
}

// ---------- utils ----------
function trimNum(v) {
  const n = Number(v);
  if (isNaN(n)) return v;
  return Number.isInteger(n) ? String(n) : n.toLocaleString('th-TH', { maximumFractionDigits: 2 });
}
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
