# Hướng dẫn sử dụng Chip Activity

[English](../README.md)

## Cài đặt

Tải file cho máy của bạn ở trang [Releases](https://github.com/len329lehighedu/chip-activity/releases/latest):

| Máy | File |
|---|---|
| Mac, cả Apple silicon và Intel | `universal.dmg` |
| Windows | `x64-setup.exe` |
| Windows ARM | `arm64-setup.exe` |
| Linux | `.deb`, `.rpm` hoặc `.AppImage` |

App chưa ký bằng chứng chỉ trả phí nên máy sẽ cảnh báo ở lần mở đầu tiên. Trên macOS, mở app một lần, rồi vào System Settings > Privacy & Security để cho phép. Trên Windows, chọn More info > Run anyway.

## Dùng hằng ngày

1. Mở app. Bạn đang nhìn vào bên trong con chip:
   - Bên trái là các core CPU: cam là hiệu năng, xanh lá là tiết kiệm. Càng sáng càng bận.
   - Phía sau là RAM: khối sáng xanh dương là đang dùng, khối tối là còn trống.
   - Bên phải là GPU, màu vàng.
   - Ở giữa, mỗi khu phố có logo là một app. Càng nhiều nhà càng tốn RAM, nhà càng cao và sáng càng tốn CPU, viền vàng là đang dùng GPU.
   - Kéo để nhìn quanh, cuộn để tiến vào, bấm đúp để về chỗ cũ.
2. Bấm vào một khu phố để xem số liệu, **Giảm ưu tiên**, **Tạm dừng** hoặc **Thoát** app đó. Windows không có Tạm dừng.
3. Bấm **Hiện danh sách** để xem và tìm tất cả các app.
4. Đổi nền và ngôn ngữ ở góc dưới bên trái.

## Tạm dừng training

Bấm **Tạm dừng training** trong danh sách, hoặc bấm vào cụm tháp cam rồi chọn **Tạm dừng**. Mọi worker dừng ngay và trả lại CPU. Training vẫn nằm trong RAM, bấm **Chạy tiếp training** là chạy tiếp từ đúng chỗ đó, không mất gì.

Cách này không giữ được training qua lần khởi động lại máy, và đóng Terminal đang chạy nó có thể làm nó dừng hẳn. Muốn an toàn trong các trường hợp đó, script phải tự lưu checkpoint. Windows chưa có tính năng này.

## Chỉnh quạt

Bấm vào quạt trong hình để mở bảng chỉnh. Quạt quay theo quạt thật, vành quạt đổi từ xanh sang đỏ khi chip nóng lên.

| Máy | Phần quạt trong app |
|---|---|
| Mac có quạt | Hiện nhiệt độ, tốc độ quạt và các nút chỉnh |
| Mac không có quạt, như MacBook Air | Tự ẩn. Mọi thứ khác vẫn chạy bình thường |
| Windows, Linux | Chưa hỗ trợ, kể cả khi máy có quạt. Phần này tự ẩn |

Có ba chế độ và một thanh kéo:

- **Tự động**: macOS tự quyết định.
- **Mát**: chạy 75% tốc độ tối đa, tự lên hết cỡ khi vẫn quá nóng.
- **Tối đa**: chạy hết cỡ, khá ồn.
- **Thanh kéo**: chọn tốc độ bất kỳ giữa mức thấp nhất và cao nhất mà máy cho phép. Thanh kéo tự ẩn nếu quạt chỉ có một tốc độ.

App đọc tốc độ thấp nhất và cao nhất mà chính máy khai báo cho từng quạt và luôn ở trong khoảng đó. Thanh kéo có thể làm quạt chậm hơn mức macOS muốn. Khi các cảm biến CPU đạt trung bình 98°C, quạt tự chạy hết cỡ cho tới khi xuống dưới 92°C.

Chế độ hoặc tốc độ bạn chọn áp dụng cho cả máy. Nó giữ nguyên khi tắt app và cả khi khởi động lại máy, tới khi bạn chọn **Tự động**. Bấm **Hẹn giờ** để chạy một lần trong một khoảng thời gian, hoặc lặp lại mỗi ngày. Thoát app rồi hẹn giờ vẫn chạy.

Lần đầu đổi chế độ, macOS hỏi mật khẩu quản trị để cài một trợ lý chỉnh quạt nhỏ. Sau đó không hỏi lại mỗi lần đổi. Bản cập nhật nào có sửa trợ lý này thì hỏi thêm một lần. Muốn gỡ thì vào **Hẹn giờ** > **Gỡ trợ lý chỉnh quạt**.

## Giấy phép

[MIT](../LICENSE): bạn được dùng, sửa và chia sẻ thoải mái, miễn là giữ lại dòng bản quyền.
