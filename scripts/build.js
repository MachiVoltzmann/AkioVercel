// Vercel phục vụ file tĩnh từ public/: chỉ chép đúng những gì server.js cho phép ở local.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.join(root, 'public');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
const pages = fs.readdirSync(root).filter(f => f.endsWith('.html'));
for (const name of [...pages, 'css', 'js', 'images']) {
  fs.cpSync(path.join(root, name), path.join(out, name), { recursive: true });
}
