// Lưu trữ cho môi trường serverless (Vercel): session và tài khoản nằm trong Redis (Upstash, gọi qua REST).
// Chạy local không khai báo biến môi trường Redis thì file này không làm gì cả.
const session = require('express-session');
const users = require('./users');

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const enabled = Boolean(URL_ && TOKEN);

async function redis(...command) {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(command)
  });
  const body = await res.json();
  if (!res.ok || body.error) throw new Error('Redis: ' + (body.error || res.status));
  return body.result;
}

class RedisStore extends session.Store {
  get(sid, cb) {
    redis('GET', 'akio:sess:' + sid).then(v => cb(null, v ? JSON.parse(v) : null), cb);
  }
  set(sid, data, cb) {
    const ttl = Math.ceil((data.cookie.originalMaxAge || 86400000) / 1000);
    redis('SET', 'akio:sess:' + sid, JSON.stringify(data), 'EX', ttl).then(() => cb(), cb);
  }
  destroy(sid, cb) {
    redis('DEL', 'akio:sess:' + sid).then(() => cb(), cb);
  }
}

// Nạp dữ liệu tài khoản trước khi xử lý, ghi lại Redis trước khi trả lời.
async function syncUsers(req, res, next) {
  try {
    users.hydrate(await redis('GET', 'akio:users'));
  } catch (e) { return next(e); }

  const json = res.json.bind(res);
  res.json = body => {
    res.json = json;
    const pending = users.takePending();
    if (!pending) return json(body);
    redis('SET', 'akio:users', pending).then(
      () => json(body),
      err => {
        console.error('[users] Không ghi được dữ liệu:', err.message);
        res.status(500);
        json({ error: { message: 'Có lỗi xảy ra, vui lòng thử lại sau.' } });
      }
    );
    return res;
  };
  next();
}

module.exports = { enabled, RedisStore, syncUsers };
