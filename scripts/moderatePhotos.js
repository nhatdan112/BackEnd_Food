/// Công cụ dòng lệnh cho người duyệt ảnh quán do người dùng đóng góp.
///   node scripts/moderatePhotos.js stats                  # thống kê theo trạng thái
///   node scripts/moderatePhotos.js list [pending|hidden]  # liệt kê ảnh chờ duyệt (mặc định) hoặc bị ẩn do báo cáo
///   node scripts/moderatePhotos.js approve <photoId>      # duyệt → hiển thị công khai
///   node scripts/moderatePhotos.js reject <photoId>       # từ chối/gỡ → xoá khỏi quán và xoá file
require('dotenv').config();
const mongoose = require('mongoose');
const env = require('../src/config/env');
const Place = require('../src/models/Place');
const PlacePhoto = require('../src/models/PlacePhoto');
const { approvePhoto, rejectPhoto } = require('../src/services/photoAdmin');

async function run() {
  const [cmd, arg] = process.argv.slice(2);
  await mongoose.connect(env.mongodbUri);
  try {
    if (cmd === 'stats') {
      const rows = await PlacePhoto.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]);
      console.table(Object.fromEntries(rows.map((r) => [r._id, r.n])));
    } else if (cmd === 'list') {
      const status = arg === 'hidden' ? 'hidden' : 'pending';
      const photos = await PlacePhoto.find({ status }).sort({ createdAt: 1 }).limit(100).lean();
      console.log(`${photos.length} ảnh trạng thái "${status}":`);
      for (const p of photos) {
        console.log(`- ${p._id}  ${p.url}  cách quán: ${p.distanceMeters ?? '?'} m  báo cáo: ${(p.reports || []).length}  lý do: ${(p.moderation && p.moderation.reason) || ''}`);
      }
    } else if (cmd === 'approve' || cmd === 'reject') {
      const photo = await PlacePhoto.findById(arg);
      if (!photo) throw new Error('Không tìm thấy ảnh với id này.');
      const place = await Place.findById(photo.place);
      if (cmd === 'approve') await approvePhoto(photo, place);
      else await rejectPhoto(photo, place);
      console.log(`Đã ${cmd === 'approve' ? 'duyệt' : 'từ chối'} ảnh ${arg}.`);
    } else {
      console.log('Cú pháp: stats | list [pending|hidden] | approve <id> | reject <id>');
    }
  } finally {
    await mongoose.disconnect();
  }
}

run().catch((e) => { console.error('Lỗi:', e.message); process.exit(1); });
