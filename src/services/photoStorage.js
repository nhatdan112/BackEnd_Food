const fs = require('fs');
const path = require('path');
const env = require('../config/env');
const PhotoBlob = require('../models/PhotoBlob');

/// Lưu & phục vụ ảnh người dùng đóng góp. Hai chế độ (PHOTO_STORAGE):
///  - db   (mặc định): lưu trong MongoDB (collection photoblobs) — chạy được trên MỌI nền tảng kể cả serverless chỉ-đọc.
///  - disk: lưu tệp tại UPLOADS_DIR — chỉ dùng khi chạy máy chủ thường có ổ đĩa bền vững (vd. VPS, máy cá nhân).
/// Đường dẫn công khai của ảnh luôn là /uploads/places/<placeId>/<tên>.<ext> ở cả hai chế độ.
const isDb = () => env.photoStorage !== 'disk';
const SAFE_URL = /^\/uploads\/places\/[a-f0-9]{24}\/[a-f0-9]{24}\.(jpg|png|webp)$/;

async function save({ placeId, name, mimeType, buffer }) {
  const url = `/uploads/places/${placeId}/${name}`;
  if (isDb()) {
    await PhotoBlob.create({ url, mimeType, data: buffer });
  } else {
    const dir = path.join(env.uploadsDir, 'places', placeId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), buffer);
  }
  return url;
}

async function remove(url) {
  if (!SAFE_URL.test(String(url))) return;
  if (isDb()) await PhotoBlob.deleteOne({ url });
  else fs.rmSync(path.join(env.uploadsDir, url.replace('/uploads/', '')), { force: true });
}

/// Middleware phục vụ ảnh: chế độ db đọc từ MongoDB; chế độ disk nhường cho express.static (next()).
async function serve(req, res, next) {
  if (!isDb()) return next();
  try {
    if (!SAFE_URL.test(req.path)) return res.status(404).end();
    const blob = await PhotoBlob.findOne({ url: req.path });
    if (!blob) return res.status(404).end();
    res.set({
      'Content-Type': blob.mimeType,
      'Cache-Control': 'public, max-age=604800, immutable', // tên tệp ngẫu nhiên, nội dung không đổi
      'X-Content-Type-Options': 'nosniff',
    });
    return res.send(blob.data);
  } catch (err) {
    return next(err);
  }
}

module.exports = { save, remove, serve, SAFE_URL };
