# BULK_VIDEO_IMPORT_GUIDE — Nhập hàng loạt tập phim

> Giao diện: Admin → Cinema → “Thêm & nhập phim” (hoặc trong trang Quản lý một bộ phim). Parser: `src/lib/video/filename-parser.ts` (thuần, có unit test `tests/video-parser.test.ts`).

## Cách dùng nhanh

1. Tạo bộ phim (trang “Thêm phim”): tên, tên khác, thể loại (phẩy), năm, trạng thái, ảnh bìa riêng (kéo-thả, xem trước) → **Tạo bộ phim**.
2. Ngay bên dưới, **kéo thả hoặc bấm chọn cả thư mục/thư mục con chứa file** — chọn đồng thời video và ảnh, thứ tự nào cũng được.
3. Xem bảng preview: số tập đã nhận diện, thumbnail, tên file video, trạng thái ghép. Sửa số tập/tên tập/season ngay trên bảng; bỏ tick để loại tập khỏi lần nhập này.
4. Chọn hồ sơ nén + **Bắt đầu nhập**: browser tải staging (+thumbnail nếu có) lên kho video, server xác minh và đưa vào hàng đợi; **worker** (máy của bạn, xem `VIDEO_WORKER_SETUP.md`) sẽ nén và upload bản cuối.
5. Theo dõi ở **Hàng đợi xử lý** (`#/admin/cinema/queue`): tiến độ từng tập, dung lượng gốc → đã nén, lỗi (có nút Thử lại/Hủy).

Không cần tạo từng tập hay upload từng file riêng lẻ.

## Đặt tên file để tự ghép chuẩn nhất

Định dạng nhận diện tốt (không phân biệt hoa/thường, không phân biệt thứ tự chọn file):

```text
Sister Breeder - 01.mp4        Sister Breeder - 01.jpg
Sister Breeder - 001.mkv       Sister Breeder - Episode 01.mp4
Sister Breeder - EP01.mp4      Sister Breeder - E01.mp4
Sister Breeder - S01E02.mp4    Sister Breeder - 01 [1080p].mp4
Sister Breeder - 01_cover.png  Sister Breeder - 01_thumbnail.webp
```

Quy tắc (theo thứ tự ưu tiên):

1. `SxxEyy` → nhận cả season + tập.
2. `Episode/EP/E/Chapter/Ch` + số (có dấu phân cách phía trước).
3. Số ở **cuối** tên sau khi bỏ ngoặc `[1080p]` và token chất lượng (x264, HEVC…) — số năm (1900–2099) và `1080p` **không** bị nhầm thành số tập.
4. `OVA/Special/SP` không có số → tập đặc biệt (xếp cuối, cần xem lại).
5. Suffix `_cover/_thumbnail/_poster` ngay sau số tập → đó là thumbnail của tập đó.

Tên bộ chứa số/dấu gạch vẫn đúng (số tập là số **cuối cùng**): `86 - Eighty Six - 01.mp4` → bộ “86 - Eighty Six”, tập 1. Số lẻ thập phân dùng được: `12.5`. `01` và `001` cùng chuẩn hoá thành tập `1`.

## Trạng thái ghép và cách xử lý

| Trạng thái | Ý nghĩa | Hành vi |
|---|---|---|
| Đã ghép | Có đúng 1 video + 1 thumbnail | Nhập bình thường |
| Thiếu thumbnail | Chỉ có video | Vẫn nhập được — worker tự trích 1 frame làm thumbnail |
| Thiếu video | Chỉ có ảnh | **Không nhập** (checkbox bị khóa) — ảnh được gợi ý làm bìa nếu là ảnh không số tập |
| Trùng video/thumbnail | Nhiều file cùng số tập | Lấy file đầu theo tên, đánh dấu cần xem lại — xóa file thừa khỏi lần chọn nếu không đúng |
| Không nhận diện được số tập | Tên mơ hồ | Bỏ qua khỏi bảng tập (ảnh không số được coi là ứng viên ảnh bìa bộ) |
| Tập đã tồn tại | Trùng (season, số tập) trong DB | Nhận **SKIPPED_EXISTS**, không ghi đè, không tạo job |

## Giới hạn đã biết

- Staging upload từ browser là PUT trực tiếp từng file (giới hạn 2GB/file ở presign); file rất lớn nên nén sẵn sơ bộ hoặc để worker chạy từ staging lớn — presign ký kèm Content-Length nên file sai kích thước sẽ bị storage từ chối.
- Worker phải đang chạy thì tập mới được nén; nếu worker tắt, job nằm ở QUEUED an toàn, bật worker lên là chạy tiếp (còn retry tự động khi worker chết giữa chừng qua cơ chế lease).
- Tập chỉ **phát được công khai trong Cinema sau khi admin bật Xuất bản** cho tập (trang Quản lý phim) — bản đã nén xong mặc định ở trạng thái READY nhưng chưa xuất bản.
