<div align="center">

<img src="docs/images/sqlkit-brand.webp" alt="SqlKit"/>

</div>

Agentic なクロスプラットフォーム SQL データベース GUI クライアント — [70 以上のデータベース](#multi-database-support)に対応する、あなたのデータベースエージェント。

**[ダウンロード](https://www.geekfun.club/download)** · [ドキュメント](docs/DISTRIBUTION.md) · [ウェブサイト](https://www.geekfun.club) · [リリース](https://github.com/geek-fun/sqlkit/releases)

[English](README.md) · [简体中文](README_zh.md) · [Português (BR)](README_pt-BR.md) · 日本語 · [한국어](README_ko.md) · [Español](README_es.md)

[![Release](https://img.shields.io/github/v/release/geek-fun/sqlkit?color=orange&label=release&logo=github)](https://github.com/geek-fun/sqlkit/releases) [![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg?logo=apache)](LICENSE) [![CI](https://github.com/geek-fun/sqlkit/actions/workflows/node.yml/badge.svg)](https://github.com/geek-fun/sqlkit/actions/workflows/node.yml)

## インストール

**macOS**（Apple Silicon / Intel 向け `.dmg`）、**Windows**（`.exe` / `.msi`）、**Linux**（`.deb`、`.rpm`、`.AppImage`）の最新インストーラーをダウンロードしてください：

- **[ダウンロードページ（geekfun.club）](https://www.geekfun.club/ja/download#sqlkit)** — macOS・Windows・Linux 向けインストーラー
- **[GitHub Releases](https://github.com/geek-fun/sqlkit/releases/latest)** — すべてのインストーラーとリリースノート

> SqlKit のウィンドウを閉じても、バックグラウンドタスクと MCP サーバーは稼働を継続します。メニューバーまたはシステムトレイから **ウィンドウを表示** で復帰、**終了** でアプリを停止できます。

### AI エージェント連携（MCP）

[`@geek-fun/data-studio-mcp`](https://github.com/geek-fun/data-studio-agent) を使って、Claude Code、OpenAI Codex、Cursor、Windsurf、OpenCode および任意の MCP クライアントを SqlKit の 70 種類以上のデータベースに接続できます。

```bash
# Claude Code
claude mcp add --transport stdio data-studio -- npx -y @geek-fun/data-studio-mcp

# OpenAI Codex
codex mcp add data-studio -- npx -y @geek-fun/data-studio-mcp

# 直接実行
npx -y @geek-fun/data-studio-mcp
```

<details>
<summary><strong>JSON 設定（Cursor、Windsurf、.mcp.json、またはポート指定）</strong></summary>

`.mcp.json`、`.cursor/mcp.json`、または `~/.cursor/mcp.json` に追加します（ポート自動検出を使う場合は `env` を省略可、デフォルト `9121`）：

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

- **ローカル＆安全** — `127.0.0.1` のローカル HTTP ブリッジで動作。認証情報・SSH 鍵・TLS 証明書は SqlKit 内に留まり、エージェントには不透明な接続 ID のみ公開
- **細かな権限管理** — **設定 → MCPブリッジ → デフォルトの AI 権限**（**アクセスなし**、**読み取り**、**データの読み取りと変更**、**フルアクセス**、**カスタム**）、接続ごとの上書き設定、AST クエリ分類に対応
- **SQL ツール** — 接続一覧の取得、スキーマ・テーブル・ビュー・インデックス・DDL の閲覧、読み取り専用クエリ実行、実行計画の解析、セッションやスロークエリの確認、許可された書き込み・DDL を実行

> **ヒント：** **設定 → MCPブリッジ** の **自動起動**（デフォルト有効）をオンにした状態で SqlKit を起動しておいてください（ウィンドウを閉じてもメニューバーやシステムトレイで稼働を継続します）。[DocKit](https://github.com/geek-fun/dockit) と併用すると、同じ MCP サーバーから SQL と NoSQL の両方にアクセスできます。
>
> **ドキュメント：** [MCP ブリッジガイド](https://www.geekfun.club/ja/docs/sqlkit/mcp-bridge) · [クイックスタート](https://www.geekfun.club/docs/data-studio-agent/quick-start) · [MCP サーバー README](https://github.com/geek-fun/data-studio-agent/blob/master/packages/data-studio-mcp/README.md)

## 機能

### Agentic データスタジオ

必要なことを自然言語で記述するだけです — エージェントがスキーマを読み取り、クエリを書き、遅い SQL を最適化し、実行プランをわかりやすく可視化し、エラーをその場で修正します。OpenAI、Anthropic、DeepSeek、Ollama に対応。API キーはご自身のものをご利用ください。

- **AI クエリ生成** — スキーマを把握したコンテキストで自然言語から SQL を生成
- **SQL 最適化** — 遅いクエリを書き換え、実行プランを可視化
- **エラー修正** — エージェントが SQL エラーを自動で診断・修正
- **安全性** — 破壊的な操作には確認が必要。認証情報が LLM に渡されることはありません

### 軽量でネイティブなパフォーマンス

Rust + Tauri v2 で構築 — Electron も JRE もバンドルされた Chromium もありません。小さなネイティブバイナリとして提供され、macOS、Windows、Linux でネイティブのパフォーマンスを発揮します。他のアプリなら Java ランタイムや JetBrains ライセンスを必要とする処理も、SqlKit なら 1 回のダウンロードで実現します。

<a name="multi-database-support"></a>

### すべてのデータベースを 1 つのアプリで

SqlKit は **70 以上のデータベース** に対応しています。

| 戦略 | データベース |
|----------|-----------|
| **ネイティブ** (Rust) | PostgreSQL, MySQL, SQL Server, SQLite, SQLCipher, ClickHouse |
| **PG プロトコル互換** | CockroachDB, Redshift, YugabyteDB, TimescaleDB, QuestDB, Vastbase, YashanDB, KingbaseES, GaussDB, HighGo, UXDB, OpenGauss, GBase8c, Greenplum, EnterpriseDB, CrateDB, Materialize, AlloyDB, Cloud SQL for PostgreSQL, Fujitsu Enterprise Postgres |
| **MySQL プロトコル互換** | MariaDB, TiDB, OceanBase, TDSQL, PolarDB, Doris, SelectDB, StarRocks, Databend, GoldenDB, ManticoreSearch, SingleStore, Cloud SQL for MySQL |
| **JDBC ブリッジ** | Oracle, DuckDB, Firebird, DB2, H2, Snowflake, TDengine, Apache Derby, Hive, Databricks, SAP HANA, Teradata, Vertica, Exasol, BigQuery, Informix, Apache Kylin, Cassandra, InterSystems IRIS, Access, Dameng, XuguDB, GBase8a |
| **HTTP ブリッジ** | Trino, Presto, RQLite, Turso |

### プロダクトグレードのエディター

Monaco（VS Code エンジン）を搭載し、完全な SQL シンタックスハイライト、自動補完、マルチタブをサポートします。スキーマを視覚的に閲覧し、DDL を確認し、データベースを横断してオブジェクトを検索できます。

- **Monaco Editor** — シンタックスハイライトと自動補完を備えた VS Code グレードの SQL 編集
- **マルチタブ** — タブ管理で複数のクエリを同時に処理
- **スキーマブラウザー** — データベース、スキーマ、テーブル、カラム、インデックスのツリービュー
- **クエリ履歴** — 自動保存、検索可能、再実行可能
- **結果グリッド** — ページネーション、ソート、インライン編集、CSV/JSON/Markdown エクスポートに対応
- **DDL ビューアー** — 任意のオブジェクトの CREATE 文を表示
- **オブジェクト検索** — スキーマを横断してテーブル、ビュー、プロシージャをすばやく検索

### 大量データ転送

対応する任意のエンジン間でデータを移動できます — PostgreSQL から ClickHouse へ、Oracle から SQL Server へ、MySQL から BigQuery へ。中間ファイルは不要です。

- **クロスエンジン転送** — 異なる種類のデータベース間でデータを移行、型のマッピングは自動
- **インポート / エクスポート** — CSV、JSON、JSONL 形式に対応
- **バルク操作** — バッチ処理で数百万件のレコードを処理

### セキュリティと接続

- **SSH トンネル** — 鍵またはパスワード認証による SSH 接続
- **暗号化ストレージ** — 認証情報は OS のキーチェーンで保護（macOS Keychain、Windows Credential Manager、Linux Secret Service）
- **SSL/TLS** — 対応データベースへの暗号化接続
- **自動再接続** — 堅牢な接続管理

### クロスプラットフォーム

- **macOS**（Apple Silicon と Intel）— ネイティブの `.dmg` インストーラー
- **Windows** — `.exe` インストーラー
- **Linux** — `.AppImage` と `.deb` パッケージ

## 開発

### 前提条件

- [Node.js](https://nodejs.org/) >= 18
- [Rust ツールチェーン](https://www.rust-lang.org/tools/install)

**Linux (Ubuntu/Debian):**

```bash
sudo apt-get install -y libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev
```

**macOS:**

```bash
xcode-select --install
```

**Windows:** [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) をインストールしてください

### クイックスタート

```bash
npm install
npm run tauri dev
```

### スクリプト

| コマンド | 説明 |
|---------|-------------|
| `npm run dev` | Vite 開発サーバーを起動 |
| `npm run build` | フロントエンドの本番用ビルド |
| `npm run lint:check` | ESLint を実行 |
| `npm run lint:fix` | Lint の問題を自動修正 |
| `npm test` | フロントエンドのテストを実行 |
| `npm run tauri dev` | Tauri 開発モードを起動 |
| `npm run tauri build` | Tauri アプリケーションをビルド |

### ビルド手順

プラットフォームごとのビルド要件とトラブルシューティングの詳細は [BUILD.md](BUILD.md) を参照してください。

## 技術スタック

| レイヤー | 技術 |
|-------|------------|
| フレームワーク | [Tauri v2](https://tauri.app/) (Rust) |
| フロントエンド | [Vue 3](https://vuejs.org/) + [TypeScript](https://www.typescriptlang.org/) |
| UI | [shadcn-vue](https://www.shadcn-vue.com/) + [UnoCSS](https://unocss.dev/) |
| エディター | [Monaco Editor](https://microsoft.github.io/monaco-editor/) |
| データベース | [sqlx](https://github.com/launchbadge/sqlx) + エンジン固有のドライバー |

## よくある質問

<details>
<summary><strong>SqlKit は無料ですか？</strong></summary>

はい — **Community エディション**は Apache 2.0 ライセンスの下で無料かつオープンソースです。接続、SQL 編集、スキーマ閲覧、データ編集、クエリ履歴、結果のエクスポートはすべて無料で、人為的な制限はありません。

高度な機能 — AI エージェント（お使いの LLM を利用）、MCP サーバー、ER 図、一括インポート/エクスポート、クロスエンジンデータ転送 — は、有料の **GEEKFUN Data Studio Ultimate** サブスクリプション（月額 $9.9 または年額 $99、7 日間の無料トライアル付き）の一部です。サブスクリプション期間中にリリースされたバージョンは、後で解約しても永久にあなたのものです。

[料金を見る →](https://www.geekfun.club/pricing)
</details>

<details>
<summary><strong>SqlKit はデータを外部に送信しますか？</strong></summary>
いいえ。SqlKit はテレメトリーを収集しません。自動更新機能は GitHub Releases で新しいバージョンを確認します — 設定から無効化できます。認証情報とクエリはあなたのマシンから出ることはありません。
</details>

<details>
<summary><strong>インターネット接続なしで SqlKit を使えますか？</strong></summary>
はい。デスクトップアプリは完全にオフラインで動作します。AI 機能にはモデルエンドポイントへのネットワークアクセス（または Ollama によるローカルモデル）が必要です。
</details>

<details>
<summary><strong>SqlKit は DBeaver / TablePlus / DataGrip と何が違いますか？</strong></summary>
SqlKit はネイティブの Tauri アプリ（Rust）です — Java JRE も Electron のオーバーヘッドもありません。AI をプラグインではなくネイティブに搭載し、70 以上のデータベースに対応し、1 つのバイナリで macOS、Windows、Linux 上で動作します。プライバシー第一、認証情報はローカルで暗号化して保存されます。
</details>

<details>
<summary><strong>対応しているデータベースは何ですか？</strong></summary>
PostgreSQL、MySQL、Oracle、SQL Server、SQLite、DuckDB、ClickHouse、Firebird、MariaDB、CockroachDB、TiDB、OceanBase、Snowflake、DB2、H2、Trino、Greenplum、CrateDB、SingleStore、その他 60 以上。完全なリストは<a href="#multi-database-support">マルチデータベース対応</a>のセクションを参照してください。
</details>

<details>
<summary><strong>バグの報告や機能のリクエストはどのように行えばよいですか？</strong></summary>
<a href="https://github.com/geek-fun/sqlkit/issues">GitHub Issues</a> で issue をオープンしてください。
</details>

## コミュニティ

<p align="center">
  <img src="docs/images/wechat_official.png" width="300" alt="WeChat 公式アカウント">
</p>

<p align="center">
  <a href="https://x.com/geekfun_club"><img src="https://img.shields.io/badge/X-Follow-000000?logo=x&logoColor=white" alt="X / Twitter" /></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://www.youtube.com/@geekfun-club"><img src="https://img.shields.io/badge/YouTube-Subscribe-FF0000?logo=youtube&logoColor=white" alt="YouTube" /></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://github.com/geek-fun"><img src="https://img.shields.io/badge/GitHub-Follow-181717?logo=github&logoColor=white" alt="GitHub" /></a>
</p>

## スポンサー

<p align="center">
  <img src="docs/images/wechat_ponsor.jpg" width="140" alt="WeChat スポンサー QR コード">
  &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://github.com/sponsors/geek-fun"><img src="https://img.shields.io/badge/GitHub_Sponsors-%E2%9D%A4_Support-EA4AAA?logo=githubsponsors&logoColor=white" alt="GitHub Sponsors" /></a>
</p>

## ライセンス

[Apache 2.0](LICENSE) © GEEKFUN
