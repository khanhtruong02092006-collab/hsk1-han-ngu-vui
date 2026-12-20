# 🏮 Hán Ngữ Vui — Học Tiếng Trung HSK 1 Cơ Bản

Trang web học tiếng Trung HSK 1 (phiên bản 3.0) được thiết kế dành riêng cho người Việt mới bắt đầu. Ứng dụng chạy hoàn toàn trên trình duyệt bằng **HTML, CSS và JavaScript thuần**, không cần cài đặt môi trường hay backend.

## ✨ Tính năng nổi bật

- **📚 8 chủ đề từ vựng cốt lõi (269 thẻ từ):** Chia nhỏ hợp lý để không gây choáng ngợp; các cặp từ đối nghĩa và nhóm từ (`大 / 小`, `上 / 下`, `这 / 这儿`, `一 ~ 十`...) được tách thành từng thẻ riêng kèm ghi chú liên tưởng.
- **🎨 Tô màu thanh điệu tự động (Tone Colors):** Tự động phân tách âm tiết Pinyin và tô màu theo 4 thanh điệu + thanh nhẹ kèm bảng chú thích có âm thanh nghe mẫu:
  - **Thanh 1 (`ˉ`)**: Đỏ san hô
  - **Thanh 2 (`ˊ`)**: Xanh lá ngọc
  - **Thanh 3 (`ˇ`)**: Xanh dương
  - **Thanh 4 (`ˋ`)**: Tím
  - **Thanh nhẹ (`·`)**: Xám
- **🃏 Flashcard lật 3D thông minh:**
  - Mặt trước: Chữ Hán cỡ lớn + phát âm chuẩn bản xứ (`zh-CN`) với 2 tốc độ **Đọc thường (1.0x)** và **Đọc chậm (0.7x)**.
  - Mặt sau: Pinyin tô màu thanh điệu, nghĩa tiếng Việt và **1 câu ví dụ siêu cơ bản** có phát âm.
  - Hỗ trợ phím tắt: `Space` (lật thẻ), `←` / `→` (chuyển thẻ), `A` (nghe phát âm).
- **✍️ Tập viết chữ Hán (Stroke Order):** Tích hợp `Hanzi Writer` trên khung ô chữ điền (田字格), hỗ trợ xem hoạt ảnh thứ tự nét, tự tô nét bằng chuột/cảm ứng, ẩn/hiện nét mờ và thưởng điểm XP.
- **🎯 Trắc nghiệm nhanh (Quiz) & 🧩 Game ghép thẻ (Matching Game):** Luyện phản xạ nghe – đọc – ghép cặp tính giờ, có âm thanh phản hồi nhẹ nhàng và pháo giấy (Confetti) khi hoàn thành.
- **🏆 Gamification & Lưu tiến độ:** Theo dõi tiến độ (%) từng chủ đề, điểm kinh nghiệm (XP), chuỗi ngày học (Streak), 8 huy hiệu hoàn thành chủ đề và tự động lưu vào `localStorage`.
- **🔍 Tìm kiếm & Lọc nhanh:** Tìm theo Chữ Hán, Pinyin có dấu/không dấu hoặc nghĩa tiếng Việt; lọc theo `Tất cả / Chưa thuộc / Cần ôn lại / Đã thuộc`.

## 📂 Cấu trúc thư mục

```text
HSK1 3.0/
├── index.html      # Giao diện chính của ứng dụng
├── styles.css      # Thiết kế UI/UX, bảng màu thanh điệu & responsive
├── app.js          # Logic Flashcard, tô màu Pinyin, Hanzi Writer, Quiz, Ghép thẻ & localStorage
├── data/
│   └── vocab.js    # Dữ liệu 8 chủ đề & 269 từ vựng (dễ dàng mở rộng)
└── README.md       # Tài liệu hướng dẫn dự án
```

## 🚀 Cách chạy ứng dụng

1. Mở trực tiếp tệp `index.html` bằng trình duyệt bất kỳ (Chrome, Edge, Safari, Firefox).
2. *(Khuyên dùng)* Nếu muốn nghe giọng đọc tiếng Trung chuẩn nhất, hãy sử dụng trình duyệt Chrome/Edge và bật kết nối Internet để tải font chữ và dữ liệu nét viết từ `Hanzi Writer`.

## ➕ Cách thêm từ vựng mới

Mở tệp `data/vocab.js` và thêm đối tượng mới vào mảng `window.HSK_VOCAB`:

```js
{
  id: "t1_17",
  topicId: 1, // Mã chủ đề từ 1 đến 8
  hanzi: "欢迎",
  pinyin: "huānyíng",
  meaning: "hoan nghênh, chào đón",
  pairNote: "(Tùy chọn) Ghi chú cặp từ liên quan",
  example: {
    hanzi: "欢迎你来北京！",
    pinyin: "Huānyíng nǐ lái Běijīng!",
    meaning: "Chào mừng bạn đến Bắc Kinh!"
  }
}
```
