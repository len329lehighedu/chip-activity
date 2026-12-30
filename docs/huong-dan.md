# Hướng dẫn sử dụng Coropolis

[English](../README.md)

## Cài đặt

Tải file cho máy của bạn ở trang [Releases](https://github.com/len329lehighedu/coropolis/releases/latest):

| Máy | File |
|---|---|
| Mac, cả Apple silicon và Intel | `universal.dmg` |
| Windows | `x64-setup.exe` |
| Windows ARM | `arm64-setup.exe` |
| Linux | `.deb`, `.rpm` hoặc `.AppImage` |

App chưa ký bằng chứng chỉ trả phí nên máy sẽ cảnh báo ở lần mở đầu tiên. Trên macOS, mở app một lần, rồi vào System Settings > Privacy & Security để cho phép. Trên Windows, chọn More info > Run anyway.

## Dùng hằng ngày

1. Mở app. Mỗi khu phố là một app đang chạy. Nhà càng cao, càng nhiều cửa sổ sáng thì app càng tốn CPU. Đất càng rộng thì càng tốn RAM.
2. Bấm vào một khu phố để xem số liệu, **Giảm ưu tiên**, **Tạm dừng** hoặc **Thoát** app đó. Windows không có Tạm dừng.
3. Bấm **Hiện danh sách** để xem và tìm tất cả các app.
4. Đổi nền và ngôn ngữ ở góc dưới bên trái.

## Chỉnh quạt

| Máy | Phần quạt trong app |
|---|---|
| Mac có quạt | Hiện nhiệt độ, tốc độ quạt và các nút chỉnh |
| Mac không có quạt, như MacBook Air | Tự ẩn. Mọi thứ khác vẫn chạy bình thường |
| Windows, Linux | Chưa hỗ trợ, kể cả khi máy có quạt. Phần này tự ẩn |

Có ba chế độ:

- **Tự động**: macOS tự quyết định.
- **Mát**: chạy 75% tốc độ tối đa, tự lên hết cỡ khi vẫn quá nóng.
- **Tối đa**: chạy hết cỡ, khá ồn.

App đọc tốc độ tối đa mà chính máy khai báo cho từng quạt và không yêu cầu quạt chạy quá mức đó. App cũng không có chế độ nào để làm quạt chậm lại.

Chế độ bấm tay sẽ hết khi bạn thoát app. Bấm **Hẹn giờ** để chạy một lần trong một khoảng thời gian, hoặc lặp lại mỗi ngày. Thoát app rồi hẹn giờ vẫn chạy.

Lần đầu đổi chế độ, macOS hỏi mật khẩu quản trị để cài một trợ lý chỉnh quạt nhỏ. Sau đó không hỏi lại. Muốn gỡ thì vào **Hẹn giờ** > **Gỡ trợ lý chỉnh quạt**.

## Giấy phép

[MIT](../LICENSE): bạn được dùng, sửa và chia sẻ thoải mái, miễn là giữ lại dòng bản quyền.
