
const express = require("express");
const session = require("express-session");
const path = require("path");

const productRoutes = require("./routes/products");
const cartRoutes = require("./routes/cart");
const orderRoutes = require("./routes/orders");
const authRoutes = require("./routes/auth");

const { errorHandler, notFoundApi } = require("./lib/errors");
const { securityHeaders, rateLimit } = require("./lib/security");
const remote = require("./lib/remote");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isVercel = Boolean(process.env.VERCEL);
const isProduction = isVercel || process.env.NODE_ENV === "production";

// ==================== CẤU HÌNH SERVER ====================

// Không công khai framework đang sử dụng
app.disable("x-powered-by");

// Bắt buộc sử dụng khóa bí mật khi triển khai
if (isProduction && !process.env.SESSION_SECRET) {
    throw new Error("SESSION_SECRET is required in production");
}

// Trên Vercel bắt buộc có Redis, nếu không giỏ hàng và tài khoản sẽ mất ngẫu nhiên
if (isVercel && !remote.enabled) {
    throw new Error("Thiếu Redis: cần KV_REST_API_URL và KV_REST_API_TOKEN");
}

// Hỗ trợ HTTPS thông qua reverse proxy của hosting
if (isProduction) {
    app.set("trust proxy", 1);
}

// Đọc dữ liệu sản phẩm có sẵn của nhóm
const { products, categories } = require("../data/products.json");

// ==================== MIDDLEWARE ====================

// Header bảo mật cho mọi trang và API (CSP, chống clickjacking, nosniff…)
app.use(securityHeaders);

// Giới hạn số lần gọi theo IP để chống dò mật khẩu và tạo tài khoản rác.
// Có thể chỉnh bằng biến môi trường khi cần (vd. lúc chạy kiểm thử).
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.LOGIN_LIMIT) || 20,
    message: "Bạn thử đăng nhập quá nhiều lần. Vui lòng thử lại sau 15 phút."
});
const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: Number(process.env.REGISTER_LIMIT) || 10,
    message: "Bạn đã tạo quá nhiều tài khoản. Vui lòng thử lại sau 1 giờ."
});
app.use("/api/auth/login", loginLimiter);
app.use("/api/auth/register", registerLimiter);

// Cho phép Server xử lý JSON
// Giới hạn kích thước dữ liệu gửi lên là 20KB
app.use(express.json({ limit: "20kb" }));

// Không lưu cache dữ liệu API
app.use("/api", (req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
});

// ==================== SESSION & COOKIE ====================

// Cấu hình Session
const sessionMiddleware = session({
    secret: process.env.SESSION_SECRET || "akio-ie104-local-dev",

    // undefined = MemoryStore mặc định (chạy local)
    store: remote.enabled ? new remote.RedisStore() : undefined,

    resave: false,
    saveUninitialized: false,

    cookie: {
        httpOnly: true,
        secure: isProduction,
        sameSite: "lax",
        maxAge: 24 * 60 * 60 * 1000
    }
});

// Chỉ sử dụng Session cho các API cần lưu trạng thái
const sessionPaths = [
    "/api/cart",
    "/api/orders",
    "/api/auth"
];

app.use(sessionPaths, sessionMiddleware);

if (remote.enabled) {
    app.use(["/api/auth", "/api/orders"], remote.syncUsers);
}

// Khởi tạo dữ liệu Session
app.use(sessionPaths, (req, res, next) => {

    // Giỏ hàng lưu dưới dạng mảng
    if (!Array.isArray(req.session.cart)) {
        req.session.cart = [];
    }

    // Đơn hàng lưu dưới dạng object
    if (
        !req.session.orders ||
        typeof req.session.orders !== "object" ||
        Array.isArray(req.session.orders)
    ) {
        req.session.orders = {};
    }

    // Thông tin người dùng hiện tại
    if (req.session.user === undefined) {
        req.session.user = null;
    }

    next();
});

// ==================== REST API ====================

// API kiểm tra Server
app.get("/api/health", (req, res) => {
    res.json({
        data: {
            status: "ok",
            version: "1.3.0",
            features: [
                "products",
                "cart",
                "orders",
                "auth"
            ],
            totalProducts: products.length,
            totalCategories: categories.length
        }
    });
});

// API sản phẩm
app.use("/api/products", productRoutes);

// API giỏ hàng
app.use("/api/cart", cartRoutes);

// API đặt hàng
app.use("/api/orders", orderRoutes);

// API tài khoản
app.use("/api/auth", authRoutes);

// API không tồn tại trả về lỗi JSON
app.use("/api", notFoundApi);

// ==================== FRONTEND ====================

const frontendPath = path.join(__dirname, "..");

// Phục vụ CSS, JavaScript và hình ảnh
app.use(
    "/css",
    express.static(path.join(frontendPath, "css"))
);

app.use(
    "/js",
    express.static(path.join(frontendPath, "js"))
);

app.use(
    "/images",
    express.static(path.join(frontendPath, "images"))
);

// Hiển thị trang chủ
app.get("/", (req, res) => {
    res.sendFile(
        path.join(frontendPath, "index.html")
    );
});

// Danh sách các trang HTML được phép truy cập
const pages = [
    "index.html",
    "products.html",
    "product.html",
    "checkout.html",
    "order-success.html",
    "orders.html"
];

pages.forEach(page => {
    app.get("/" + page, (req, res) => {
        res.sendFile(
            path.join(frontendPath, page)
        );
    });
});

// ==================== ERROR HANDLER ====================

// Trả về lỗi JSON thống nhất
app.use(errorHandler);

// ==================== START SERVER ====================

// Khởi động Server
// Vercel chỉ cần app được export; chạy "npm start" thì mới mở cổng
module.exports = app;

if (require.main === module) app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running at http://localhost:${PORT}`);

    console.log(
        "Akio backend v1.3.0 — API: sản phẩm, giỏ hàng, đơn hàng, tài khoản (đăng ký / đăng nhập)"
    );

    console.log(
        "Thư mục web:",
        path.resolve(__dirname, "..")
    );

    console.log(
        "Environment:",
        isProduction ? "production" : "development"
    );
});
