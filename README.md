# 认知图谱学习平台 - 系统功能说明书

**版本**: 2.0
**更新日期**: 2026-12-11
**系统名称**: 认知图谱学习平台 (Cognitive Map Learning Platform)

> 本说明书描述 2026-12-11 正式上线的功能。逐次改动、线上文件哈希、备份与回退方法见
> [docs/运维发布记录-2026-12-08至12-11.md](docs/运维发布记录-2026-12-08至12-11.md)；教材生成脚本见 [textbook/README.md](textbook/README.md)。

---

## 目录

1. [系统概述](#系统概述)
2. [系统架构](#系统架构)
3. [核心功能模块](#核心功能模块)
4. [用户角色与权限](#用户角色与权限)
5. [技术栈](#技术栈)
6. [数据模型](#数据模型)
7. [API接口文档](#api接口文档)
8. [安全机制](#安全机制)
9. [部署说明](#部署说明)
10. [系统配置](#系统配置)

---

## 系统概述

### 产品定位

认知图谱学习平台是一个以教材为依据、AI 辅助生成的教学系统：教师上传教材（文字版 PDF 或开源教材仓库），平台通读整本教材构建知识图谱，教师按教学对象修剪图谱后，平台依据对应的教材原文为每个知识点生成讲义（含教材插图、交互动画）和过关题库；学生沿知识图谱逐点学习、测验过关、解锁后续知识点。

### 核心特性

- **教材全书解析**: 通读整本教材，识别章节、插图，构建知识图谱
- **教师修剪图谱**: 按教学对象增删、修改知识点和先修关系
- **贴合教材的内容生成**: 讲义和题目依据对应的教材原文生成，保留教材插图和交互动画
- **出处可追溯**: 每道题标注教材页码或小节，仅教师可见，供审核使用
- **教材审核**: 教师逐知识点审核讲义与题库，留存审核记录
- **可视化学习路径**: 基于 D3.js 的交互式知识图谱，先修关系锁定/解锁
- **自适应学习**: 测验未通过进入补习，通过后解锁后续知识点
- **多端一致**: 电脑和手机共用同一套前端和后台，学习进度按知识点合并
- **多角色协作**: 管理员、教师（课程负责人 / 团队成员）、学生

### 应用场景

- 高校专业基础课、专业核心课、拓展课的课程建设与自主学习
- 教材配套的过关练习与学习辅导

---

## 系统架构

### 总体架构

```mermaid
graph TB
    subgraph "前端层 Frontend"
        A[React应用<br/>Vite + TypeScript]
        A1[组件层<br/>15个组件]
        A2[服务层<br/>4个服务模块]
        A3[独立页面<br/>教材审核/教材导入/班级管理]
    end

    subgraph "后端层 Backend"
        B[Node.js服务器<br/>Express + Prisma]
        B1[API路由层<br/>RESTful API]
        B2[认证中间件<br/>JWT Token]
        B3[AI代理层<br/>多模型支持]
        B4[教材导入后台任务<br/>import_worker]
    end

    subgraph "教材处理 textbook/"
        E1[PDF解析<br/>PyMuPDF]
        E2[教材仓库解析<br/>mkdocs Markdown]
        E3[图谱与内容生成]
    end

    subgraph "数据层 Data"
        C[(PostgreSQL 16)]
        C1[用户/班级]
        C2[课程/权限]
        C3[学习进度]
        C4[内容缓存]
        C5[审核记录/导入任务]
        F[/uploads<br/>视频、图片、教材插图与动画/]
    end

    subgraph "AI服务层"
        D[大模型<br/>当前使用 DeepSeek]
    end

    A --> B
    B --> C
    B --> F
    B --> D
    B4 --> E1
    B4 --> E2
    B4 --> E3
    E3 --> D
```

### 技术架构分层

| 层级             | 技术栈                         | 职责                               |
| ---------------- | ------------------------------ | ---------------------------------- |
| **展示层** | React 19 + TypeScript          | UI渲染、用户交互、电脑/手机适配    |
| **业务层** | Express.js + Node.js           | 业务逻辑、API服务、权限校验        |
| **教材处理** | Python (PyMuPDF) + Node.js 脚本 | 教材解析、图谱与内容生成            |
| **数据层** | PostgreSQL 16 + Prisma         | 数据持久化                         |
| **AI层**   | 多模型集成（当前 DeepSeek）     | 内容生成、智能问答                 |

---

## 核心功能模块

### 1. 用户认证模块

**功能说明**:

- 用户注册与登录
- JWT Token认证
- 角色权限验证
- 登录状态校验

**核心组件**:

- `AuthModal.tsx` - 登录/注册界面
- `ChangePassword.tsx` - 修改密码
- `authService.ts` - 认证服务

**关键功能**:

- ✅ 未登录访客可浏览公开课程（匿名身份）
- ✅ 注册时匿名学习记录迁移到新账户（只接受匿名身份迁移）
- ✅ 24小时Token有效期
- ✅ 密码PBKDF2加密
- ✅ 启动时向后台校验登录状态（`/api/auth/me`）：令牌过期或无效即清除本地登录信息，按访客显示，避免“显示已登录、实际未登录”

---

### 2. 课程管理与教材建课模块

**功能说明**:

- 依据教材建课（教材全书解析）
- 知识图谱修剪
- 一键生成全课内容
- 手工导入 JSON
- 课程发布与可见性控制

**核心组件**:

- `Dashboard.tsx` - 课程列表展示
- `CourseCreator.tsx` - 创建新课程 / 编辑课程
- `TextbookImportPanel.tsx` - 教材全书解析面板
- `ForceGraph.tsx` - 知识图谱可视化与编辑

**创建流程**（“创建新课程”页）:

```mermaid
graph LR
    A[上传文字版PDF<br/>或填写教材仓库地址] --> B[服务器通读整本教材<br/>构建知识图谱]
    B --> C[教师修剪图谱<br/>增删知识点/先修关系]
    C --> D[一键生成全课内容<br/>讲义+题库]
    D --> E[教材审核页审核]
    E --> F[发布课程]
```

**关键功能**:

- ✅ 文字版 PDF：逐页提取文字，按书签或字号识别章节，提取教材插图和页面预览
- ✅ 教材仓库（mkdocs 结构的网络教材，如 GitHub 开源教材）：按章节/小节解析，保留插图、Mermaid 示意图和交互动画
- ✅ 扫描版（图片型）PDF 无法提取文字，提交时拒绝并提示
- ✅ 图谱生成后由教师修剪，再按修剪后的图谱逐知识点生成内容
- ✅ 讲义依据该知识点对应的教材原文生成，嵌入教材插图和交互动画
- ✅ 题目由 AI 依据教材原文生成，标注出处（PDF 为页码，网络教材为小节）
- ✅ 后台任务执行，前端显示进度；大模型余额不足、Key 无效、限流等失败原因会明确提示
- ✅ 保留“手工导入 JSON”方式
- ✅ 可视化编辑节点和连线、视频上传到知识点
- ⛔ 原“AI 自动生成”（仅凭摘要文字生成图谱和内容）已停用

**教材导入页**（`/import.html`）: 查看本人全部导入任务的状态、进度和失败原因。

---

### 3. 教材审核模块

**功能说明**:

- 教师逐知识点审核 AI 生成的讲义和题库
- 对照教材原页核对题目出处
- 记录审核结论

**页面**: `/review.html`（课程列表页左下角“教材审核”按钮，仅教师/管理员可见）

**关键功能**:

- ✅ 每道题显示教材出处（页码或小节）和原文摘录，可打开对应教材原页预览
- ✅ 审核结论（通过 / 需修改）和意见写入 `content_review` 表，保留审核人和时间，可追溯
- ✅ 只能审核本人有权限的课程
- ✅ 出处信息只对教师和管理员返回，学生端接口中不含出处字段

---

### 4. 学习模块

**功能说明**:

- 知识点学习
- 教材讲义（含插图、交互动画）
- 视频学习
- AI导师答疑
- 测验系统

**核心组件**:

- `CourseLearner.tsx` - 课程学习界面
- `LearningPanel.tsx` - 学习面板
- `RichTextEditor.tsx` - 富文本编辑器（教师编辑讲义）

**学习流程**:

```mermaid
graph TB
    A[选择课程] --> B[查看知识图谱]
    B --> C[点击可学习节点]
    C --> D[阅读讲义<br/>插图/交互动画]
    D --> E{观看视频?}
    E -->|是| F[观看教学视频]
    E -->|否| G[与AI导师对话]
    F --> G
    G --> H[开始测验]
    H --> I{是否通过?}
    I -->|是| J[节点标记为已掌握]
    I -->|否| K[进入补习模式]
    K --> D
    J --> L[解锁后续节点]
```

**关键功能**:

- ✅ 依赖关系锁定
- ✅ 讲义打开时从开头显示
- ✅ 补习模式重新讲解
- ✅ 3/3题目全对才通过（从题库中抽题）
- ✅ AI导师对话辅导（需登录）
- ✅ 学习进度按知识点合并保存（见下）

**学习进度同步**:

- 后台按知识点逐个合并，不再整份覆盖；同一学生在电脑和手机上同时学习，不会互相覆盖
- 合并规则：同一知识点取更高状态（未解锁 < 可学习 < 学习中 < 补习中 < 已掌握），已掌握不会被回退
- “学习中”状态写入数据库；页面回到前台时自动刷新进度

---

### 5. 手机端

**定位**: 手机端只做学生学习；管理功能在电脑端完成。电脑和手机使用同一套前端代码和同一个后台，不另外维护手机 App。

**手机上可用**（屏幕宽度小于 768px）:

- ✅ 课程列表、知识图谱（自动缩放到屏幕内）、讲义（插图和动画不超出屏幕）、测验、AI导师、学习进度

**手机上显示“请在电脑端操作”**:

- 创建/编辑课程、课程权限、个人中心与系统设置（含修改密码）、教材审核、教材导入、班级管理

**说明**: 教师或管理员在手机上登录时，按学生界面显示；讲义编辑等教师按钮在手机上隐藏。

---

### 6. AI内容生成模块

**功能说明**:

- 知识图谱生成（教材解析后）
- 讲义与题库生成（依据教材原文）
- 补习内容生成
- 智能答疑

**核心组件**:

- `geminiService.ts` - 前端 AI 调用（经后台代理）
- `server/server.js` 中的 `proxyAIRequest` - 多模型代理
- `textbook/import_generate.js`、`textbook/import_worker.js` - 教材建课生成

**支持的AI模型**:

| 模型       | 提供商   | 说明                     |
| ---------- | -------- | ------------------------ |
| DeepSeek   | DeepSeek | 当前线上使用             |
| GLM-4      | 智谱AI   | 可在系统设置中切换       |
| Qwen       | 阿里云   | 可在系统设置中切换       |
| Gemini     | Google   | 可在系统设置中切换       |
| OpenAI兼容 | 本地部署 | 可在系统设置中切换       |

**内容缓存机制**（`content_cache` 表）:

- ✅ 讲义（lesson）、补习（remediation）、题库（quiz_pool）缓存，避免重复生成
- ✅ 教材结构（textbook_map、textbook_meta）只对教师/管理员返回

---

### 7. 权限管理模块

**功能说明**:

- 课程权限分配
- 教师团队管理
- 权限级别控制

**核心组件**:

- `CoursePermissionsModal.tsx` - 权限管理界面
- `UserManagement.tsx` - 用户管理

**权限级别**:

| 级别              | 名称         | 权限                                                     |
| ----------------- | ------------ | -------------------------------------------------------- |
| **owner**   | 课程责任教师 | 编辑课程信息、状态、图谱结构和教学资源；管理课程权限     |
| **member**  | 课程团队成员 | 只能编辑教学资源（讲义、题库、视频）；改课程信息/状态/图谱结构被拒绝 |
| **student** | 学生         | 仅学习                                                   |

**关键功能**:

- ✅ 保存已有课程时不改变课程作者
- ✅ 删除课程限创建者或管理员
- ✅ 授权名单只对教师和管理员开放

---

### 8. 系统设置与班级管理

**核心组件**:

- `SettingsModal.tsx` - 设置界面
- `/classadmin.html` - 班级管理页（课程列表页左下角“班级管理”按钮，仅管理员）

**管理员功能**:

- ✅ 创建教师账号、删除用户、重置密码
- ✅ 配置AI参数（API Key 保存后只显示 `********`，不再返回明文）
- ✅ 班级创建、编辑和学生分班

---

## 用户角色与权限

### 角色定义

```mermaid
graph TD
    A[用户角色] --> B[管理员 Admin]
    A --> C[教师 Teacher]
    A --> D[学生 Student]

    B --> B1[所有权限]
    B --> B2[用户与班级管理]
    B --> B3[系统设置]
    B --> B4[查看所有课程]

    C --> C1[依据教材创建课程]
    C --> C2[编辑授权课程]
    C --> C3[审核教材内容]
    C --> C4[管理课程权限 owner]

    D --> D1[学习课程]
    D --> D2[查看进度]
    D --> D3[与AI对话]
```

### 权限矩阵

| 功能                 | 管理员 | 教师                 | 学生 |
| -------------------- | ------ | -------------------- | ---- |
| **用户管理**   |        |                      |      |
| 创建教师账号         | ✅     | ❌                   | ❌   |
| 重置密码             | ✅     | ❌                   | ❌   |
| 删除用户             | ✅     | ❌                   | ❌   |
| **课程管理**   |        |                      |      |
| 创建课程 / 教材导入  | ✅     | ✅                   | ❌   |
| 编辑课程信息与图谱   | ✅     | ✅ (作者/owner)      | ❌   |
| 编辑教学资源         | ✅     | ✅ (作者/owner/member) | ❌ |
| 删除课程             | ✅     | ✅ (创建者)          | ❌   |
| 查看隐藏课程         | ✅     | ✅                   | ❌   |
| 管理课程权限         | ✅     | ✅ (owner)           | ❌   |
| 教材审核             | ✅     | ✅ (有权限的课程)    | ❌   |
| 查看题目出处         | ✅     | ✅                   | ❌   |
| 上传视频/图片        | ✅     | ✅                   | ❌   |
| **学习功能**   |        |                      |      |
| 学习课程             | ✅     | ✅                   | ✅   |
| 查看进度             | ✅     | ✅                   | ✅   |
| AI对话               | ✅     | ✅                   | ✅ (需登录) |
| **系统设置**   |        |                      |      |
| 配置AI模型           | ✅     | ❌                   | ❌   |

> 手机端（宽度 < 768px）所有角色只提供学习功能，管理类操作需在电脑端完成。

---

## 技术栈

### 前端技术栈

| 技术                   | 版本    | 用途         |
| ---------------------- | ------- | ------------ |
| **React**        | 19.2    | UI框架       |
| **TypeScript**   | 5.8     | 类型系统     |
| **Vite**         | 6.2     | 构建工具     |
| **D3.js**        | 7.9     | 图谱可视化   |
| **TipTap**       | 3.x     | 富文本编辑器 |
| **marked**       | 17.x    | Markdown 渲染 |
| **Lucide React** | 0.555   | 图标库       |
| **PDF.js**       | 4.10.38 | 前端 PDF 读取 |

### 后端技术栈

| 技术              | 版本 | 用途                 |
| ----------------- | ---- | -------------------- |
| **Node.js** | 18   | 运行环境（线上 v18.20） |
| **Express** | 4.x  | Web框架              |
| **Prisma**  | -    | ORM                  |
| **PostgreSQL** | 16 | 数据库（Docker 容器） |
| **JWT**     | -    | 身份认证             |
| **Multer**  | -    | 文件上传             |
| **Python 3 + PyMuPDF** | - | 教材 PDF 解析（独立 venv） |

---

## 数据模型

### 数据库设计

Prisma 模型定义见 `server/prisma/schema.prisma`；教材审核与导入两张表在 Prisma 之外，用原生 SQL 访问，建表语句见 `sql/2026-12-textbook-review-import.sql`。

```mermaid
erDiagram
    USERS ||--o{ COURSES : creates
    USERS ||--o{ PROGRESS : has
    COURSES ||--o{ PROGRESS : tracks
    COURSES ||--o{ COURSE_PERMISSIONS : grants
    USERS ||--o{ COURSE_PERMISSIONS : receives
    COURSES ||--o{ CONTENT_CACHE : stores
    COURSES ||--o{ CONTENT_REVIEW : reviewed
    USERS ||--o{ IMPORT_JOB : submits
    CLASSES ||--o{ USERS : contains
```

| 表 | 说明 |
|---|---|
| `users` | 用户：用户名、PBKDF2 盐和哈希、角色（student / teacher / admin）、是否匿名 |
| `classes` | 班级 |
| `courses` | 课程：标题、简介、图谱（JSON）、状态（draft / ready / hidden）、作者 |
| `progress` | 学习进度：每个学生每门课一行，JSON 存每个知识点的状态；保存时按知识点合并 |
| `course_permissions` | 课程权限：owner / member |
| `content_cache` | 内容缓存：lesson、remediation、quiz_pool、textbook_map、textbook_meta |
| `settings` | AI 模型配置 |
| `content_review` | 教材审核记录：课程、知识点、结论、意见、审核人、时间 |
| `import_job` | 教材导入任务：来源（PDF / 仓库）、模式（graph 先生成图谱 / full）、状态、进度、失败原因 |

**题库题目字段**（`quiz_pool`）: 题干、选项、答案、解析，以及出处字段 `sourcePage` / `sourceSection` / `sourceQuote`（仅对教师和管理员返回）。

---

## API接口文档

“认证”列：✅ 必需登录；可选 = 不登录也可访问，登录后按角色返回更多内容。

### 认证相关

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| POST | /api/auth/signup | 无 | 注册；可带匿名身份 tempId 迁移学习记录 |
| POST | /api/auth/login | 无 | 登录，返回 JWT |
| GET | /api/auth/me | ✅ | 校验令牌，返回当前用户；令牌无效返回 401/403 |
| POST | /api/auth/sync | ✅ | 把匿名身份的记录迁移到本人账户 |

### 课程相关

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| GET | /api/courses | 可选 | 课程列表（隐藏课程只对教师/管理员返回） |
| GET | /api/courses/:id | 可选 | 课程详情 + 权限标识；隐藏课程只对教师/管理员返回 |
| POST | /api/courses | ✅ | 创建/更新课程；member 只能改教学资源 |
| DELETE | /api/courses/:id | ✅ | 删除课程（创建者或管理员） |
| PUT | /api/courses/:id/visibility | ✅ | 切换可见性（owner / 管理员） |

### 权限管理

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| GET | /api/courses/:id/permissions | ✅ | 授权名单（教师/管理员） |
| POST | /api/courses/:id/permissions | ✅ | 添加授权（owner / 管理员） |
| DELETE | /api/courses/:id/permissions/:userId | ✅ | 移除授权（owner / 管理员） |

### 内容缓存

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| GET | /api/cache/:courseId/:nodeId/:type | 可选 | 读取讲义/题库等；学生拿到的题库不含出处；隐藏课程只对教师/管理员返回 |
| POST | /api/cache | ✅ | 保存讲义/题库（作者、授权教师、管理员） |

### 教材导入

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| POST | /api/import/pdf | ✅ 教师/管理员 | 上传 PDF（≤500MB），`mode=graph` 只生成图谱；扫描版拒绝 |
| POST | /api/import/repo | ✅ 教师/管理员 | 教材仓库地址 |
| GET | /api/import/textbook/:courseId | ✅ | 读取教材解析信息 |
| POST | /api/import/generate/:courseId | ✅ | 按（修剪后的）图谱一键生成全课内容 |
| GET | /api/import/jobs | ✅ | 本人导入任务列表 |
| GET | /api/import/jobs/:id | ✅ | 单个任务状态与进度 |

### 教材审核

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| GET | /api/review/courses | ✅ 教师/管理员 | 可审核的教材版课程 |
| GET | /api/review/:courseId | ✅ | 课程审核总览 |
| GET | /api/review/:courseId/:nodeId | ✅ | 知识点讲义、题库（含出处）与审核记录 |
| POST | /api/review/:courseId/:nodeId | ✅ | 提交审核结论和意见 |

### 学习进度

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| GET | /api/progress/:userId/:courseId | ✅ | 读取学习进度 |
| POST | /api/progress | ✅ | 保存进度：按知识点合并（事务内加行锁），返回合并后的结果 |

请求体示例：

```json
{
  "userId": "string",
  "courseId": "string",
  "progress": { "nodeId": { "status": "MASTERED", "score": 3 } }
}
```

### AI相关

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| POST | /api/ai/chat | ✅ | AI对话 / 生成（经后台代理到所选模型） |

### 文件上传

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| POST | /api/upload/video | ✅ 教师/管理员 | 视频，≤2GB |
| POST | /api/upload/image | ✅ 教师/管理员 | 图片，≤10MB |

### 系统设置、用户与班级

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| GET | /api/settings | 无 | AI 配置；API Key 只返回 `********` |
| POST | /api/settings | ✅ 管理员 | 保存配置；传 `********` 表示保留原 Key |
| GET/POST | /api/users | ✅ 管理员 | 用户列表 / 创建用户 |
| DELETE | /api/users/:id | ✅ 管理员 | 删除用户 |
| PUT | /api/users/:id/password | ✅ | 本人修改密码（需原密码）/ 管理员重置他人密码 |
| GET/POST/PUT/DELETE | /api/classes… | ✅ 管理员 | 班级管理与学生分班 |
| GET | /api/health | 无 | 健康检查 |

---

## 安全机制

### 1. 身份认证

- **JWT Token**: 24小时有效期
- **密码加密**: PBKDF2 + Salt
- **登录状态校验**: 前端启动时调用 `/api/auth/me`，令牌无效即退回访客状态
- **匿名迁移**: 只允许把匿名身份的记录迁移到本人账户

### 2. 权限控制

- **角色基础**: RBAC模型（admin / teacher / student）
- **课程级权限**: owner / member，后台逐接口校验
- **隐藏课程**: 详情、讲义、题库只对教师和管理员返回
- **出处隔离**: 题目出处、教材结构只对教师和管理员返回

### 3. API安全

- **认证中间件**: authenticateToken
- **AI 接口需登录**: 防止匿名消耗大模型额度
- **API Key 不出后台**: 设置接口只返回掩码

### 4. 文件上传安全

- **仅教师/管理员**: 在写盘前检查，学生上传的文件不会落盘
- **大小限制**: 视频2GB、图片10MB、教材PDF 500MB
- **格式校验**: 教材 PDF 检查文件头

### 5. 数据安全

- **SQL注入防护**: Prisma 与参数化原生查询
- **进度一致性**: 事务内行锁合并，避免多端并发覆盖
- **备份**: 每次发布前备份 server.js、前端和数据库（见运维发布记录）

---

## 部署说明

### 线上部署（当前）

| 项目 | 说明 |
|---|---|
| 服务器 | 阿里云 ECS（学校购置） |
| 入口 | nginx HTTPS 端口 15500 → Node/Express 3008 |
| 服务 | `fl1202.service`（systemd），代码 `/opt/fl1202/server` |
| 前端 | `/opt/fl1202/dist`（构建产物 + 审核/导入/班级管理等独立页面） |
| 数据库 | Docker 容器 `fl1202-postgres`（PostgreSQL 16，仅本机访问） |
| 教材处理 | `/opt/fl1202/textbook`（Python venv 含 PyMuPDF） |

### 安装与部署指南

#### 1. 克隆代码

```bash
git clone https://github.com/elibwudi/futurelearning.git
cd futurelearning
```

#### 2. 安装依赖包

```bash
npm ci
cd server && npm install
```

#### 3. 配置数据库与环境变量

在 `server/` 目录下创建 `.env`（不要提交到仓库）：

```env
DATABASE_URL="postgresql://<用户>:<密码>@localhost:5432/<数据库>"
JWT_SECRET="<随机长字符串>"
PORT=3008
```

#### 4. 初始化数据库

```bash
cd server
npx prisma generate
npx prisma db push
# 教材审核、导入两张表
psql "$DATABASE_URL" -f ../sql/2026-12-textbook-review-import.sql
```

#### 5. 构建与启动

```bash
npx vite build          # 前端产物在 dist/
cd server && node server.js
```

开发时可另开终端 `npm run dev` 启动 Vite 热更新。

> 线上发布不要用源码里的 `index.html` 覆盖线上 `dist/index.html`（线上额外引用了审核入口、阅读布局、手机提示等脚本）；按运维发布记录第三节只替换打包文件名。`deploy/dist-extras/` 是这些独立页面和脚本的源文件。

### 目录结构

```
futurelearning/
├── components/          # React组件（15个）
├── services/            # authService / geminiService / pdfService / storageService
├── server/              # 后端：server.js、prisma/、维护脚本
├── textbook/            # 教材解析与内容生成脚本、测试脚本
├── deploy/dist-extras/  # 线上独立页面：review.html、import.html、classadmin.html 等
├── sql/                 # Prisma 之外的建表语句
├── docs/                # 运维发布记录
├── types.ts
├── App.tsx
└── package.json
```

---

## 系统配置

### 账号

- 管理员账号由部署时创建；**仓库中不记录任何账号密码**，请在系统中及时修改初始密码。
- 教师账号由管理员在“用户管理”中创建；学生可自行注册。

### AI模型配置

在电脑端“系统设置”中配置：选择AI提供商 → 输入API Key → 选择模型 → 保存。当前线上使用 DeepSeek，需保持账户余额充足，否则教材导入会提示“余额不足”。

### 文件存储

- 视频文件: `server/public/uploads/videos/`
- 图片文件: `server/public/uploads/images/`
- 教材插图、页面预览与交互动画: `/uploads/textbook/<课程>/`
- 数据库: PostgreSQL（Docker 容器），备份用 `pg_dump`

---

## 附录

### A. 常见问题

**Q: 扫描版 PDF 能导入吗？**
A: 不能。扫描版是图片，无法提取文字，提交时会被拒绝。请使用文字版 PDF 或教材仓库地址。

**Q: 学生能看到题目出处吗？**
A: 不能。出处只在教材审核页和教师端显示，后台不会把出处字段返回给学生。

**Q: 手机上为什么不能修改密码、创建课程？**
A: 手机端只做学生学习，管理功能统一在电脑端完成，后台只维护一套。

**Q: 如何备份数据？**
A: `docker exec fl1202-postgres pg_dump -U <用户> -d <数据库> -Fc > backup.dump`，并备份 `server/public/uploads` 目录。

**Q: 如何添加新的AI模型？**
A: 在 `server/server.js` 的 `proxyAIRequest` 函数中添加新 provider 的处理逻辑。

### B. 更新日志

**v2.0 (2026-12-08 至 12-11)**

- ✅ 安全修补：API Key 不再返回明文；AI 接口、记录迁移需登录
- ✅ 教材全书解析建课：解析图谱 → 教师修剪 → 一键生成全课内容；停用原“AI 自动生成”
- ✅ 讲义保留教材插图和交互动画；题目标注出处（仅教师可见）
- ✅ 教材审核页与审核留痕；教材导入页（PDF / 教材仓库，扫描版拒绝）
- ✅ 依据开源教材生成 20 余门教材版课程
- ✅ 权限修正：隐藏课程访问控制、owner / member 区分、上传限教师
- ✅ 学习进度按知识点合并，电脑与手机一致
- ✅ 手机适配：手机端专注学生学习，管理功能在电脑端
- ✅ 登录状态校验，修正“显示已登录、实际未登录”
- ✅ 修正讲义打开时自动滚到末尾
- ⛔ 停用 11 月的独立手机 App 预览站（3018/3019）

**v1.1 (2026-05)**

- ✅ 数据库升级为 PostgreSQL 16 + Prisma

**v1.0 (2025-12-24)**

- ✅ JWT认证、课程权限管理、多AI模型支持、知识图谱可视化

### C. 联系方式

- 问题反馈: GitHub Issues
- 文档更新: 2026-12-11

---

**© 2025-2026 认知图谱学习平台 | 版本 2.0**
