<div align="center">

<img src="docs/images/sqlkit-brand-zh.webp" alt="SqlKit"/>

</div>

Agentic 跨平台 SQL 数据库 GUI 客户端 —— 你的数据库代理，支持 [70+ 种数据库](#multi-database-support)。

**[下载](https://www.geekfun.club/download)** · [文档](docs/DISTRIBUTION.md) · [网站](https://www.geekfun.club) · [发布页](https://github.com/geek-fun/sqlkit/releases)

[English](README.md) · 简体中文

[![Release](https://img.shields.io/github/v/release/geek-fun/sqlkit?color=orange&label=release&logo=github)](https://github.com/geek-fun/sqlkit/releases) [![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg?logo=apache)](LICENSE) [![CI](https://github.com/geek-fun/sqlkit/actions/workflows/node.yml/badge.svg)](https://github.com/geek-fun/sqlkit/actions/workflows/node.yml)

## 安装

下载适用于 **macOS**（Apple Silicon 与 Intel `.dmg`）、**Windows**（`.exe` / `.msi`）或 **Linux**（`.deb`、`.rpm`、`.AppImage`）的最新安装包：

- **[官方下载页（geekfun.club）](https://www.geekfun.club/zh/download#sqlkit)** — 获取 macOS、Windows 和 Linux 安装包
- **[GitHub Releases](https://github.com/geek-fun/sqlkit/releases/latest)** — 所有平台安装包与更新日志

> 关闭 SqlKit 窗口后，后台任务和 MCP 服务仍会在后台运行。可通过菜单栏或系统托盘图标中的 **显示窗口** 恢复界面，或选择 **退出** 停止应用。

### AI 编程助手集成（MCP）

通过 [`@geek-fun/data-studio-mcp`](https://github.com/geek-fun/data-studio-agent) 将 Claude Code、OpenAI Codex、Cursor、Windsurf、OpenCode 或任意 MCP 客户端连接到 SqlKit 中已配置的 70+ 种数据库。

```bash
# Claude Code
claude mcp add --transport stdio data-studio -- npx -y @geek-fun/data-studio-mcp

# OpenAI Codex
codex mcp add data-studio -- npx -y @geek-fun/data-studio-mcp

# 直接运行
npx -y @geek-fun/data-studio-mcp
```

<details>
<summary><strong>JSON 配置（Cursor、Windsurf、.mcp.json 或自定义端口）</strong></summary>

添加到 `.mcp.json`、`.cursor/mcp.json` 或 `~/.cursor/mcp.json`（省略 `env` 将自动发现端口，默认 `9121`）：

```json
{
  "mcpServers": {
    "data-studio": {
      "command": "npx",
      "args": ["-y", "@geek-fun/data-studio-mcp"],
      "env": {
        "SQLKIT_MCP_PORT": "9121"
      }
    }
  }
}
```

</details>

- **本地私密** — 仅监听 `127.0.0.1` 的本地 HTTP 桥接；凭据、SSH 密钥与 TLS 证书始终留在 SqlKit，Agent 仅看到不透明的连接 ID
- **细粒度权限** — 在 **设置 → MCP 桥接 → 默认 AI 权限** 中配置（**禁止访问**、**读取**、**读取和修改数据**、**完全访问**、**自定义**），支持按连接覆盖及 AST 语句安全校验
- **SQL 工具** — 列出连接、浏览 Schema/表/视图/索引与 DDL、执行只读查询、分析执行计划、查看会话与慢查询，以及执行权限范围内的写入或 DDL

> **提示：** 保持 SqlKit 运行并在 **设置 → MCP 桥接** 中开启 **自动启动**（默认开启；关闭窗口后仍在菜单栏或系统托盘运行）。与 [DocKit](https://github.com/geek-fun/dockit) 同时运行时，同一个 MCP 服务器即可同时暴露 SQL 和 NoSQL 数据库。
>
> **文档：** [MCP 桥接指南](https://www.geekfun.club/zh/docs/sqlkit/mcp-bridge) · [快速开始](https://www.geekfun.club/zh/docs/data-studio-agent/quick-start) · [MCP 服务器 README](https://github.com/geek-fun/data-studio-agent/blob/master/packages/data-studio-mcp/README_zh.md)

## 功能特性

### Agentic 数据工作室

用自然语言描述需求 —— Agent 读取你的数据库 Schema，编写查询，优化慢 SQL，可视化执行计划，并自动修复错误。支持 OpenAI、Anthropic、DeepSeek 和 Ollama。自带密钥。

- **AI 查询生成** — 自然语言转 SQL，感知 Schema 上下文
- **SQL 优化** — 重写慢查询，可视化执行计划
- **错误修复** — Agent 自动诊断并修复 SQL 错误
- **安全机制** — 破坏性操作需确认；凭据不暴露给 LLM

### 轻量级原生性能

基于 Rust + Tauri v2 构建 —— 无 Electron 臃肿，无需 JRE，无捆绑 Chromium。原生性能，体积小巧，一个安装包即可在 macOS、Windows、Linux 上运行。别人需要 Java 运行时或 JetBrains 授权才能做的事，SqlKit 一个下载就搞定。

<a name="multi-database-support"></a>

### 所有数据库，一个应用

SqlKit 支持 **70+ 种数据库**。

| 策略 | 数据库 |
|------|--------|
| **原生** (Rust) | PostgreSQL、MySQL、SQL Server、SQLite、SQLCipher、ClickHouse |
| **PG 协议兼容** | CockroachDB、Redshift、YugabyteDB、TimescaleDB、QuestDB、Vastbase、YashanDB、KingbaseES、GaussDB、HighGo、UXDB、OpenGauss、GBase8c、Greenplum、EnterpriseDB、CrateDB、Materialize、AlloyDB、Cloud SQL for PostgreSQL、Fujitsu Enterprise Postgres |
| **MySQL 协议兼容** | MariaDB、TiDB、OceanBase、TDSQL、PolarDB、Doris、SelectDB、StarRocks、Databend、GoldenDB、ManticoreSearch、SingleStore、Cloud SQL for MySQL |
| **JDBC 桥接** | Oracle、DuckDB、Firebird、DB2、H2、Snowflake、TDengine、Apache Derby、Hive、Databricks、SAP HANA、Teradata、Vertica、Exasol、BigQuery、Informix、Apache Kylin、Cassandra、InterSystems IRIS、Access、Dameng、XuguDB、GBase8a |
| **HTTP 桥接** | Trino、Presto、RQLite、Turso |

### 专业级编辑器

基于 Monaco（VS Code 引擎）的全功能 SQL 编辑器，支持语法高亮、自动补全和多标签页。可视化浏览数据库结构、查看 DDL、跨库搜索对象。

- **Monaco 编辑器** — VS Code 级别的 SQL 编辑体验
- **多标签页** — 同时处理多个查询
- **Schema 浏览器** — 数据库、Schema、表、列、索引的树形结构浏览
- **查询历史** — 自动保存、可搜索、可回放
- **结果表格** — 分页、排序、行内编辑，支持 CSV/JSON/Markdown 导出
- **DDL 查看器** — 查看任意对象的 CREATE 语句
- **对象搜索** — 跨 Schema 快速查找表、视图和存储过程

### 大规模数据传输

在任何支持的引擎之间移动数据 —— PostgreSQL 到 ClickHouse、Oracle 到 SQL Server、MySQL 到 BigQuery。无需中间文件。

- **跨引擎传输** — 不同类型数据库之间迁移数据，自动映射数据类型
- **导入 / 导出** — CSV、JSON、JSONL 格式
- **批量操作** — 处理数百万条记录

### 安全与连接

- **SSH 隧道** — 支持密钥和密码认证的安全连接
- **加密存储** — 凭据经系统密钥链加密（macOS Keychain、Windows Credential Manager、Linux Secret Service）
- **SSL/TLS** — 支持数据库加密连接
- **自动重连** — 弹性连接管理

### 跨平台

- **macOS**（Apple Silicon 和 Intel）— 原生 `.dmg` 安装包
- **Windows** — `.exe` 安装包
- **Linux** — `.AppImage` 和 `.deb` 安装包

## 开发

### 环境要求

- [Node.js](https://nodejs.org/) >= 18
- [Rust 工具链](https://www.rust-lang.org/tools/install)

**Linux (Ubuntu/Debian):**

```bash
sudo apt-get install -y libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev
```

**macOS:**

```bash
xcode-select --install
```

**Windows:** 安装 [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)

### 快速开始

```bash
npm install
npm run tauri dev
```

### 脚本

| 命令 | 说明 |
|------|------|
| `npm run dev` | 启动 Vite 开发服务器 |
| `npm run build` | 构建前端生产版本 |
| `npm run lint:check` | 运行 ESLint 检查 |
| `npm run lint:fix` | 自动修复 lint 问题 |
| `npm test` | 运行前端测试 |
| `npm run tauri dev` | 启动 Tauri 开发模式 |
| `npm run tauri build` | 构建 Tauri 应用 |

### 构建说明

详细构建要求请参考 [BUILD.md](BUILD.md)。

## 技术栈

| 层 | 技术 |
|----|------|
| 框架 | [Tauri v2](https://tauri.app/) (Rust) |
| 前端 | [Vue 3](https://vuejs.org/) + [TypeScript](https://www.typescriptlang.org/) |
| UI | [shadcn-vue](https://www.shadcn-vue.com/) + [UnoCSS](https://unocss.dev/) |
| 编辑器 | [Monaco Editor](https://microsoft.github.io/monaco-editor/) |
| 数据库 | [sqlx](https://github.com/launchbadge/sqlx) + 各引擎驱动 |

## 常见问题

<details>
<summary><strong>SqlKit 是免费的吗？</strong></summary>

是的 —— **社区版**永久免费、基于 Apache 2.0 开源协议。连接、SQL 编辑、Schema 浏览、数据编辑、查询历史与结果集导出等核心功能全部免费，没有人为限制。

进阶能力 —— AI 智能体（自带 LLM）、MCP 服务器、ER 图、批量导入导出与跨引擎数据传输 —— 属于付费的 **GEEKFUN Data Studio 旗舰版**订阅（$9.9/月 或 $99/年，7 天免费试用）。订阅期间发布的所有版本永久可用，取消订阅后依然归你。

[了解定价详情 →](https://www.geekfun.club/zh/pricing)
</details>

<details>
<summary><strong>SqlKit 会上传用户数据吗？</strong></summary>
不会。SqlKit 不收集任何遥测数据。自动更新功能会检查 GitHub 上的新版本 —— 你可以在设置中关闭。你的凭据和查询记录始终留在本地。
</details>

<details>
<summary><strong>SqlKit 可以在离线环境下使用吗？</strong></summary>
可以。桌面应用完全离线可用。AI 功能需要网络访问模型端点（或通过 Ollama 使用本地模型）。
</details>

<details>
<summary><strong>SqlKit 和 DBeaver、TablePlus、DataGrip 有什么不同？</strong></summary>
SqlKit 是基于 Tauri（Rust）的原生应用 —— 无需 Java 运行时，没有 Electron 的开销。AI 功能内建而非插件形式，支持 70+ 数据库，一套二进制文件即可在 macOS、Windows 和 Linux 上运行。隐私优先，凭据经本地加密存储。
</details>

<details>
<summary><strong>SqlKit 支持哪些数据库？</strong></summary>
完整列表请参见<a href="#multi-database-support">多数据库支持</a>章节。
</details>

<details>
<summary><strong>如何报告 Bug 或请求新功能？</strong></summary>
请在 <a href="https://github.com/geek-fun/sqlkit/issues">GitHub Issues</a> 提交。
</details>

## 社区

<p align="center">
  <img src="docs/images/wechat_official.png" width="300" alt="微信公众号">
</p>

<p align="center">
  <a href="https://x.com/geekfun_club"><img src="https://img.shields.io/badge/X-关注-000000?logo=x&logoColor=white" alt="X-关注" /></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://www.youtube.com/@geekfun-club"><img src="https://img.shields.io/badge/YouTube-订阅-FF0000?logo=youtube&logoColor=white" alt="YouTube-订阅" /></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://github.com/geek-fun"><img src="https://img.shields.io/badge/GitHub-关注-181717?logo=github&logoColor=white" alt="GitHub-关注" /></a>
</p>

## 赞助

<p align="center">
  <img src="docs/images/wechat_ponsor.jpg" width="140" alt="微信赞赏码">
  &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://github.com/sponsors/geek-fun"><img src="https://img.shields.io/badge/GitHub_Sponsors-%E2%9D%A4_支持-EA4AAA?logo=githubsponsors&logoColor=white" alt="GitHub_Sponsors-%E2%9D%A4_支持" /></a>
</p>

## 许可证

[Apache 2.0](LICENSE) © GEEKFUN
