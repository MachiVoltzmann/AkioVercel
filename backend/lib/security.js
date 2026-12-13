// Các lớp bảo mật dùng chung cho server.js (không cần cài thêm thư viện):
//   - securityHeaders: header bảo mật cho mọi phản hồi (chống clickjacking, XSS, đoán kiểu file…)
//   - rateLimit: giới hạn số yêu cầu theo IP (chống dò mật khẩu, tạo tài khoản rác)

// ==================== HEADER BẢO MẬT ====================

// Chỉ cho phép tải tài nguyên từ chính website + Google Fonts (trang đang dùng font Inter, Be Vietnam Pro).
const CSP = [
  "default-src 'self'",
  "script-src 'self'",                                         // không cho chạy script lạ / script chèn vào trang
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", // trang có dùng thuộc tính style="…"
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",                                        // fetch chỉ gọi API của chính server
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"                                     // không cho trang khác nhúng website vào iframe
].join('; ');

function securityHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Frame-Options', 'DENY');                    // chống clickjacking cho trình duyệt cũ
  res.setHeader('X-Content-Type-Options', 'nosniff');          // không cho trình duyệt đoán kiểu file
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  // HSTS chỉ có ý nghĩa khi chạy HTTPS (production)
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
}

// ==================== GIỚI HẠN SỐ YÊU CẦU THEO IP ====================

/**
 * Tạo middleware giới hạn: mỗi IP tối đa `max` yêu cầu trong `windowMs`.
 * Vượt quá → 429 kèm header Retry-After.
 * @param {{ windowMs: number, max: number, message: string }} opt
 */
function rateLimit({ windowMs, max, message }) {
  const hits = new Map(); // ip → { count, until }
  const MAX_KEYS = 10000;  // tránh bị làm đầy bộ nhớ

  // Dọn các IP đã hết hạn mỗi phút
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [ip, h] of hits) if (now > h.until) hits.delete(ip);
  }, 60 * 1000);
  timer.unref(); // không giữ tiến trình Node chạy mãi (vd. khi chạy test)

  const limiter = (req, res, next) => {
    const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
    const now = Date.now();
    let h = hits.get(ip);
    if (!h || now > h.until) {
      if (!h && hits.size >= MAX_KEYS) hits.delete(hits.keys().next().value); // bỏ IP cũ nhất
      h = { count: 0, until: now + windowMs };
      hits.set(ip, h);
    }
    h.count++;
    if (h.count > max) {
      res.setHeader('Retry-After', Math.ceil((h.until - now) / 1000));
      return res.status(429).json({ error: { message } });
    }
    next();
  };
  limiter.reset = () => hits.clear(); // dùng trong test
  return limiter;
}

module.exports = { securityHeaders, rateLimit, CSP };
