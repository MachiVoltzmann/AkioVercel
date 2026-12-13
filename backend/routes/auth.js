// API tài khoản (mục 6 của API.md)
//   GET  /api/auth/me        → người đang đăng nhập hoặc null
//   POST /api/auth/register  → tạo tài khoản + đăng nhập luôn
//   POST /api/auth/login     → đăng nhập
//   POST /api/auth/logout    → đăng xuất (giữ nguyên giỏ hàng)

const express = require('express');
const { ApiError } = require('../lib/errors');
const { RULES } = require('../lib/validate');
const users = require('../lib/users');

const router = express.Router();

// ---- Chống đoán mật khẩu: tối đa 5 lần sai / 10 phút cho mỗi (IP + email) ----
// Khoá theo cả IP và email: người khác cố tình nhập sai từ máy của họ
// sẽ KHÔNG khoá được chủ tài khoản đăng nhập từ máy khác.
// (Giới hạn tổng số lần thử theo IP nằm ở server.js → lib/security.js)
const MAX_FAILS = 5, WINDOW_MS = 10 * 60 * 1000, MAX_KEYS = 10000;
const fails = new Map(); // "ip|email" → { count, until }
const failKey = (req, email) => `${req.ip || ''}|${email}`;
function tooManyFails(key) {
  const f = fails.get(key);
  if (!f) return false;
  if (Date.now() > f.until) { fails.delete(key); return false; }
  return f.count >= MAX_FAILS;
}
function addFail(key) {
  const f = fails.get(key);
  if (!f || Date.now() > f.until) {
    if (!f && fails.size >= MAX_KEYS) fails.delete(fails.keys().next().value); // không để bộ nhớ tăng mãi
    fails.set(key, { count: 1, until: Date.now() + WINDOW_MS });
  } else f.count++;
}

// ---- Quy tắc mật khẩu ----
// Ít nhất 8 ký tự, có cả chữ và số, không trùng email, không nằm trong danh sách mật khẩu phổ biến.
const COMMON_PASSWORDS = new Set([
  '12345678', '123456789', '1234567890', '87654321', '11111111', '00000000', '88888888', '66668888',
  'password', 'password1', 'password123', 'passw0rd', 'qwerty123', 'qwertyuiop', 'abc12345', 'abcd1234',
  'a1234567', '1qaz2wsx', 'iloveyou', 'iloveyou1', 'admin123', 'welcome1', 'matkhau1', 'matkhau123',
  'anhyeuem', 'anhyeuem1', 'emyeuanh', 'emyeuanh1', 'zxcvbnm1', 'asdfghjk', 'akio1234'
]);
function passwordError(password, email) {
  if (password.length < 8) return 'Mật khẩu cần ít nhất 8 ký tự.';
  if (password.length > 100) return 'Mật khẩu tối đa 100 ký tự.';
  if (!/[A-Za-zÀ-ỹ]/.test(password) || !/\d/.test(password)) return 'Mật khẩu cần có cả chữ và số.';
  const low = password.toLowerCase();
  if (COMMON_PASSWORDS.has(low)) return 'Mật khẩu này quá phổ biến, vui lòng chọn mật khẩu khác.';
  if (email && (low === email || low === email.split('@')[0])) return 'Mật khẩu không được trùng với email.';
  return '';
}


// Tạo lại Session ID khi đăng nhập hoặc đăng ký.
// Giữ giỏ hàng nhưng không giữ đơn hàng của tài khoản khác.
function startSession(req, user) {
  return new Promise((resolve, reject) => {

    const oldUser = req.session.user;

    // Kiểm tra người dùng có chuyển sang tài khoản khác không
    const switchedAccount =
      oldUser && oldUser.email !== user.email;

    // Giữ lại giỏ hàng hiện tại
    const keep = {
      cart: req.session.cart || [],

      // Không cho tài khoản mới xem đơn của tài khoản cũ
      orders: switchedAccount
        ? {}
        : (req.session.orders || {})
    };

    // Tạo Session ID mới để chống chiếm phiên
    req.session.regenerate(err => {
      if (err) return reject(err);

      req.session.cart = keep.cart;
      req.session.orders = keep.orders;

      // Chỉ lưu thông tin tài khoản an toàn
      req.session.user = users.publicUser(user);

      resolve();
    });
  });
}


const str = v => (typeof v === 'string' ? v : '');

function checkBody(req) {
  const b = req.body;
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new ApiError('Dữ liệu gửi lên không hợp lệ.', 400);
  return b;
}

router.get('/me', (req, res) => {
  res.json({ data: req.session.user || null });
});

router.post('/register', async (req, res, next) => {
  try {
    const b = checkBody(req);
    const name = str(b.name).trim(), email = users.normEmail(str(b.email)), password = str(b.password);
    const f = {};
    if (name.length < 2) f.name = 'Vui lòng nhập họ tên.';
    else if (name.length > 60) f.name = 'Họ tên tối đa 60 ký tự.';
    if (!RULES.email.test(email)) f.email = 'Email không đúng định dạng.';
    const pwErr = passwordError(password, email);
    if (pwErr) f.password = pwErr;
    if (Object.keys(f).length) throw new ApiError('Vui lòng kiểm tra lại thông tin.', 422, f);

    const user = users.createUser({ name, email, password });
    if (!user) throw new ApiError('Email này đã được đăng ký.', 409, { email: 'Email này đã được đăng ký. Bạn hãy đăng nhập.' });

    await startSession(req, user);
    res.status(201).json({ data: users.publicUser(user) });
  } catch (err) { next(err); }
});

router.post('/login', async (req, res, next) => {
  try {
    const b = checkBody(req);
    const email = users.normEmail(str(b.email)), password = str(b.password);
    if (!email || !password) throw new ApiError('Vui lòng nhập email và mật khẩu.', 422);
    const key = failKey(req, email);
    if (tooManyFails(key)) throw new ApiError('Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau 10 phút.', 429);

    const user = users.verify(email, password);
    if (!user) { addFail(key); throw new ApiError('Email hoặc mật khẩu không đúng.', 401); }

    fails.delete(key);
    await startSession(req, user);
    res.json({ data: users.publicUser(user) });
  } catch (err) { next(err); }
});

router.post('/logout', (req, res, next) => {
  // Giữ giỏ hàng để khách tiếp tục mua
  const cart = req.session.cart || [];
  // Tạo session ID mới: mã phiên cũ (nếu bị lộ) không còn dùng được nữa.
  // Phiên mới không có user và không có đơn hàng → người sau trên cùng máy
  // không xem được đơn (có địa chỉ, SĐT) của người trước.
  req.session.regenerate(err => {
    if (err) return next(err);
    req.session.cart = cart;
    req.session.orders = {};
    req.session.user = null;
    res.json({ data: null });
  });
});

router._resetFails = () => fails.clear(); // chỉ dùng trong test
module.exports = router;
