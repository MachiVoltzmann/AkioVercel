// Trang xác nhận đơn hàng: GET /api/orders/:code, mã đơn nằm trên địa chỉ: order-success.html#<mã đơn>
// Huỷ đơn: POST /api/orders/:code/cancel (chỉ khi đơn đang "Chờ xác nhận")
const box = document.getElementById('ok');
const PAY = { cod: 'Thanh toán khi nhận hàng (COD)', bank: 'Chuyển khoản ngân hàng' };
const STATUS = { pending: 'Chờ xác nhận', confirmed: 'Đã xác nhận', shipping: 'Đang giao', done: 'Hoàn tất', cancelled: 'Đã huỷ' };
const fmtTime = t => t ? new Date(t).toLocaleString('vi-VN') : '';

async function load() {
  const code = decodeURIComponent(location.hash.slice(1));
  if (!code) { notFound('Thiếu mã đơn hàng.'); return; }
  try {
    render(await API.getOrder(code));
  } catch (e) {
    notFound(e.status === 404 ? (User.get() ? 'Không tìm thấy đơn hàng này trong tài khoản của bạn.' : 'Không tìm thấy đơn hàng. Nếu bạn đặt đơn khi đã đăng nhập, hãy đăng nhập để xem lại.') : e.message);
  }
}

function render(o) {
  const c = o.customer || {};
  const time = fmtTime(o.createdAt);
  const cancelled = o.status === 'cancelled';
  const canCancel = o.status === 'pending';

  const top = cancelled
    ? `<div class="ok-ic is-cancelled" aria-hidden="true">✕</div>
       <h1>Đơn hàng đã huỷ</h1>
       <p>Đơn hàng này đã được huỷ${o.cancelledAt ? ' lúc ' + esc(fmtTime(o.cancelledAt)) : ''}. Bạn sẽ không bị tính phí cho đơn này.</p>`
    : `<div class="ok-ic" aria-hidden="true">✓</div>
       <h1>Đặt hàng thành công!</h1>
       <p>Cảm ơn ${esc(c.name || 'bạn')}. Chúng tôi sẽ gọi đến số ${esc(c.phone || '')} để xác nhận đơn trong thời gian sớm nhất.</p>`;

  box.innerHTML = `
    <div class="ok-top">
      ${top}
      <div class="ok-code">Mã đơn: ${esc(o.code)}</div>
      <p class="ok-status">Trạng thái: <span class="ol-st${cancelled ? ' is-cancelled' : ''}">${esc(STATUS[o.status] || o.status || '')}</span></p>
    </div>
    <div class="ok-grid">
      <div class="ok-box"><h3>Giao đến</h3><p><b>${esc(c.name || '')}</b> · ${esc(c.phone || '')}</p><p>${esc(c.address || '')}${c.city ? ', ' + esc(c.city) : ''}</p>${c.email ? `<p>${esc(c.email)}</p>` : ''}${c.note ? `<p><i>Ghi chú: ${esc(c.note)}</i></p>` : ''}</div>
      <div class="ok-box"><h3>Thanh toán</h3><p>${esc(PAY[o.payment] || o.payment || '')}</p>
        ${o.payment === 'bank' && !cancelled ? `<p>Chuyển khoản với nội dung <b>${esc(o.code)}</b>. Nhân viên sẽ gửi số tài khoản khi gọi xác nhận.</p>` : ''}
        ${time ? `<p>Đặt lúc: ${esc(time)}</p>` : ''}</div>
    </div>
    <div class="sum" style="position:static">
      <h2>Sản phẩm đã đặt</h2>
      <ul>${(o.items || []).map(i => `<li><img src="${esc(lineImg(i))}" alt=""><div><b>${esc(i.name)}</b><small>${esc(i.color || '')}${i.color ? ' · ' : ''}SL: ${i.qty}</small></div><span>${money(i.lineTotal)}</span></li>`).join('')}</ul>
      <div class="ln"><span>Tạm tính</span><span>${money(o.subtotal)}</span></div>
      <div class="ln"><span>Phí vận chuyển</span><span class="${o.shippingFee ? '' : 'free'}">${o.shippingFee ? money(o.shippingFee) : 'Miễn phí'}</span></div>
      <div class="tot" style="margin-bottom:0"><span>Tổng cộng</span><span>${money(o.total)}</span></div>
    </div>
    <p class="ok-err" id="ok-err" role="alert" hidden></p>
    <div class="ok-act">
      <a class="btn-main" href="products.html">Tiếp tục mua sắm</a>
      <a class="btn-line" href="orders.html" style="display:inline-grid;place-items:center">Đơn hàng của tôi</a>
      ${canCancel ? `<button type="button" class="btn-line btn-cancel" data-cancel="${esc(o.code)}">Huỷ đơn hàng</button>` : ''}
    </div>`;
  document.title = `Akio — Đơn hàng ${o.code}`;
}

function notFound(msg) {
  box.innerHTML = `<div class="ok-top"><h1>Không xem được đơn hàng</h1><p>${esc(msg)}</p></div><div class="ok-act"><a class="btn-main" href="products.html">Xem sản phẩm</a></div>`;
}

// Bấm "Huỷ đơn hàng" → hỏi xác nhận → gọi API → hiển thị lại đơn
box.addEventListener('click', async e => {
  const btn = e.target.closest('[data-cancel]');
  if (!btn) return;
  const code = btn.dataset.cancel;
  if (!confirm(`Bạn chắc chắn muốn huỷ đơn ${code}? Thao tác này không thể hoàn tác.`)) return;

  const err = document.getElementById('ok-err');
  err.hidden = true;
  btn.disabled = true; btn.textContent = 'Đang huỷ…';
  try {
    render(await API.cancelOrder(code));
    toast(`Đã huỷ đơn ${code}`);
  } catch (ex) {
    // Trạng thái đơn đã đổi (vd. huỷ ở máy khác) → tải lại đơn trước khi báo lỗi
    if (ex.status === 409 || ex.status === 404) await load();
    else { btn.disabled = false; btn.textContent = 'Huỷ đơn hàng'; }
    const box2 = document.getElementById('ok-err');
    if (box2) { box2.textContent = ex.message; box2.hidden = false; }
  }
});

window.addEventListener('hashchange', load);
document.addEventListener('user:change', load); // đăng nhập xong thì tải lại đơn
