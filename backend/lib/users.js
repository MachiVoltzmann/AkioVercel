
// Kho tài khoản người dùng.
// Lưu trữ bằng JSON, không sử dụng Database.
// Mật khẩu được băm bằng scrypt và salt ngẫu nhiên.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Cho phép cấu hình đường dẫn lưu dữ liệu khi deploy
const FILE = process.env.USERS_FILE ||
  path.join(__dirname, '..', 'data', 'users.json');

const KEYLEN = 64;

let db = {
  users: {},
  orders: {}
};

let loaded = false;

// ==================== ĐỌC DỮ LIỆU JSON ====================

function load() {
  if (loaded) return;

  try {
    const raw = JSON.parse(
      fs.readFileSync(FILE, 'utf8')
    );

    // Kiểm tra cấu trúc dữ liệu JSON
    const isObject = value =>
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value);

    if (
      !isObject(raw) ||
      !isObject(raw.users) ||
      !isObject(raw.orders)
    ) {
      throw new Error('Cấu trúc dữ liệu JSON không hợp lệ.');
    }

    db = {
      users: raw.users,
      orders: raw.orders
    };

  } catch (e) {

    // Chỉ tạo dữ liệu trống nếu file chưa tồn tại
    if (e.code === 'ENOENT') {
      db = {
        users: {},
        orders: {}
      };
    } else {
      console.error(
        '[users] Không đọc được dữ liệu:',
        e.message
      );

      // Không ghi đè dữ liệu cũ khi file bị lỗi
      throw e;
    }
  }

  loaded = true;
}

// ==================== LƯU TRỮ TỪ XA (VERCEL) ====================

// Khi dùng Redis (lib/remote.js), dữ liệu được nạp bằng hydrate()
// và save() chỉ giữ bản chờ ghi để remote.js gửi đi.
let remote = false;
let pending = null;

function hydrate(json) {
  remote = true;
  const raw = json ? JSON.parse(json) : { users: {}, orders: {} };
  db = { users: raw.users, orders: raw.orders };
  loaded = true;
}

function takePending() {
  const data = pending;
  pending = null;
  return data;
}

// ==================== GHI DỮ LIỆU JSON ====================

function save() {
  if (remote) {
    pending = JSON.stringify(db);
    return;
  }

  const tmp = FILE + '.tmp';

  try {
    // Tạo thư mục lưu trữ nếu chưa tồn tại
    fs.mkdirSync(path.dirname(FILE), {
      recursive: true
    });

    // Ghi vào file tạm trước
    fs.writeFileSync(
      tmp,
      JSON.stringify(db, null, 2),
      { encoding: 'utf8', mode: 0o600 } // chỉ tài khoản chạy server đọc/ghi được
    );

    // Thay thế file chính sau khi ghi thành công
    fs.renameSync(tmp, FILE);

    // Đảm bảo quyền 600 kể cả với file cũ đã tạo trước đây (Windows bỏ qua bước này)
    try { fs.chmodSync(FILE, 0o600); } catch (_) {}

  } catch (e) {

    // Dọn file tạm nếu xảy ra lỗi
    try {
      fs.unlinkSync(tmp);
    } catch (_) {
      // File tạm có thể chưa tồn tại
    }

    console.error(
      '[users] Không ghi được dữ liệu:',
      e.message
    );

    // Chuyển lỗi về API để xử lý
    throw e;
  }
}

// ==================== XỬ LÝ EMAIL ====================

const normEmail = e =>
  String(e || '').trim().toLowerCase();

// ==================== BẢO MẬT MẬT KHẨU ====================

function hashPassword(
  password,
  salt = crypto.randomBytes(16).toString('hex')
) {
  const hash = crypto
    .scryptSync(String(password), salt, KEYLEN)
    .toString('hex');

  return { salt, hash };
}

function checkPassword(password, user) {
  const { hash } = hashPassword(
    password,
    user.salt
  );

  return crypto.timingSafeEqual(
    Buffer.from(hash, 'hex'),
    Buffer.from(user.hash, 'hex')
  );
}

// Không trả hash hoặc salt về Frontend
const publicUser = u =>
  u
    ? {
        name: u.name,
        email: u.email
      }
    : null;

// ==================== QUẢN LÝ TÀI KHOẢN ====================

function findByEmail(email) {
  load();

  return db.users[normEmail(email)] || null;
}

function createUser({ name, email, password }) {
  load();

  const key = normEmail(email);

  // Không cho phép đăng ký trùng email
  if (db.users[key]) return null;

  const { salt, hash } = hashPassword(password);

  db.users[key] = {
    name: String(name).trim(),
    email: key,
    salt,
    hash,
    createdAt: new Date().toISOString(),
    orderCodes: []
  };

  try {
    save();
  } catch (e) {

    // Khôi phục RAM nếu lưu JSON thất bại
    delete db.users[key];

    throw e;
  }

  return db.users[key];
}

function verify(email, password) {
  const u = findByEmail(email);

  if (!u) {
    hashPassword(password);
    return null;
  }

  return checkPassword(password, u)
    ? u
    : null;
}

// ==================== QUẢN LÝ ĐƠN HÀNG ====================

function addOrder(email, order) {
  const u = findByEmail(email);

  if (!u) {
    throw new Error(
      'Không tìm thấy tài khoản để lưu đơn hàng.'
    );
  }

  // Không ghi đè đơn hàng có cùng mã
  if (db.orders[order.code]) {
    throw new Error('Mã đơn hàng đã tồn tại.');
  }

  // Sao lưu trạng thái trước khi thay đổi
  const oldCodes = [...u.orderCodes];

  db.orders[order.code] = order;

  if (!u.orderCodes.includes(order.code)) {
    u.orderCodes.unshift(order.code);
  }

  try {
    save();
  } catch (e) {

    // Khôi phục dữ liệu nếu ghi file thất bại
    u.orderCodes = oldCodes;

    delete db.orders[order.code];

    throw e;
  }
}

// Lấy danh sách đơn hàng của tài khoản
function ordersOf(email) {
  const u = findByEmail(email);

  if (!u) return [];

  return u.orderCodes
    .map(code => db.orders[code])
    .filter(Boolean);
}

// Chỉ trả đơn hàng thuộc tài khoản hiện tại
function orderOf(email, code) {
  const u = findByEmail(email);

  return u && u.orderCodes.includes(code)
    ? db.orders[code] || null
    : null;
}

// Cập nhật một đơn của tài khoản (vd. huỷ đơn).
// Trả về đơn sau khi cập nhật, hoặc null nếu đơn không thuộc tài khoản này.
function updateOrder(email, code, changes) {
  const u = findByEmail(email);

  if (!u || !u.orderCodes.includes(code) || !db.orders[code]) {
    return null;
  }

  // Sao lưu đơn cũ để khôi phục nếu ghi file thất bại
  const oldOrder = db.orders[code];

  db.orders[code] = { ...oldOrder, ...changes };

  try {
    save();
  } catch (e) {
    db.orders[code] = oldOrder;
    throw e;
  }

  return db.orders[code];
}

// ==================== HỖ TRỢ KIỂM THỬ ====================

function _reset() {
  db = {
    users: {},
    orders: {}
  };

  loaded = true;
}

// ==================== EXPORT ====================

module.exports = {
  normEmail,
  publicUser,
  findByEmail,
  createUser,
  verify,
  addOrder,
  ordersOf,
  orderOf,
  updateOrder,
  FILE,
  hydrate,
  takePending,
  _reset
};
