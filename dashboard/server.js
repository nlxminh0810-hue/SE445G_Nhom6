// ============================================================
// PHẦN CỦA PHÁT: Tích hợp Client với Kong Gateway (JWT Auth)
// ============================================================
const express = require('express');
const axios = require('axios');
const path = require('path');
const jwt = require('jsonwebtoken');

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Khai báo biến môi trường cho Dashboard
const PORT = process.env.PORT || 3000;
const GATEWAY_URL = process.env.GATEWAY_URL || 'http://localhost:8000';
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('JWT_SECRET must be configured for the dashboard and Kong');
const JWT_TOKEN = jwt.sign({ iss: 'ecommerce-web-client' }, JWT_SECRET, { expiresIn: '1h' });

// Tạo một instance Axios chuyên dụng để luôn tự động gắn Token vào Header
const apiClient = axios.create({
  baseURL: GATEWAY_URL,
  timeout: 5000
});

apiClient.interceptors.request.use((config) => {
  config.headers['Authorization'] = `Bearer ${JWT_TOKEN}`;
  config.headers['X-Client-Id'] = 'Dashboard-Web';
  config.headers['X-Correlation-Id'] = `dash-${Date.now()}`;
  return config;
}, (error) => {
  return Promise.reject(error);
});

// Phục vụ file tĩnh (nếu có thư mục public chứa HTML/CSS/JS)
app.use(express.static(path.join(__dirname, 'public')));

// API Frontend gọi để lấy dữ liệu vẽ biểu đồ
app.get('/api/summary', async (req, res) => {
  try {
    // Gọi qua Kong Gateway (đã tự động đính kèm JWT ở trên)
    const response = await apiClient.get('/api/v1/dashboard/summary');
    res.json(response.data);
  } catch (error) {
    console.error('[Dashboard] Loi khi goi Gateway:', error.message);
    const status = error.response ? error.response.status : 500;
    res.status(status).json({ 
      success: false, 
      message: 'Khong the ket noi toi he thong loi hoac sai Token',
      details: error.response?.data || error.message
    });
  }
});

app.get('/api/dlq', async (req, res) => {
  try {
    const response = await apiClient.get('/api/v1/admin/dlq');
    res.json(response.data);
  } catch (error) {
    res.status(error.response?.status || 500).json({ error: error.response?.data || error.message });
  }
});

app.get('/api/dlq/messages', async (req, res) => {
  try {
    const response = await apiClient.get('/api/v1/admin/dlq/messages', { params: req.query });
    res.json(response.data);
  } catch (error) {
    res.status(error.response?.status || 500).json({ error: error.response?.data || error.message });
  }
});

app.post('/api/dlq/replay', async (req, res) => {
  try {
    const response = await apiClient.post('/api/v1/admin/dlq/replay', req.body);
    res.json(response.data);
  } catch (error) {
    res.status(error.response?.status || 500).json({ error: error.response?.data || error.message });
  }
});

// Run scenarios requested by the dashboard through the Kong Gateway.
app.post('/api/run/stock', async (req, res) => {
  try {
    const sku = req.body.sku || 'SKU123';
    const response = await apiClient.get(`/api/v1/products/${encodeURIComponent(sku)}/stock`);
    res.json({ success: true, data: response.data });
  } catch (error) {
    res.status(error.response?.status || 500).json({ success: false, details: error.response?.data || error.message });
  }
});

app.post('/api/run/order', async (req, res) => {
  try {
    const response = await apiClient.post('/api/v1/orders', {
      customerId: req.body.customerId || 'CUS-001',
      items: req.body.items || [{ sku: 'SKU123', quantity: 1 }]
    });
    res.status(response.status).json({ success: true, data: response.data });
  } catch (error) {
    res.status(error.response?.status || 500).json({ success: false, details: error.response?.data || error.message });
  }
});

app.post('/api/run/ratelimit', async (req, res) => {
  const results = [];
  for (let index = 0; index < 25; index += 1) {
    try {
      const response = await apiClient.get('/api/v1/dashboard/summary');
      results.push(response.status);
    } catch (error) {
      results.push(error.response?.status || 500);
    }
  }
  res.json({ success: true, total: results.length, statusCounts: results.reduce((counts, status) => {
    counts[status] = (counts[status] || 0) + 1;
    return counts;
  }, {}) });
});

// Endpoint kiểm tra sức khỏe của riêng Dashboard
app.get('/health', (req, res) => {
  res.json({ status: 'UP', service: 'dashboard-ui' });
});

app.listen(PORT, () => {
  console.log(`=========================================`);
  console.log(`[Dashboard] Dang chay tai cong ${PORT}`);
  console.log(`[Dashboard] Gateway URL: ${GATEWAY_URL}`);
  console.log(`=========================================`);
});
