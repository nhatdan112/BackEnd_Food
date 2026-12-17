const mongoose = require('mongoose');

/// Nội dung nhị phân của ảnh do người dùng đóng góp (khi PHOTO_STORAGE=db, mặc định). Tách khỏi `PlacePhoto` để các truy vấn
/// danh sách/kiểm duyệt không phải tải cả ảnh. Dùng MongoDB thay cho đĩa vì các nền tảng serverless (Vercel, AWS Lambda...)
/// có hệ thống file CHỈ ĐỌC / tạm thời — không thể lưu tệp lên đó.
const blobSchema = new mongoose.Schema(
  {
    url: { type: String, required: true, unique: true }, // vd. /uploads/places/<id>/<tên>.jpg — cũng là đường dẫn phục vụ ảnh
    mimeType: { type: String, required: true, enum: ['image/jpeg', 'image/png', 'image/webp'] },
    data: { type: Buffer, required: true },
  },
  { timestamps: true },
);

module.exports = mongoose.model('PhotoBlob', blobSchema);
