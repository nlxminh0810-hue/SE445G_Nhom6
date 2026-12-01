# Nền tảng tích hợp ABC Retail — Nhóm 6

## Phân công theo phiếu nhóm

| Thành viên | MSSV | Phạm vi trong repo |
| --- | --- | --- |
| Hoàng Đại Hợp | Chưa ghi trong phiếu | Process API và kiến trúc chung: `integration-service/src/process-api/orders.js`, `integration-service/src/index.js` |
| Nguyễn Lê Xuân Minh | 29211163920 | System API: `integration-service/src/system-api/index.js`; AI, Dashboard, đóng gói và xử lý lỗi: `integration-service/src/index.js`, `dashboard/`, `docker-compose.yml` (file được giữ nguyên theo ràng buộc CS02) |
| Phan Thị Thu Ngân | 29201359109 | RabbitMQ và consumers: `integration-service/src/messaging/index.js`, `integration-service/src/process-api/consumers.js` |
| Trương Văn Phát* | 28211126618 | Kong Gateway: `kong/kong.yml`, `kong/start.sh` |
| Chưa có tên trong phiếu | Chưa có | Phiếu hiện có 4 thành viên, dòng thứ 5 để trống. Cần nhóm xác nhận người thứ năm và cập nhật phân công; không tự gán tên. |

\* Phần A ghi “Trương Văn Phát”, phần E ghi “Trưng Văn Phát”; cần xác nhận cách viết chính xác. Phiếu E có 5 dòng phân công nhưng Nguyễn Lê Xuân Minh được ghi ở hai dòng; danh sách thành viên chỉ có 4 người có tên. README phản ánh nguyên trạng đó, không suy đoán người thứ năm.

## Chạy hệ thống

Cần Docker và Docker Compose. Tạo `.env` từ `.env.example` và thay `JWT_SECRET` bằng chuỗi hex ngẫu nhiên riêng (64 ký tự), ví dụ `openssl rand -hex 32`. Không dùng secret mẫu để demo hoặc triển khai.

```bash
docker compose up -d --build
docker compose ps
docker compose down
```

Mở Dashboard tại <http://127.0.0.1:3000> và RabbitMQ Management tại <http://127.0.0.1:15672>. RabbitMQ dùng tài khoản trong `.env` (mặc định môi trường local là `guest` / `guest`). Xem log bằng `docker compose logs -f integration-service`.

Sau khi sửa Integration Service:

```bash
docker compose up -d --build integration-service
```

## Kịch bản và API

Các API nghiệp vụ qua Kong ở cổng 8000 yêu cầu JWT. Dashboard tự ký JWT từ cùng `JWT_SECRET` và là cách nhanh nhất để chạy các kịch bản demo.

- **Tra tồn kho:** `GET /api/v1/products/SKU123/stock`; chuẩn đầu ra dùng `sku`, `productName`, `availableStock`, `warehouseId`. SKU không tồn tại trả 404 (`SKU_NOT_FOUND`); SKU tồn tại nhưng hết hàng vẫn trả tồn kho thành công với `availableStock: 0`. Khi đặt hàng thiếu hàng, API trả 409 (`INSUFFICIENT_STOCK`).
- **Đặt hàng:** `POST /api/v1/orders` với `{ "customerId":"CUS-001", "items":[{"sku":"SKU123","quantity":2}] }`. Có thể gửi `Idempotency-Key` để request gửi lại trả về đơn cũ. API kiểm kho/giữ hàng đồng bộ rồi phát `order.created`; consumers tạo vận đơn TMS và cộng điểm CRM ở nền.
- **Kiểm tra DLQ:** `GET /api/v1/admin/dlq` trả số message theo queue.
- **Phát lại DLQ:** `POST /api/v1/admin/dlq/replay` với `{ "queue":"tms.order-created" }` hoặc `{ "queue":"crm.order-created" }`. Chỉ queue được chọn mới nhận event được phát lại.
- **Ánh xạ POS bằng AI:** `POST /api/v1/ai/mapping`; cần Ollama đang chạy và model `llama3.2:3b` đã tải. Kết quả được kiểm tra theo Canonical Data Model `{sku, productName, quantity, unitPrice}`.

Để xem dữ liệu mock khi demo:

| Mục | Địa chỉ |
| --- | --- |
| WMS inventory | <http://127.0.0.1:3001/api/v1/wms/inventory/SKU123> |
| WMS reservations | <http://127.0.0.1:3001/api/v1/wms/_debug/reservations> |
| TMS shipments | <http://127.0.0.1:3002/api/v1/tms/_debug/shipments> |
| CRM points log | <http://127.0.0.1:3003/api/v1/crm/_debug/points-log> |
| Payment records | <http://127.0.0.1:3004/api/v1/payments/_debug/all> |

## Canonical Data Model

Nhóm thống nhất camelCase cho dữ liệu nội bộ:

| Hệ thống nguồn | Trường chuẩn |
| --- | --- |
| WMS `ma_hang` | `sku` |
| WMS `kha_dung` | `availableStock` |
| WMS `ten_hang` | `productName` |
| TMS `orderId` / `shipmentId` | `orderId` / `shipmentId` |
| CRM `customer_code` / `points_earned` | `customerId` / `loyaltyPoints` |

## Phạm vi và giới hạn hiện tại

- Idempotency của đơn và dấu event consumer đang lưu trong bộ nhớ tiến trình; restart Integration Service sẽ xóa các dấu này. Cần Redis hoặc database bền vững trước triển khai thực tế.
- Mock TMS không hỗ trợ khóa idempotency. Consumer chặn event trùng trong lúc tiến trình còn giữ trạng thái, nhưng không thể bảo đảm exactly-once nếu TMS đã tạo vận đơn rồi tiến trình chết trước khi xác nhận message.
- Kết quả kiểm thử chạy Docker, ảnh chụp màn hình và báo cáo CS02/CS03/CS04 phải được nhóm tạo, không được suy ra từ code.
- Mocks là hệ thống khách hàng; giữ nguyên thư mục `mocks/` và `docker-compose.yml` theo hướng dẫn CS02.
