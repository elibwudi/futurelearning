
const express = require('express');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const multer = require('multer');
const jwt = require('jsonwebtoken'); // New Dependency
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const sanitizeHtml = require('sanitize-html');

const app = express();
const PORT = process.env.PORT || 3008;
const SECRET_KEY = process.env.JWT_SECRET || "your-secret-key-change-this-in-production"; // JWT Secret (from .env)

// Allow explicit CORS for dev ports
app.use(cors());

// ---- Security hardening (2026-08) ----
// 1) Security response headers (CSP off: frontend uses CDN assets)
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
// 2) Global API rate limit (NAT/classroom-friendly)
const globalLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 2000, standardHeaders: true, legacyHeaders: false, message: { error: '请求过于频繁,请稍后再试' } });
app.use('/api', globalLimiter);
// 3) Auth endpoints: anti brute-force
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true, message: { error: '登录尝试过于频繁,请15分钟后再试' } });
app.use('/api/auth', authLimiter);
// 4) AI generation endpoint: cost & abuse control
const aiLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false, message: { error: 'AI 请求过于频繁,请稍后再试' } });
app.use('/api/ai', aiLimiter);
// Increase limit for PDF text uploads (and large requests)
app.use(bodyParser.json({ limit: '1024mb' }));
app.use(bodyParser.urlencoded({ limit: '1024mb', extended: true }));

// Serve Static Frontend Files (Unified Mode)
app.use(express.static(path.join(__dirname, '..', 'dist')));

// Logging Middleware
app.use((req, res, next) => {
    try {
        if (req.url.startsWith('/api')) {
            const timestamp = new Date().toLocaleTimeString();
            const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
            console.log(`[${timestamp}] ${req.method} ${req.url} from ${clientIp}`);
        }
    } catch (e) { }
    next();
});

// Authentication Middleware
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (token == null) {
        console.log(`[Auth] No token provided for ${req.method} ${req.url}`);
        return res.sendStatus(401);
    }

    jwt.verify(token, SECRET_KEY, (err, user) => {
        if (err) {
            console.error(`[Auth] Token verification failed:`, err.message);
            return res.sendStatus(403);
        }
        req.user = user;
        // console.log(`[Auth] User ${user.username} (${user.role}) accessed ${req.url}`);
        next();
    });
};

// Database Setup
// SQLite initialized removed. Prisma handles DB.

// --- Auth Helpers ---
function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex');
    return { salt, hash };
}

function verifyPassword(password, salt, hash) {
    const verifyHash = crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex');
    return hash === verifyHash;
}

// --- AI Proxy Helper ---

async function getSystemSettings() {
    const settings = await prisma.settings.findFirst();
    return settings || {};
}

async function proxyAIRequest(params) {
    const settings = await getSystemSettings();
    const { provider, deepseekApiKey, deepseekModel, zhipuApiKey, zhipuModel, openaiBaseUrl, openaiApiKey, openaiModel, qwenApiKey, qwenModel, geminiApiKey, geminiModel } = settings;
    const { prompt, systemInstruction, jsonMode } = params;

    const messages = [
        { role: 'system', content: systemInstruction || 'You are a helpful assistant.' },
        { role: 'user', content: prompt }
    ];

    let targetUrl = '';
    let headers = { 'Content-Type': 'application/json' };
    let body = {};

    if (provider === 'deepseek') {
        if (!deepseekApiKey) throw new Error("DeepSeek API Key 未配置，请联系管理员。");
        targetUrl = 'https://api.deepseek.com/chat/completions';
        headers['Authorization'] = `Bearer ${deepseekApiKey} `;
        body = {
            model: deepseekModel || 'deepseek-chat',
            messages: messages,
            stream: false,
            response_format: jsonMode ? { type: "json_object" } : undefined,
            temperature: 0.7
        };
    } else if (provider === 'zhipu') {
        if (!zhipuApiKey) throw new Error("智谱 API Key 未配置，请联系管理员。");
        targetUrl = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
        headers['Authorization'] = `Bearer ${zhipuApiKey} `;
        body = {
            model: zhipuModel || 'glm-4-flash',
            messages: messages,
            stream: false,
            temperature: 0.7
        };
    } else if (provider === 'openai') {
        const base = (openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
        targetUrl = `${base}/chat/completions`;
        if (openaiApiKey) {
            headers['Authorization'] = `Bearer ${openaiApiKey}`;
        }
        body = {
            model: openaiModel || 'gpt-3.5-turbo',
            messages: messages,
            stream: false,
            response_format: jsonMode ? { type: "json_object" } : undefined,
            temperature: 0.7
        };
    } else if (provider === 'qwen') {
        if (!qwenApiKey) throw new Error("Qwen API Key 未配置。");
        // Compatible with OpenAI format
        targetUrl = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
        headers['Authorization'] = `Bearer ${qwenApiKey} `;
        body = {
            model: qwenModel || 'qwen-turbo',
            messages: messages,
            stream: false,
            response_format: jsonMode ? { type: "json_object" } : undefined,
            temperature: 0.7
        };
    } else if (provider === 'gemini') {
        if (!geminiApiKey) throw new Error("Gemini API Key 未配置。");
        const modelName = geminiModel || 'gemini-1.5-flash';
        // Ensure model name doesn't have 'models/' prefix
        const cleanModelName = modelName.replace(/^models\//, '');
        targetUrl = `https://generativelanguage.googleapis.com/v1beta/models/${cleanModelName}:generateContent?key=${geminiApiKey}`;
        // Gemini handles system instruction via system_instruction field
        body = {
            contents: [
                { parts: [{ text: prompt }] }
            ],
            system_instruction: {
                parts: [{ text: systemInstruction || 'You are a helpful assistant.' }]
            },
            generationConfig: {
                temperature: 0.7,
                response_mime_type: jsonMode ? "application/json" : "text/plain"
            }
        };
    } else {
        throw new Error("Unknown provider in settings: " + provider);
    }

    try {
        console.log(`[AI Proxy] Calling ${provider}...`);
        const response = await fetch(targetUrl, {
            method: 'POST',
            headers: headers,
            body: JSON.stringify(body)
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`${provider} API Error (${response.status}): ${errText}`);
        }

        const data = await response.json();

        if (provider === 'gemini') {
            return data.candidates?.[0]?.content?.parts?.[0]?.text || "";
        } else {
            return data.choices?.[0]?.message?.content || "";
        }
    } catch (error) {
        console.error("[AI Proxy Error]", error.message);
        throw error;
    }
}

// --- API Routes ---

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

// --- Video Upload Configuration ---
const uploadDir = path.join(__dirname, 'public', 'uploads', 'videos');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, uploadDir)
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, 'video-' + uniqueSuffix + path.extname(file.originalname))
    }
});

const upload = multer({
    storage: storage,
    limits: { fileSize: 2048 * 1024 * 1024 } // 2GB limit
});

// 权限修正（2026-12-11）：上传文件只允许教师和管理员；在 multer 之前检查，学生的文件不会落盘
function requireStaff(req, res, next) {
    const role = req.user && req.user.role;
    if (role === 'teacher' || role === 'admin') return next();
    return res.status(403).json({ error: '只有教师和管理员可以上传文件。' });
}

app.post('/api/upload/video', authenticateToken, requireStaff, upload.single('file'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
    }
    const fileUrl = `/uploads/videos/${req.file.filename}`;
    res.json({ url: fileUrl });
});

// --- Image Upload Configuration ---
const imageUploadDir = path.join(__dirname, 'public', 'uploads', 'images');
if (!fs.existsSync(imageUploadDir)) {
    fs.mkdirSync(imageUploadDir, { recursive: true });
}

const imageStorage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, imageUploadDir);
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, 'img-' + uniqueSuffix + path.extname(file.originalname));
    }
});

const imageUpload = multer({
    storage: imageStorage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit for images
    fileFilter: function (req, file, cb) {
        const allowedTypes = /jpeg|jpg|png|gif|webp/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedTypes.test(file.mimetype);

        if (mimetype && extname) {
            return cb(null, true);
        } else {
            cb(new Error('只支持图片文件 (jpeg, jpg, png, gif, webp)'));
        }
    }
});

app.post('/api/upload/image', authenticateToken, requireStaff, imageUpload.single('file'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
    }
    const fileUrl = `/uploads/images/${req.file.filename}`;
    res.json({ url: fileUrl });
});

// --- NEW AUTH ROUTES ---

// 1. Signup / Migrate
app.post('/api/auth/signup', (req, res) => {
    const { username, password, name, tempId } = req.body;

    if (!username || !password) return res.status(400).json({ error: "Username and password required" });

    const newId = 'user_' + Date.now();
    const { salt, hash } = hashPassword(password);

    // 1. Create User
    prisma.user.create({
        data: { id: newId, username, passwordHash: hash, salt, name: name || username, role: 'student', isAnonymous: false }
    }).then(async () => {
        // 2. Migrate Data if tempId is provided
        if (tempId) {
            // Security (2026-12-08): only migrate from an anonymous identity, never from a real account
            try {
                const tempUser = await prisma.user.findUnique({ where: { id: tempId }, select: { isAnonymous: true } });
                if (tempUser && tempUser.isAnonymous) {
                    console.log(`Migrating data from ${tempId} to ${newId}`);
                    await prisma.progress.updateMany({ where: { userId: tempId }, data: { userId: newId } });
                } else {
                    console.warn(`[Security] Refused signup migration from non-anonymous id ${tempId}`);
                }
            } catch (err) { console.error("Migration Error:", err); }
        }
        const user = { id: newId, username, name: name || username, role: 'student', isAnonymous: false };
        const token = jwt.sign(user, SECRET_KEY, { expiresIn: '24h' });
        res.json({ user, token });
    }).catch(err => {
        if (err.code === 'P2002') return res.status(409).json({ error: "Username already exists" });
        return res.status(500).json({ error: err.message });
    });
});

// 2. Login
// 登录状态校验（2026-12-11）：前端启动时调用；令牌无效/过期返回 401/403，前端据此清除本地残留身份
app.get('/api/auth/me', authenticateToken, async (req, res) => {
    try {
        const u = await prisma.user.findUnique({ where: { id: req.user.id }, select: { id: true, username: true, name: true, role: true, isAnonymous: true } });
        if (!u) return res.status(401).json({ error: '账号已失效，请重新登录。' });
        res.json({ user: u });
    } catch (e) { res.status(500).json({ error: '校验失败' }); }
});

app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body;

    prisma.user.findUnique({ where: { username } }).then(user => {
        if (!user) return res.status(401).json({ error: "Invalid credentials" });
        if (!user.salt || !user.passwordHash) {
            console.error(`Login Failed: User ${username} missing security data (salt/hash).`);
            return res.status(401).json({ error: "Invalid credentials (legacy account)" });
        }
        if (!verifyPassword(password, user.salt, user.passwordHash)) {
            return res.status(401).json({ error: "Invalid credentials" });
        }
        const userObj = { id: user.id, username: user.username, name: user.name, role: user.role, isAnonymous: user.isAnonymous };
        const token = jwt.sign(userObj, SECRET_KEY, { expiresIn: '24h' });
        res.json({ user: userObj, token });
    }).catch(err => res.status(500).json({ error: err.message }));
});

// 3. Sync/Merge (Optional: Manual sync command)
// Not strictly needed if we migrate on signup, but good for "I logged in, now move my stuff"
app.post('/api/auth/sync', authenticateToken, async (req, res) => {
    // Security (2026-12-08): login required; can only move an anonymous identity's records into your own account
    const { fromId, toId } = req.body;
    if (!fromId || !toId) return res.status(400).json({ error: "Ids required" });
    if (toId !== req.user.id) return res.status(403).json({ error: "只能迁移到当前登录账户" });
    try {
        const fromUser = await prisma.user.findUnique({ where: { id: fromId }, select: { isAnonymous: true } });
        if (!fromUser || !fromUser.isAnonymous) return res.status(403).json({ error: "只能迁移匿名身份的学习记录" });
        const result = await prisma.progress.updateMany({ where: { userId: fromId }, data: { userId: toId } });
        res.json({ message: `Migrated ${result.count} records` });
    } catch (err) {
        console.error("Sync Error:", err.message);
        res.status(500).json({ error: "迁移失败" });
    }
});


// --- User Management Routes ---

app.get('/api/users', authenticateToken, (req, res) => {
    // Only admin can see user list
    if (req.user.role !== 'admin') return res.sendStatus(403);

    prisma.user.findMany({ select: { id: true, name: true, role: true, username: true, isAnonymous: true, classId: true, klass: { select: { name: true } } }, orderBy: [{ isAnonymous: 'asc' }, { role: 'asc' }, { username: 'asc' }] })
        .then(rows => res.json(rows.map(r => ({ id: r.id, name: r.name, role: r.role, username: r.username, isAnonymous: r.isAnonymous, classId: r.classId, className: r.klass ? r.klass.name : null }))))
        .catch(err => res.status(500).json({ error: err.message }));
});

app.post('/api/users', authenticateToken, (req, res) => {
    const { username, password, name, role } = req.body;

    // Only admin can create users
    if (req.user.role !== 'admin') return res.sendStatus(403);

    if (!username || !password) return res.status(400).json({ error: "Missing fields" });

    prisma.user.findUnique({ where: { username } }).then(row => {
        if (row) return res.status(400).json({ error: "Username already exists" });
        const newId = 'u_' + Date.now();
        const { salt, hash } = hashPassword(password);
        prisma.user.create({ data: { id: newId, name: name || username, role: role || 'teacher', username, passwordHash: hash, salt, isAnonymous: false } })
            .then(() => res.json({ id: newId, username, role, name }))
            .catch(err => res.status(500).json({ error: err.message }));
    }).catch(err => res.status(500).json({ error: err.message }));
});

app.delete('/api/users/:id', authenticateToken, (req, res) => {
    // Only admin can delete users
    if (req.user.role !== 'admin') return res.sendStatus(403);

    // Prevent deleting the default admin or yourself
    if (req.params.id === 'u_admin') return res.status(403).json({ error: "Cannot delete default admin" });
    if (req.params.id === req.user.id) return res.status(403).json({ error: "Cannot delete yourself" });

    prisma.course.count({ where: { authorId: req.params.id } })
        .then(courseCount => {
            if (courseCount > 0) {
                return res.status(409).json({ error: `该用户创建了 ${courseCount} 门课程，请先转移或删除这些课程后再删除用户。` });
            }

            return prisma.$transaction([
                prisma.progress.deleteMany({ where: { userId: req.params.id } }),
                prisma.coursePermission.deleteMany({ where: { userId: req.params.id } }),
                prisma.user.delete({ where: { id: req.params.id } })
            ]).then(() => res.json({ message: "User deleted" }));
        })
        .catch(err => {
            if (err.code === 'P2025') return res.status(404).json({ error: "User not found" });
            console.error("User deletion failed:", err.message);
            res.status(500).json({ error: "删除用户失败，请稍后重试" });
        });
});

app.put('/api/users/:id/password', authenticateToken, (req, res) => {
    const { password, oldPassword } = req.body;
    const userId = req.params.id;
    const isSelfUpdate = req.user.id === userId;
    const isAdminReset = req.user.role === 'admin' && !isSelfUpdate;

    console.log(`[Password Change] Request from ${req.user.username} (role: ${req.user.role}) to ${isSelfUpdate ? 'change own password' : 'reset password for user ' + userId}`);

    // Permission Check: Only admin or the user themselves can change password
    if (!isAdminReset && !isSelfUpdate) {
        console.log(`[Password Change] Permission denied: ${req.user.username} tried to change password for ${userId}`);
        return res.sendStatus(403);
    }

    // Validation: Password length
    if (!password || password.length < 6) {
        console.log(`[Password Change] Validation failed: password length = ${password?.length || 0}`);
        return res.status(400).json({ error: "Password must be at least 6 characters" });
    }

    // If user is changing their own password, verify old password
    if (isSelfUpdate) {
        if (!oldPassword) {
            console.log(`[Password Change] Self-update requires old password, but none provided`);
            return res.status(400).json({ error: "修改密码需要提供旧密码" });
        }

        prisma.user.findUnique({ where: { id: userId }, select: { salt: true, passwordHash: true } }).then(user => {
            if (!user) return res.status(404).json({ error: "User not found" });
            if (!verifyPassword(oldPassword, user.salt, user.passwordHash)) return res.status(401).json({ error: "旧密码不正确" });
            updatePassword();
        }).catch(err => res.status(500).json({ error: err.message }));
    } else {
        // Admin reset - no old password verification needed
        console.log(`[Password Change] Admin reset mode - skipping old password verification`);
        updatePassword();
    }

    function updatePassword() {
        const { salt, hash } = hashPassword(password);
        console.log(`[Password Change] Generated hash for user ${userId}, salt: ${salt.substring(0, 8)}..., hash: ${hash.substring(0, 16)}...`);

        prisma.user.update({ where: { id: userId }, data: { passwordHash: hash, salt: salt } })
            .then(() => res.json({ message: "Password updated successfully" }))
            .catch(err => {
                if (err.code === 'P2025') return res.status(404).json({ error: "User not found" });
                res.status(500).json({ error: err.message });
            });
    }
});

// ==================== 班级管理 Routes (2026-09) ====================
app.get('/api/classes', authenticateToken, (req, res) => {
    if (req.user.role !== 'admin') return res.sendStatus(403);
    prisma.class.findMany({ include: { _count: { select: { students: true } } }, orderBy: { createdAt: 'asc' } })
        .then(rows => res.json(rows.map(r => ({ id: r.id, name: r.name, teacherId: r.teacherId, createdAt: r.createdAt, studentCount: r._count.students }))))
        .catch(err => res.status(500).json({ error: err.message }));
});

app.post('/api/classes', authenticateToken, (req, res) => {
    if (req.user.role !== 'admin') return res.sendStatus(403);
    const { name, teacherId } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: "班级名称不能为空" });
    const newId = 'c_' + Date.now();
    prisma.class.create({ data: { id: newId, name: name.trim(), teacherId: teacherId || null } })
        .then(() => res.json({ id: newId, name: name.trim(), teacherId: teacherId || null }))
        .catch(err => {
            if (err.code === 'P2002') return res.status(409).json({ error: "同名班级已存在" });
            res.status(500).json({ error: err.message });
        });
});

app.put('/api/classes/:id', authenticateToken, (req, res) => {
    if (req.user.role !== 'admin') return res.sendStatus(403);
    const { name, teacherId } = req.body;
    const data = {};
    if (name !== undefined) { if (!name.trim()) return res.status(400).json({ error: "班级名称不能为空" }); data.name = name.trim(); }
    if (teacherId !== undefined) data.teacherId = teacherId || null;
    prisma.class.update({ where: { id: req.params.id }, data })
        .then(() => res.json({ message: "更新成功" }))
        .catch(err => {
            if (err.code === 'P2025') return res.status(404).json({ error: "班级不存在" });
            if (err.code === 'P2002') return res.status(409).json({ error: "同名班级已存在" });
            res.status(500).json({ error: err.message });
        });
});

app.delete('/api/classes/:id', authenticateToken, (req, res) => {
    if (req.user.role !== 'admin') return res.sendStatus(403);
    prisma.class.findUnique({ where: { id: req.params.id }, include: { _count: { select: { students: true } } } }).then(row => {
        if (!row) return res.status(404).json({ error: "班级不存在" });
        if (row._count.students > 0) return res.status(409).json({ error: "该班级还有 " + row._count.students + " 名学生，请先移出后再删除" });
        return prisma.class.delete({ where: { id: req.params.id } }).then(() => res.json({ message: "班级已删除" }));
    }).catch(err => res.status(500).json({ error: err.message }));
});

app.post('/api/classes/:id/students', authenticateToken, (req, res) => {
    if (req.user.role !== 'admin') return res.sendStatus(403);
    const { userId } = req.body;
    if (!userId) return res.status(400).json({ error: "缺少用户ID" });
    prisma.class.findUnique({ where: { id: req.params.id } }).then(klass => {
        if (!klass) return res.status(404).json({ error: "班级不存在" });
        return prisma.user.findUnique({ where: { id: userId } }).then(u => {
            if (!u) return res.status(404).json({ error: "用户不存在" });
            if (u.isAnonymous) return res.status(400).json({ error: "匿名用户不能分班" });
            return prisma.user.update({ where: { id: userId }, data: { classId: req.params.id } })
                .then(() => res.json({ message: u.classId && u.classId !== req.params.id ? "已转班" : "已分入班级" }));
        });
    }).catch(err => res.status(500).json({ error: err.message }));
});

app.delete('/api/classes/:id/students/:userId', authenticateToken, (req, res) => {
    if (req.user.role !== 'admin') return res.sendStatus(403);
    prisma.user.updateMany({ where: { id: req.params.userId, classId: req.params.id }, data: { classId: null } })
        .then(r => r.count === 0 ? res.status(404).json({ error: "该学生不在此班级" }) : res.json({ message: "已移出班级" }))
        .catch(err => res.status(500).json({ error: err.message }));
});

app.get('/api/classes/:id/students', authenticateToken, (req, res) => {
    if (req.user.role !== 'admin') return res.sendStatus(403);
    prisma.user.findMany({ where: { classId: req.params.id }, select: { id: true, name: true, username: true, role: true, progress: { select: { courseId: true } } }, orderBy: { username: 'asc' } })
        .then(rows => res.json(rows.map(r => ({ id: r.id, name: r.name, username: r.username, role: r.role, progressCount: r.progress.length }))))
        .catch(err => res.status(500).json({ error: err.message }));
});


// Security (2026-12-08): API keys never leave the server; the browser only sees whether a key is configured.
const SETTINGS_KEY_FIELDS = ['deepseekApiKey', 'zhipuApiKey', 'openaiApiKey', 'qwenApiKey', 'geminiApiKey'];
const SETTINGS_KEY_MASK = '********';
app.get('/api/settings', (req, res) => {
    prisma.settings.findUnique({ where: { id: 1 } })
        .then(row => {
            if (!row) return res.json(row);
            const safe = { ...row };
            SETTINGS_KEY_FIELDS.forEach(k => { safe[k] = row[k] ? SETTINGS_KEY_MASK : ''; });
            res.json(safe);
        })
        .catch(err => { console.error("Settings read error:", err.message); res.status(500).json({ error: "读取设置失败" }); });
});

app.post('/api/settings', authenticateToken, (req, res) => {
    if (req.user.role !== 'admin') return res.sendStatus(403);

    const { provider, deepseekApiKey, deepseekModel, zhipuApiKey, zhipuModel, openaiBaseUrl, openaiApiKey, openaiModel, qwenApiKey, qwenModel, geminiApiKey, geminiModel } = req.body;
    const data = { provider, deepseekApiKey, deepseekModel, zhipuApiKey, zhipuModel, openaiBaseUrl, openaiApiKey, openaiModel, qwenApiKey, qwenModel, geminiApiKey, geminiModel };
    // Masked value means "unchanged": keep the stored key
    SETTINGS_KEY_FIELDS.forEach(k => { if (data[k] === SETTINGS_KEY_MASK || data[k] === undefined) delete data[k]; });
    prisma.settings.upsert({
        where: { id: 1 },
        update: data,
        create: { id: 1, ...data }
    }).then(() => res.json({ message: "Settings updated" }))
      .catch(err => res.status(500).json({ error: err.message }));
});

app.post('/api/ai/chat', authenticateToken, async (req, res) => { // Security (2026-12-08): login required
    try {
        req.setTimeout(300000);
        const result = await proxyAIRequest(req.body);
        res.json({ result });
    } catch (error) {
        console.error("AI Route Error:", error.message);
        res.status(500).json({ error: error.message });
    }
});

// --- Content Cache Routes ---
// --- Textbook source helpers (2026-12-08): 题目出处页只给教师/管理员看 ---
const SOURCE_FIELDS = ['sourcePage', 'sourceQuote', 'pageInRange', 'sourceSection', 'sourceTitle'];
function optionalUser(req) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return null;
    try { return jwt.verify(token, SECRET_KEY); } catch (e) { return null; }
}
const isStaff = u => !!u && (u.role === 'teacher' || u.role === 'admin');
function stripQuizSources(data) {
    try {
        const arr = JSON.parse(data);
        if (!Array.isArray(arr)) return data;
        return JSON.stringify(arr.map(q => { const c = { ...q }; SOURCE_FIELDS.forEach(f => delete c[f]); return c; }));
    } catch (e) { return data; }
}

app.get('/api/cache/:courseId/:nodeId/:type', (req, res) => {
    const { courseId, nodeId, type } = req.params;
    const user = optionalUser(req);
    if ((type === 'textbook_map' || type === 'textbook_meta') && !isStaff(user)) return res.json({ found: false });
    // 权限修正（2026-12-11）：隐藏课程的讲义、题库等只对教师和管理员开放
    (isStaff(user) ? Promise.resolve(null) : prisma.course.findUnique({ where: { id: courseId }, select: { status: true } }))
        .then(course => {
            if (course && course.status === 'hidden') return null;
            return prisma.contentCache.findUnique({ where: { courseId_nodeId_type: { courseId, nodeId, type } }, select: { data: true } });
        })
        .then(row => {
            if (!row) return res.json({ found: false });
            const data = (type === 'quiz_pool' && !isStaff(user)) ? stripQuizSources(row.data) : row.data;
            res.json({ found: true, data });
        })
        .catch(err => res.status(400).json({ error: err.message }));
});

app.post('/api/cache', authenticateToken, (req, res) => {
    const { courseId, nodeId, type, data } = req.body;
    const { id: userId, role } = req.user;

    // Security Check for Cache Modification
    prisma.course.findUnique({ where: { id: courseId }, select: { authorId: true } }).then(row => {
        if (!row) return res.status(404).json({ error: "Course not found" });
        const isAdmin = role === 'admin' || (userId === 't1' && role === 'teacher');
        if (isAdmin || row.authorId === userId) return saveCache();
        
        prisma.coursePermission.findFirst({ where: { courseId, userId } }).then(permRow => {
            if (!permRow) return res.status(403).json({ error: "Permission denied." });
            saveCache();
        }).catch(err => res.status(500).json({ error: err.message }));
    }).catch(err => res.status(500).json({ error: err.message }));

    function saveCache() {
        // XSS protection: sanitize AI-generated rich text before persisting
        const safeData = (type === 'lesson' || type === 'remediation') && typeof data === 'string'
            ? sanitizeHtml(data, {
                allowedTags: sanitizeHtml.defaults.allowedTags.concat(['img', 'video', 'audio', 'source', 'h1', 'h2']),
                allowedAttributes: {
                    '*': ['style', 'class', 'id'],
                    'a': ['href', 'name', 'target'],
                    'img': ['src', 'alt', 'title', 'width', 'height'],
                    'video': ['src', 'controls', 'width', 'height', 'poster'],
                    'audio': ['src', 'controls'],
                    'source': ['src', 'type']
                },
                allowedSchemes: ['http', 'https', 'mailto'],
                allowedSchemesByTag: { img: ['http', 'https', 'data'], video: ['http', 'https'], audio: ['http', 'https'], source: ['http', 'https'] }
              })
            : data;
        mergeQuizSources(type, courseId, nodeId, safeData).then(finalData =>
        prisma.contentCache.upsert({
            where: { courseId_nodeId_type: { courseId, nodeId, type } },
            update: { data: finalData },
            create: { courseId, nodeId, type, data: finalData, createdAt: new Date() }
        })).then(() => res.json({ message: "Cache saved" }))
          .catch(err => res.status(400).json({ error: err.message }));
    }
});

// 题库被教师在主界面编辑后，保留原题的教材出处字段（主界面不显示也不回传这些字段）
async function mergeQuizSources(type, courseId, nodeId, data) {
    if (type !== 'quiz_pool' || typeof data !== 'string') return data;
    try {
        const incoming = JSON.parse(data);
        if (!Array.isArray(incoming)) return data;
        const old = await prisma.contentCache.findUnique({ where: { courseId_nodeId_type: { courseId, nodeId, type } }, select: { data: true } });
        if (!old) return data;
        const prev = JSON.parse(old.data);
        if (!Array.isArray(prev)) return data;
        const byId = new Map(prev.map(q => [q.id, q]));
        return JSON.stringify(incoming.map(q => {
            const p = byId.get(q.id);
            if (!p) return q;
            const c = { ...q };
            SOURCE_FIELDS.forEach(f => { if (c[f] === undefined && p[f] !== undefined) c[f] = p[f]; });
            return c;
        }));
    } catch (e) { return data; }
}

// ==================== 教材审核 Routes (2026-12-08) ====================
async function canReviewCourse(user, courseId) {
    if (!isStaff(user)) return false;
    if (user.role === 'admin') return true;
    const c = await prisma.course.findUnique({ where: { id: courseId }, select: { authorId: true } });
    if (!c) return false;
    if (c.authorId === user.id) return true;
    const p = await prisma.coursePermission.findFirst({ where: { courseId, userId: user.id } });
    return !!p;
}
const cacheGet = (courseId, nodeId, type) => prisma.contentCache.findUnique({ where: { courseId_nodeId_type: { courseId, nodeId, type } }, select: { data: true } }).then(r => r ? r.data : null);

app.get('/api/review/courses', authenticateToken, async (req, res) => {
    try {
        if (!isStaff(req.user)) return res.sendStatus(403);
        const maps = await prisma.contentCache.findMany({ where: { nodeId: '__course__', type: 'textbook_map' }, select: { courseId: true } });
        const out = [];
        for (const m of maps) {
            if (!(await canReviewCourse(req.user, m.courseId))) continue;
            const c = await prisma.course.findUnique({ where: { id: m.courseId }, select: { id: true, title: true, status: true } });
            if (c) out.push(c);
        }
        res.json(out);
    } catch (e) { console.error('review courses', e.message); res.status(500).json({ error: '读取失败' }); }
});

app.get('/api/review/:courseId', authenticateToken, async (req, res) => {
    const { courseId } = req.params;
    try {
        if (!(await canReviewCourse(req.user, courseId))) return res.sendStatus(403);
        const course = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true, title: true, status: true, graphData: true } });
        if (!course) return res.status(404).json({ error: '课程不存在' });
        const map = JSON.parse((await cacheGet(courseId, '__course__', 'textbook_map')) || '{}');
        const meta = JSON.parse((await cacheGet(courseId, '__course__', 'textbook_meta')) || '{}');
        const rows = await prisma.contentCache.findMany({ where: { courseId, type: { in: ['lesson', 'quiz_pool'] } }, select: { nodeId: true, type: true, data: true } });
        const reviews = await prisma.$queryRaw`SELECT DISTINCT ON (node_id) node_id, decision, reviewer_name, created_at FROM content_review WHERE course_id = ${courseId} ORDER BY node_id, created_at DESC`;
        const revMap = new Map(reviews.map(r => [r.node_id, r]));
        const graph = typeof course.graphData === 'string' ? JSON.parse(course.graphData) : course.graphData;
        const nodes = (graph.nodes || []).map(n => {
            const q = rows.find(r => r.nodeId === n.id && r.type === 'quiz_pool');
            let quizCount = 0; try { quizCount = q ? JSON.parse(q.data).length : 0; } catch (e) {}
            return { id: n.id, label: n.label, sections: (map[n.id] || {}).sections || [],
                     hasLesson: rows.some(r => r.nodeId === n.id && r.type === 'lesson'), quizCount, review: revMap.get(n.id) || null };
        });
        res.json({ course: { id: course.id, title: course.title, status: course.status }, meta: { pageBase: meta.pageBase || null }, nodes });
    } catch (e) { console.error('review course', e.message); res.status(500).json({ error: '读取失败' }); }
});

app.get('/api/review/:courseId/:nodeId', authenticateToken, async (req, res) => {
    const { courseId, nodeId } = req.params;
    try {
        if (!(await canReviewCourse(req.user, courseId))) return res.sendStatus(403);
        const map = JSON.parse((await cacheGet(courseId, '__course__', 'textbook_map')) || '{}');
        const meta = JSON.parse((await cacheGet(courseId, '__course__', 'textbook_meta')) || '{}');
        const lesson = await cacheGet(courseId, nodeId, 'lesson');
        let quiz = []; try { quiz = JSON.parse((await cacheGet(courseId, nodeId, 'quiz_pool')) || '[]'); } catch (e) {}
        const history = await prisma.$queryRaw`SELECT decision, comment, flagged, reviewer_name, created_at FROM content_review WHERE course_id = ${courseId} AND node_id = ${nodeId} ORDER BY created_at DESC LIMIT 20`;
        res.json({ map: map[nodeId] || null, meta, lesson, quiz, history });
    } catch (e) { console.error('review node', e.message); res.status(500).json({ error: '读取失败' }); }
});

app.post('/api/review/:courseId/:nodeId', authenticateToken, async (req, res) => {
    const { courseId, nodeId } = req.params;
    const { decision, comment, flagged } = req.body || {};
    if (!['approved', 'needs_revision'].includes(decision)) return res.status(400).json({ error: '无效的审核结论' });
    try {
        if (!(await canReviewCourse(req.user, courseId))) return res.sendStatus(403);
        const flaggedStr = Array.isArray(flagged) ? flagged.slice(0, 20).map(String).join(',') : '';
        await prisma.$executeRaw`INSERT INTO content_review (course_id, node_id, decision, comment, flagged, reviewer_id, reviewer_name)
            VALUES (${courseId}, ${nodeId}, ${decision}, ${String(comment || '').slice(0, 2000)}, ${flaggedStr}, ${req.user.id}, ${req.user.name || req.user.username || ''})`;
        res.json({ message: '审核记录已保存' });
    } catch (e) { console.error('review save', e.message); res.status(500).json({ error: '保存失败' }); }
});

// ==================== 教材导入 Routes (2026-12-09) ====================
const IMPORT_ROOT = '/opt/fl1202/textbook/imports';
const importUpload = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => { const d = path.join(IMPORT_ROOT, '_uploads'); fs.mkdirSync(d, { recursive: true }); cb(null, d); },
        filename: (req, file, cb) => cb(null, 'up-' + Date.now() + '-' + Math.round(Math.random() * 1e9) + '.pdf')
    }),
    limits: { fileSize: 500 * 1024 * 1024 },
    fileFilter: (req, file, cb) => /\.pdf$/i.test(file.originalname) ? cb(null, true) : cb(new Error('只支持 PDF 文件'))
});
function startImportWorker(jobId) {
    const { spawn } = require('child_process');
    const p = spawn('node', ['/opt/fl1202/textbook/import_worker.js', jobId], { detached: true, stdio: 'ignore', cwd: '/opt/fl1202/server',
        env: { ...process.env, NODE_PATH: '/opt/fl1202/server/node_modules' } });
    p.unref();
}
async function createImportJob(req, kind, source, title, mode = 'full', courseId = null, dataDir = null) {
    const active = (await prisma.$queryRaw`SELECT count(*)::int AS n FROM import_job WHERE user_id = ${req.user.id} AND status IN ('queued','running')`)[0].n;
    if (active >= 2) { const e = new Error('您已有 2 个导入任务在进行中，请等它们完成后再提交。'); e.status = 429; throw e; }
    const id = 'imp_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    await prisma.$executeRaw`INSERT INTO import_job (id, user_id, user_name, kind, source, title, status, stage, progress, mode, course_id, data_dir)
        VALUES (${id}, ${req.user.id}, ${req.user.name || req.user.username || ''}, ${kind}, ${source}, ${title || ''}, 'queued', '排队中', 0, ${mode}, ${courseId}, ${dataDir})`;
    return id;
}

app.post('/api/import/pdf', authenticateToken, (req, res) => {
    if (!isStaff(req.user)) return res.sendStatus(403);
    importUpload.single('file')(req, res, async (err) => {
        if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'PDF 不能超过 500MB' : err.message });
        if (!req.file) return res.status(400).json({ error: '请选择 PDF 文件' });
        try {
            const fd = fs.openSync(req.file.path, 'r'); const head = Buffer.alloc(5); fs.readSync(fd, head, 0, 5, 0); fs.closeSync(fd);
            if (head.toString() !== '%PDF-') { fs.unlinkSync(req.file.path); return res.status(400).json({ error: '文件不是有效的 PDF' }); }
            const title = String(req.body.title || '').trim().slice(0, 60);
            const id = await createImportJob(req, 'pdf', req.file.originalname.slice(0, 200), title, req.body.mode === 'graph' ? 'graph' : 'full');
            const dir = path.join(IMPORT_ROOT, id); fs.mkdirSync(dir, { recursive: true });
            fs.renameSync(req.file.path, path.join(dir, 'source.pdf'));
            startImportWorker(id);
            res.json({ id });
        } catch (e) { try { fs.unlinkSync(req.file.path); } catch (x) {} res.status(e.status || 500).json({ error: e.status ? e.message : '提交失败' }); }
    });
});

app.post('/api/import/repo', authenticateToken, async (req, res) => {
    if (!isStaff(req.user)) return res.sendStatus(403);
    const url = String((req.body || {}).url || '').trim();
    const title = String((req.body || {}).title || '').trim().slice(0, 60);
    if (!/^https:\/\/(github\.com|gitee\.com)\/[\w.-]+\/[\w.-]+?(\.git)?\/?$/.test(url)) return res.status(400).json({ error: '请填写 GitHub 或 Gitee 的公开仓库地址，例如 https://github.com/用户名/仓库名' });
    try {
        const id = await createImportJob(req, 'repo', url.replace(/\/$/, ''), title, (req.body || {}).mode === 'graph' ? 'graph' : 'full');
        startImportWorker(id);
        res.json({ id });
    } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : '提交失败' }); }
});

// 课程的教材解析数据是否可用（决定“一键生成全课内容”走全书流程还是原流程）
app.get('/api/import/textbook/:courseId', authenticateToken, async (req, res) => {
    const { courseId } = req.params;
    try {
        if (!(await canReviewCourse(req.user, courseId))) return res.sendStatus(403);
        const src = (await prisma.$queryRaw`SELECT data_dir FROM import_job WHERE course_id = ${courseId} AND data_dir IS NOT NULL ORDER BY created_at DESC LIMIT 1`)[0];
        const legacy = !!(await cacheGet(courseId, '__course__', 'textbook_map'));
        const job = (await prisma.$queryRaw`SELECT id, kind, status, stage, progress, message FROM import_job WHERE course_id = ${courseId} ORDER BY created_at DESC LIMIT 1`)[0] || null;
        res.json({ available: !!(src && fs.existsSync(path.join(src.data_dir, 'sections.json'))), legacy, job });
    } catch (e) { console.error('import textbook', e.message); res.status(500).json({ error: '读取失败' }); }
});

// 按当前（教师修剪后的）图谱，依据教材生成全课内容。scope: missing（默认，只补缺）| all（全部重新生成）
app.post('/api/import/generate/:courseId', authenticateToken, async (req, res) => {
    const { courseId } = req.params;
    try {
        if (!(await canReviewCourse(req.user, courseId))) return res.sendStatus(403);
        const src = (await prisma.$queryRaw`SELECT data_dir FROM import_job WHERE course_id = ${courseId} AND data_dir IS NOT NULL ORDER BY created_at DESC LIMIT 1`)[0];
        if (!src || !fs.existsSync(path.join(src.data_dir, 'sections.json'))) return res.status(404).json({ error: '这门课没有教材解析数据，无法按教材生成内容。' });
        const running = (await prisma.$queryRaw`SELECT count(*)::int AS n FROM import_job WHERE course_id = ${courseId} AND kind = 'gen' AND status IN ('queued','running')`)[0].n;
        if (running) return res.status(409).json({ error: '这门课已有生成任务在进行中。' });
        const c = await prisma.course.findUnique({ where: { id: courseId }, select: { title: true } });
        const scope = (req.body || {}).scope === 'all' ? 'all' : 'missing';
        const id = await createImportJob(req, 'gen', scope, c ? c.title : '', 'full', courseId, src.data_dir);
        startImportWorker(id);
        res.json({ id });
    } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : '提交失败' }); }
});

app.get('/api/import/jobs', authenticateToken, async (req, res) => {
    if (!isStaff(req.user)) return res.sendStatus(403);
    try {
        const rows = req.user.role === 'admin'
            ? await prisma.$queryRaw`SELECT id, user_name, kind, source, title, status, stage, progress, message, course_id, created_at, updated_at FROM import_job ORDER BY created_at DESC LIMIT 30`
            : await prisma.$queryRaw`SELECT id, user_name, kind, source, title, status, stage, progress, message, course_id, created_at, updated_at FROM import_job WHERE user_id = ${req.user.id} ORDER BY created_at DESC LIMIT 30`;
        res.json(rows);
    } catch (e) { console.error('import jobs', e.message); res.status(500).json({ error: '读取失败' }); }
});

app.get('/api/import/jobs/:id', authenticateToken, async (req, res) => {
    if (!isStaff(req.user)) return res.sendStatus(403);
    try {
        const r = (await prisma.$queryRaw`SELECT id, user_id, user_name, kind, source, title, status, stage, progress, message, course_id, created_at, updated_at FROM import_job WHERE id = ${req.params.id}`)[0];
        if (!r || (req.user.role !== 'admin' && r.user_id !== req.user.id)) return res.sendStatus(404);
        delete r.user_id; res.json(r);
    } catch (e) { res.status(500).json({ error: '读取失败' }); }
});

// --- Course Permissions Routes (Multi-Teacher Support) ---

// Get all teachers with permission for a course
app.get('/api/courses/:id/permissions', authenticateToken, (req, res) => {
    // 权限修正（2026-12-11）：课程授权名单只对教师和管理员开放
    if (!isStaff(req.user)) return res.sendStatus(403);
    const courseId = req.params.id;

    prisma.coursePermission.findMany({
        where: { courseId },
        select: { userId: true, permissionLevel: true, grantedAt: true, grantedBy: true, user: { select: { name: true, username: true, role: true } } },
        orderBy: { grantedAt: 'desc' }
    }).then(rawRows => {
        const rows = rawRows.map(r => ({ ...r, name: r.user?.name, username: r.user?.username, role: r.user?.role }));
        res.json(rows);
    }).catch(err => res.status(500).json({ error: err.message }));
});

// Add teacher permission to a course
app.post('/api/courses/:id/permissions', authenticateToken, (req, res) => {
    const courseId = req.params.id;
    const { teacherId, permissionLevel } = req.body;
    const { id: adminId, role: adminRole } = req.user;

    // Permission Check: Only admins can assign
    if (adminRole !== 'admin') {
        return res.status(403).json({ error: "只有管理员可以分配课程权限" });
    }

    // Validate permission level
    const level = permissionLevel || 'member';
    if (level !== 'owner' && level !== 'member') {
        return res.status(400).json({ error: "无效的权限等级" });
    }

    // Verify teacher exists
    prisma.user.findUnique({ where: { id: teacherId }, select: { id: true, role: true, name: true } }).then(teacher => {
        if (!teacher) return res.status(404).json({ error: "用户不存在" });
        if (teacher.role !== 'teacher' && teacher.role !== 'admin') return res.status(400).json({ error: "只能授权给教师或管理员" });

        prisma.coursePermission.upsert({
            where: { courseId_userId: { courseId, userId: teacherId } },
            update: { permissionLevel: level, grantedBy: adminId, grantedAt: new Date() },
            create: { courseId, userId: teacherId, permissionLevel: level, grantedBy: adminId, grantedAt: new Date() }
        }).then(() => {
            const levelName = level === 'owner' ? '课程责任教师' : '课程团队成员';
            res.json({ message: `权限已授予（${levelName}）`, teacherId, teacherName: teacher.name, permissionLevel: level });
        }).catch(err => res.status(500).json({ error: err.message }));
    }).catch(err => res.status(500).json({ error: err.message }));
});

// Remove teacher permission from a course
app.delete('/api/courses/:id/permissions/:userId', authenticateToken, (req, res) => {
    const { id: courseId, userId: teacherId } = req.params;
    const { role: adminRole } = req.user;

    if (adminRole !== 'admin') {
        return res.status(403).json({ error: "只有管理员可以移除权限" });
    }

    prisma.coursePermission.delete({ where: { courseId_userId: { courseId, userId: teacherId } } })
        .then(() => res.json({ message: "权限已移除" }))
        .catch(err => {
            if (err.code === 'P2025') return res.json({ message: "该教师没有此课程的权限" });
            res.status(500).json({ error: err.message });
        });
});



// Duplicate route removed (correct version exists above)



app.get('/api/courses', (req, res) => {
    // Optional Auth: Decode token if present, else default to student
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    let user = { role: 'student', id: null };

    if (token) {
        try {
            user = jwt.verify(token, SECRET_KEY);
        } catch (e) {
            // Invalid token -> Treat as student (or could 403, but let's be graceful for public view)
        }
    }
    const { id: userId, role } = user;
    const isTeacherOrAdmin = role === 'teacher' || role === 'admin';

    prisma.course.findMany({ select: { id: true, title: true, description: true, graphData: true, createdAt: true, status: true, authorId: true } }).then(rawRows => {
        const rows = rawRows.map(r => ({ ...r, createdAt: r.createdAt.getTime() }));
        let visibleRows = rows;
        if (!isTeacherOrAdmin) visibleRows = rows.filter(r => r.status !== 'hidden');

        if (role === 'teacher' && userId) {
            prisma.coursePermission.findMany({ where: { userId }, select: { courseId: true, permissionLevel: true } }).then(permissions => {
                const permissionMap = new Map(permissions.map(p => [p.courseId, p.permissionLevel]));
                const courses = visibleRows.map(row => {
                    const isAuthor = row.authorId === userId;
                    const permLevel = permissionMap.get(row.id);
                    let parsedGraph = { nodes: [], edges: [] };
                    try { parsedGraph = typeof row.graphData === 'string' ? JSON.parse(row.graphData || '{"nodes":[],"edges":[]}') : row.graphData || {nodes:[], edges:[]}; } catch(e){}
                    return { ...row, graphData: parsedGraph, rawText: "", hasPermission: isAuthor || !!permLevel, permissionLevel: isAuthor ? 'owner' : (permLevel || null) };
                });
                res.json(courses);
            }).catch(err => res.status(500).json({ error: err.message }));
        } else if (role === 'admin') {
            const courses = visibleRows.map(row => {
                let parsedGraph = { nodes: [], edges: [] };
                try { parsedGraph = typeof row.graphData === 'string' ? JSON.parse(row.graphData || '{"nodes":[],"edges":[]}') : row.graphData || {nodes:[], edges:[]}; } catch(e){}
                return { ...row, graphData: parsedGraph, rawText: "", hasPermission: true, permissionLevel: 'owner' };
            });
            res.json(courses);
        } else {
            const courses = visibleRows.map(row => {
                let parsedGraph = { nodes: [], edges: [] };
                try { parsedGraph = typeof row.graphData === 'string' ? JSON.parse(row.graphData || '{"nodes":[],"edges":[]}') : row.graphData || {nodes:[], edges:[]}; } catch(e){}
                return { ...row, graphData: parsedGraph, rawText: "", hasPermission: false };
            });
            res.json(courses);
        }
    }).catch(err => res.status(400).json({ error: err.message }));
});


app.get('/api/courses/:id', (req, res) => {
    // Optional Auth
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    let user = { role: 'student', id: null };

    if (token) {
        try { user = jwt.verify(token, SECRET_KEY); } catch (e) { }
    }
    const { id: userId, role } = user;

    prisma.course.findUnique({ where: { id: req.params.id } }).then(row => {
        if (!row) return res.status(404).json({ error: "Course not found" });
        // 权限修正（2026-12-11）：隐藏课程只对教师和管理员开放
        if (row.status === 'hidden' && role !== 'teacher' && role !== 'admin') return res.status(404).json({ error: "Course not found" });
        row.createdAt = row.createdAt.getTime();
        
        let parsedGraph = { nodes: [], edges: [] };
        try { parsedGraph = typeof row.graphData === 'string' ? JSON.parse(row.graphData || '{"nodes":[],"edges":[]}') : row.graphData || {nodes:[], edges:[]}; } catch(e){}

        if (role === 'admin') {
            res.json({ ...row, graphData: parsedGraph, hasPermission: true, permissionLevel: 'owner' });
        } else if (role === 'teacher' && userId) {
            if (row.authorId === userId) {
                res.json({ ...row, graphData: parsedGraph, hasPermission: true, permissionLevel: 'owner' });
            } else {
                prisma.coursePermission.findUnique({ where: { courseId_userId: { courseId: req.params.id, userId } }, select: { permissionLevel: true } }).then(permRow => {
                    res.json({ ...row, graphData: parsedGraph, hasPermission: !!permRow, permissionLevel: permRow?.permissionLevel || null });
                }).catch(err => res.status(500).json({ error: err.message }));
            }
        } else {
            res.json({ ...row, graphData: parsedGraph, hasPermission: false, permissionLevel: null });
        }
    }).catch(err => res.status(400).json({ error: err.message }));
});

app.put('/api/courses/:id/visibility', authenticateToken, (req, res) => {
    const { hidden } = req.body;
    const { id: userId, role } = req.user;

    // Only Admin or Author can toggle visibility
    prisma.course.findUnique({ where: { id: req.params.id }, select: { authorId: true } }).then(row => {
        if (!row) return res.status(404).json({ error: "Course not found" });
        if (role !== 'admin' && row.authorId !== userId) return res.sendStatus(403);
        const newStatus = hidden ? 'hidden' : 'ready';
        prisma.course.update({ where: { id: req.params.id }, data: { status: newStatus } }).then(() => {
            res.json({ message: `Course ${hidden ? 'hidden' : 'visible'}` });
        }).catch(err => res.status(500).json({ error: err.message }));
    }).catch(err => res.status(500).json({ error: err.message }));
});

// 权限修正（2026-12-11）：
// - 保存已有课程时不改写作者（原来课程团队成员保存后作者会变成他自己）
// - 区分负责人与成员：创建者、管理员、owner 可修改课程信息和图谱结构；
//   member 只能编辑教学资源（讲义、题库、节点视频），不能改课程名称/简介/教材原文/状态/图谱结构
// - 只有创建者或管理员可以修改课程状态（可见性）
function stableStr(v) {
    if (Array.isArray(v)) return '[' + v.map(stableStr).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stableStr(v[k])).join(',') + '}';
    return JSON.stringify(v);
}
function graphStructure(value) {
    let g; try { g = typeof value === 'string' ? JSON.parse(value) : value; } catch (e) { g = null; }
    g = g || { nodes: [], edges: [] };
    const nodes = (g.nodes || []).map(({ videoUrl, x, y, fx, fy, vx, vy, index, ...rest }) => rest).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const edges = (g.edges || []).map(e => ({ ...e, source: e.source && typeof e.source === 'object' ? e.source.id : e.source, target: e.target && typeof e.target === 'object' ? e.target.id : e.target, index: undefined }))
        .map(stableStr).sort();
    return stableStr({ nodes, edges });
}
function memberChangesStructure(before, after) {
    return ['title', 'description', 'rawText', 'status'].some(k => after[k] !== undefined && after[k] !== before[k])
        || (after.graphData !== undefined && graphStructure(before.graphData) !== graphStructure(after.graphData));
}

app.post('/api/courses', authenticateToken, async (req, res) => {
    const body = req.body || {};
    const { id, title, description, rawText, graphData, createdAt, status, authorId } = body;
    const { id: userId, role } = req.user;
    try {
        if (!id || typeof id !== 'string') return res.status(400).json({ error: '课程编号不能为空。' });
        const old = await prisma.course.findUnique({ where: { id }, select: { authorId: true, title: true, description: true, rawText: true, graphData: true, status: true } });
        if (old) {
            const isAdmin = role === 'admin' || (userId === 't1' && role === 'teacher');
            const isAuthor = old.authorId === userId;
            let level = null;
            if (!isAdmin && !isAuthor) {
                const perm = await prisma.coursePermission.findFirst({ where: { courseId: id, userId } });
                if (!perm) return res.status(403).json({ error: "Permission denied." });
                level = perm.permissionLevel || 'member';
            }
            if (level === 'member' && memberChangesStructure(old, body))
                return res.status(403).json({ error: '课程团队成员只能编辑教学资源（讲义、题库、节点视频），不能修改课程信息或图谱结构。如需修改，请联系课程负责人。' });
            if (!isAdmin && !isAuthor && status !== undefined && status !== old.status)
                return res.status(403).json({ error: '只有课程创建者或管理员可以调整课程状态。' });
            await prisma.course.update({ where: { id }, data: { title, description, rawText, graphData, status: status || old.status || 'draft' } });
            return res.json({ message: "Saved", id });
        }
        if (role !== 'teacher' && role !== 'admin') return res.sendStatus(403);
        const created = await prisma.course.create({ data: { id, title, description, rawText, graphData, createdAt: new Date(createdAt || Date.now()), status: status || 'draft',
            authorId: (role === 'admin' && authorId) ? authorId : userId } });
        res.json({ message: "Saved", id: created.id });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.delete('/api/courses/:id', authenticateToken, (req, res) => {
    // Rely on Token
    const { id: qUserId, role: qRole } = req.user;

    prisma.course.findUnique({ where: { id: req.params.id }, select: { authorId: true } }).then(row => {
        if (!row) return res.status(404).json({ error: "Course not found" });
        const isAdmin = qRole === 'admin' || (qUserId === 't1' && qRole === 'teacher');
        // 权限修正（2026-12-11）：删除课程只允许创建者或管理员，课程团队成员不能删除
        if (isAdmin || row.authorId === qUserId) return deleteCourse();
        return res.status(403).json({ error: '只有课程创建者或管理员可以删除课程。' });

        function deleteCourse() {
            prisma.coursePermission.deleteMany({ where: { courseId: req.params.id } }).then(() => {
                return prisma.contentCache.deleteMany({ where: { courseId: req.params.id } });
            }).then(() => {
                return prisma.progress.deleteMany({ where: { courseId: req.params.id } });
            }).then(() => {
                return prisma.course.delete({ where: { id: req.params.id } });
            }).then(() => res.json({ message: "Deleted" }))
              .catch(err => res.status(400).json({ error: err.message }));
        }
    }).catch(err => res.status(500).json({ error: err.message }));
});

app.get('/api/progress/:userId/:courseId', authenticateToken, (req, res) => {
    const { userId, courseId } = req.params;
    // Security: Only allow fetching own progress or admin
    if (req.user.id !== userId && req.user.role !== 'admin') return res.sendStatus(403);

    prisma.progress.findUnique({ where: { userId_courseId: { userId, courseId } }, select: { data: true } })
        .then(row => {
            const parsedData = typeof row?.data === 'string' ? JSON.parse(row.data) : row?.data;
            res.json(parsedData || {});
        })
        .catch(err => res.status(400).json({ error: err.message }));
});

// 学习进度按知识点合并（2026-12-11）：原来整份替换，手机和电脑同时学习时会互相覆盖。
// 现在逐个知识点合并：客户端上传的“未解锁/可学习”是本地推算出的初始状态，不能覆盖库里已有的
// “学习中/需复习/已掌握”；“学习中”不覆盖“需复习/已掌握”；其余按上传为准（如测验失败转为需复习）。attempts 取较大值。
const PROGRESS_RANK = { LOCKED: 0, AVAILABLE: 1, LEARNING: 2, REMEDIATION: 3, MASTERED: 4 };
function mergeProgress(stored, incoming) {
    const out = { ...(stored && typeof stored === 'object' ? stored : {}) };
    for (const [nodeId, val] of Object.entries(incoming || {})) {
        if (!val || typeof val !== 'object') continue;
        const old = out[nodeId];
        if (!old) { out[nodeId] = val; continue; }
        const inRank = PROGRESS_RANK[val.status] ?? 0, oldRank = PROGRESS_RANK[old.status] ?? 0;
        // 初始状态不覆盖学习过的状态；“学习中”不覆盖“需复习/已掌握”（另一端已有更新结果）
        const keepOld = (inRank <= 1 && oldRank >= 2) || (val.status === 'LEARNING' && oldRank >= 3);
        out[nodeId] = { ...old, ...(keepOld ? {} : val), status: keepOld ? old.status : val.status,
            attempts: Math.max(Number(old.attempts) || 0, Number(val.attempts) || 0) };
    }
    return out;
}

app.post('/api/progress', authenticateToken, async (req, res) => {
    const { userId, courseId, data } = req.body;
    // Security: Only allow saving own progress
    if (req.user.id !== userId) return res.sendStatus(403);
    if (!courseId || !data || typeof data !== 'object' || Array.isArray(data)) return res.status(400).json({ error: '进度数据无效。' });
    try {
        // 在事务里读-合并-写，并对该行加锁，避免两端并发保存时的读写交错
        const merged = await prisma.$transaction(async (tx) => {
            const rows = await tx.$queryRaw`SELECT data FROM progress WHERE "userId" = ${userId} AND "courseId" = ${courseId} FOR UPDATE`;
            const stored = rows[0] ? (typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data) : null;
            const next = mergeProgress(stored, data);
            await tx.progress.upsert({ where: { userId_courseId: { userId, courseId } }, update: { data: next }, create: { userId, courseId, data: next } });
            return next;
        });
        res.json({ message: "Saved", data: merged });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.get('*', (req, res) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return res.status(404).json({ error: 'Not Found' });
    res.sendFile(path.join(__dirname, '..', 'dist', 'index.html'));
});

// CRITICAL FIX: Bind to 0.0.0.0 to ensure IPv4 accessibility for local proxies and external clients
const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`✅ Server running on http://0.0.0.0:${PORT}`);
});

// Increase Server Timeout to 10 minutes (600,000 ms) for large uploads
server.timeout = 600000;
server.keepAliveTimeout = 600000;
server.headersTimeout = 601000;
