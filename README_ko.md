<div align="center">

<img src="docs/images/sqlkit-brand.webp" width="760" alt="SqlKit"/>

**GEEKFUN의 SqlKit은 오픈 소스 데스크톱 SQL 클라이언트입니다.** macOS, Windows, Linux에서 [68개 연결 프로필](#multi-database-support)을 제공합니다.

**[다운로드](https://www.geekfun.club/ko/download#sqlkit)** · [문서](https://www.geekfun.club/ko/docs/sqlkit/) · [웹사이트](https://www.geekfun.club/ko/products/sqlkit/) · [릴리스](https://github.com/geek-fun/sqlkit/releases)

[![Release](https://img.shields.io/github/v/release/geek-fun/sqlkit?color=orange&label=release&logo=github)](https://github.com/geek-fun/sqlkit/releases) [![Downloads](https://img.shields.io/github/downloads/geek-fun/sqlkit/total?color=orange&logo=docusign)](https://github.com/geek-fun/sqlkit/releases) [![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg?logo=apache)](LICENSE) [![Stars](https://img.shields.io/github/stars/geek-fun/sqlkit?logo=github)](https://github.com/geek-fun/sqlkit/stargazers) [![CI](https://github.com/geek-fun/sqlkit/actions/workflows/node.yml/badge.svg)](https://github.com/geek-fun/sqlkit/actions/workflows/node.yml) [![MCP Toplist](https://mcptoplist.com/badge/io.github.geek-fun%2Fdata-studio.svg)](https://mcptoplist.com/server/io.github.geek-fun%2Fdata-studio)

[English](README.md) · [简体中文](README_zh.md) · [Português (BR)](README_pt-BR.md) · [日本語](README_ja.md) · 한국어 · [Español](README_es.md)

</div>

## 설치

**macOS**(Apple Silicon 및 Intel `.dmg`), **Windows**(`.exe` / `.msi`), **Linux**(`.deb`, `.rpm`, `.AppImage`)용 최신 설치 프로그램을 다운로드하세요:

- **[다운로드 페이지 (geekfun.club)](https://www.geekfun.club/ko/download#sqlkit)** — macOS, Windows, Linux 설치 파일 바로 받기
- **[GitHub Releases](https://github.com/geek-fun/sqlkit/releases/latest)** — 전체 설치 파일 및 릴리스 노트

> SqlKit 창을 닫아도 백그라운드 작업과 MCP 서버는 계속 실행됩니다. 메뉴 막대 또는 시스템 트레이 아이콘에서 **창 표시**로 돌아가거나 **종료**로 앱을 중지할 수 있습니다.

### AI 에이전트 연동 (MCP)

[`@geek-fun/data-studio-mcp`](https://github.com/geek-fun/data-studio-agent)를 사용하면 Codex, Claude Code, Cursor, Windsurf, OpenCode에서 허용한 연결에 접근할 수 있습니다. 패키지는 오픈 소스입니다. MCP 브리지에는 [Ultimate 또는 7일 체험판](https://www.geekfun.club/ko/pricing)이 필요합니다.

```bash
# Claude Code
claude mcp add --transport stdio data-studio -- npx -y @geek-fun/data-studio-mcp

# OpenAI Codex
codex mcp add data-studio -- npx -y @geek-fun/data-studio-mcp

# 직접 실행
npx -y @geek-fun/data-studio-mcp
```

<details>
<summary><strong>JSON 설정 (Cursor, Windsurf, .mcp.json 또는 사용자 지정 포트)</strong></summary>

`.mcp.json`, `.cursor/mcp.json` 또는 `~/.cursor/mcp.json`에 추가하세요(포트 자동 감지를 사용하려면 `env` 생략 가능, 기본값 `9121`):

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

- **로컬 및 프라이빗** — `127.0.0.1` 로컬 HTTP 브리지로 동작하며, 자격 증명·SSH 키·TLS 인증서는 SqlKit 내부에만 보관되고 에이전트에는 불투명한 연결 ID만 노출됩니다
- **세분화된 권한** — **설정 → MCP 브리지 → 기본 AI 권한**(**접근 없음**, **읽기**, **데이터 읽기 및 수정**, **전체 접근**, **사용자 지정**), 연결별 개별 설정 및 AST 쿼리 분류를 지원합니다
- **SQL 도구** — 연결 목록 조회, 스키마·테이블·뷰·인덱스·DDL 탐색, 읽기 전용 쿼리 실행, 실행 계획 분석, 세션 및 슬로우 쿼리 조회, 허용된 쓰기·DDL 작업을 수행합니다

> **참고:** **설정 → MCP 브리지**의 **자동 시작**(기본값 켜짐)을 켠 상태로 SqlKit을 실행해 두세요(창을 닫아도 메뉴 막대 또는 시스템 트레이에서 계속 실행됩니다). [DocKit](https://github.com/geek-fun/dockit)과 함께 실행하면 동일한 MCP 서버로 SQL과 NoSQL 데이터베이스를 모두 사용할 수 있습니다.
>
> **문서:** [MCP 브리지 가이드](https://www.geekfun.club/ko/docs/sqlkit/mcp-bridge) · [빠른 시작](https://www.geekfun.club/docs/data-studio-agent/quick-start) · [MCP 서버 README](https://github.com/geek-fun/data-studio-agent/blob/master/packages/data-studio-mcp/README.md)

## 주요 기능

### Agentic 데이터 스튜디오

필요한 것을 자연어로 설명하기만 하면 됩니다 — 에이전트가 스키마를 읽고, 쿼리를 작성하고, 느린 SQL을 최적화하고, 실행 계획을 시각적으로 설명하며, 오류를 그 자리에서 수정합니다. OpenAI, Anthropic, DeepSeek, Ollama를 지원합니다. API 키는 직접 준비해서 사용하세요.

- **AI 쿼리 생성** — 스키마를 인식하는 컨텍스트로 자연어를 SQL로 변환
- **SQL 최적화** — 느린 쿼리를 재작성하고 실행 계획을 시각화
- **오류 수정** — 에이전트가 SQL 오류를 자동으로 진단하고 수정
- **안전성** — 파괴적인 작업은 확인 필요; 자격 증명은 LLM에 노출되지 않음

### 가볍고 네이티브한 성능

SqlKit은 Rust와 Tauri v2를 사용합니다. PostgreSQL, MySQL, SQL Server, SQLite 기본 드라이버에는 Java가 필요 없습니다. JDBC 연결에는 Java 런타임과 드라이버를 필요할 때 설치합니다.

<a name="multi-database-support"></a>

### 모든 데이터베이스를 하나의 앱으로

SqlKit은 **68개 연결 프로필**을 제공합니다. [드라이버 목록(영문)](https://www.geekfun.club/docs/sqlkit/supported-databases)을 확인하세요.

<p>
  <img src="https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white" alt="PostgreSQL-4169E1" />
  <img src="https://img.shields.io/badge/MySQL-4479A1?logo=mysql&logoColor=white" alt="MySQL-4479A1" />
  <img src="https://img.shields.io/badge/Oracle-F80000?logo=oracle&logoColor=white" alt="Oracle-F80000" />
  <img src="https://img.shields.io/badge/SQL%20Server-CC2927?logo=microsoftsqlserver&logoColor=white" alt="SQL Server-CC2927" />
  <img src="https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white" alt="SQLite-003B57" />
  <img src="https://img.shields.io/badge/DuckDB-FFF000?logo=duckdb&logoColor=black" alt="DuckDB-FFF000" />
  <img src="https://img.shields.io/badge/ClickHouse-FFCC01?logo=clickhouse&logoColor=black" alt="ClickHouse-FFCC01" />
  <img src="https://img.shields.io/badge/Firebird-E5402B?logo=firebird&logoColor=white" alt="Firebird-E5402B" />
  <img src="https://img.shields.io/badge/MariaDB-003545?logo=mariadb&logoColor=white" alt="MariaDB-003545" />
  <img src="https://img.shields.io/badge/CockroachDB-6933FF?logo=cockroachlabs&logoColor=white" alt="CockroachDB-6933FF" />
  <img src="https://img.shields.io/badge/Snowflake-29B5E8?logo=snowflake&logoColor=white" alt="Snowflake-29B5E8" />
  <img src="https://img.shields.io/badge/DB2-052FAD?logo=ibm&logoColor=white" alt="DB2-052FAD" />
  <img src="https://img.shields.io/badge/H2-004080?logoColor=white" alt="H2-004080" />
  <img src="https://img.shields.io/badge/Trino-DD00A1?logo=trino&logoColor=white" alt="Trino-DD00A1" />
  <img src="https://img.shields.io/badge/Redshift-8C4FFF?logo=amazonredshift&logoColor=white" alt="Redshift-8C4FFF" />
  <img src="https://img.shields.io/badge/Teradata-F37440?logo=teradata&logoColor=white" alt="Teradata-F37440" />
  <img src="https://img.shields.io/badge/TiDB-DC150B?logo=tidb&logoColor=white" alt="TiDB-DC150B" />
  <img src="https://img.shields.io/badge/OceanBase-006AFF?logoColor=white" alt="OceanBase-006AFF" />
  <img src="https://img.shields.io/badge/OpenGauss-0052CC?logoColor=white" alt="OpenGauss-0052CC" />
  <img src="https://img.shields.io/badge/Doris-0052CC?logoColor=white" alt="Doris-0052CC" />
  <img src="https://img.shields.io/badge/StarRocks-5C2D91?logoColor=white" alt="StarRocks-5C2D91" />
  <img src="https://img.shields.io/badge/TimescaleDB-F2F2F2?logo=timescale&logoColor=black" alt="TimescaleDB-F2F2F2" />
  <img src="https://img.shields.io/badge/Hive-FDEE21?logo=apachehive&logoColor=black" alt="Hive-FDEE21" />
  <img src="https://img.shields.io/badge/Databricks-FF3621?logo=databricks&logoColor=white" alt="Databricks-FF3621" />
  <img src="https://img.shields.io/badge/BigQuery-669DF6?logo=googlebigquery&logoColor=white" alt="BigQuery-669DF6" />
  <img src="https://img.shields.io/badge/SQLCipher-003B57?logoColor=white" alt="SQLCipher" />
  <img src="https://img.shields.io/badge/YugabyteDB-FF6E42?logoColor=white" alt="YugabyteDB" />
  <img src="https://img.shields.io/badge/QuestDB-FF4B64?logoColor=white" alt="QuestDB" />
  <img src="https://img.shields.io/badge/Greenplum-43B02A?logoColor=white" alt="Greenplum" />
  <img src="https://img.shields.io/badge/EnterpriseDB-003B71?logoColor=white" alt="EnterpriseDB" />
  <img src="https://img.shields.io/badge/CrateDB-009DC7?logoColor=white" alt="CrateDB" />
  <img src="https://img.shields.io/badge/Materialize-7B61FF?logoColor=white" alt="Materialize" />
  <img src="https://img.shields.io/badge/AlloyDB-4285F4?logo=googlecloud&logoColor=white" alt="AlloyDB" />
  <img src="https://img.shields.io/badge/SelectDB-22C1C3?logoColor=white" alt="SelectDB" />
  <img src="https://img.shields.io/badge/Databend-5B47F5?logoColor=white" alt="Databend" />
  <img src="https://img.shields.io/badge/SingleStore-AA00FF?logo=singlestore&logoColor=white" alt="SingleStore" />
  <img src="https://img.shields.io/badge/Manticore%20Search-E94B35?logoColor=white" alt="Manticore Search" />
  <img src="https://img.shields.io/badge/TDSQL-0052D9?logoColor=white" alt="TDSQL" />
  <img src="https://img.shields.io/badge/PolarDB-FF6A00?logoColor=white" alt="PolarDB" />
  <img src="https://img.shields.io/badge/GoldenDB-C69214?logoColor=white" alt="GoldenDB" />
  <img src="https://img.shields.io/badge/TDengine-2F6FFF?logoColor=white" alt="TDengine" />
  <img src="https://img.shields.io/badge/Dameng-3857FF?logoColor=white" alt="Dameng" />
  <img src="https://img.shields.io/badge/GaussDB-E60012?logoColor=white" alt="GaussDB" />
  <img src="https://img.shields.io/badge/KingbaseES-003B8E?logoColor=white" alt="KingbaseES" />
  <img src="https://img.shields.io/badge/HighGo-005BAC?logoColor=white" alt="HighGo" />
  <img src="https://img.shields.io/badge/UXDB-0052CC?logoColor=white" alt="UXDB" />
  <img src="https://img.shields.io/badge/Vastbase-0052CC?logoColor=white" alt="Vastbase" />
  <img src="https://img.shields.io/badge/YashanDB-0052CC?logoColor=white" alt="YashanDB" />
  <img src="https://img.shields.io/badge/XuguDB-0052CC?logoColor=white" alt="XuguDB" />
  <img src="https://img.shields.io/badge/GBase%208a-0052CC?logoColor=white" alt="GBase 8a" />
  <img src="https://img.shields.io/badge/GBase%208c-0052CC?logoColor=white" alt="GBase 8c" />
  <img src="https://img.shields.io/badge/SAP%20HANA-0FAAFF?logo=sap&logoColor=white" alt="SAP HANA" />
  <img src="https://img.shields.io/badge/Vertica-005A9C?logoColor=white" alt="Vertica" />
  <img src="https://img.shields.io/badge/Exasol-005F71?logoColor=white" alt="Exasol" />
  <img src="https://img.shields.io/badge/Informix-052FAD?logoColor=white" alt="Informix" />
  <img src="https://img.shields.io/badge/InterSystems%20IRIS-00A5A8?logoColor=white" alt="InterSystems IRIS" />
  <img src="https://img.shields.io/badge/Access-A4373A?logoColor=white" alt="Access" />
  <img src="https://img.shields.io/badge/Apache%20Derby-D22128?logoColor=white" alt="Apache Derby" />
  <img src="https://img.shields.io/badge/Apache%20Kylin-F09D13?logoColor=white" alt="Apache Kylin" />
  <img src="https://img.shields.io/badge/Cassandra-1287B1?logo=apachecassandra&logoColor=white" alt="Cassandra" />
  <img src="https://img.shields.io/badge/Presto-5890FF?logo=presto&logoColor=white" alt="Presto" />
  <img src="https://img.shields.io/badge/rqlite-007D9C?logoColor=white" alt="rqlite" />
  <img src="https://img.shields.io/badge/Turso-4FF8D2?logo=turso&logoColor=black" alt="Turso" />
  <img src="https://img.shields.io/badge/Cloud%20SQL%20for%20PostgreSQL-4285F4?logo=googlecloud&logoColor=white" alt="Cloud SQL for PostgreSQL" />
  <img src="https://img.shields.io/badge/Cloud%20SQL%20for%20MySQL-4285F4?logo=googlecloud&logoColor=white" alt="Cloud SQL for MySQL" />
  <img src="https://img.shields.io/badge/Fujitsu%20Enterprise%20Postgres-E60012?logoColor=white" alt="Fujitsu Enterprise Postgres" />
  <img src="https://img.shields.io/badge/and%20more...-555555?logoColor=white" alt="and more...-555555" />
</p>

| 전략 | 데이터베이스 |
|----------|-----------|
| **네이티브** (Rust) | PostgreSQL, MySQL, SQL Server, SQLite, SQLCipher, ClickHouse |
| **PG 프로토콜 호환** | CockroachDB, Redshift, YugabyteDB, TimescaleDB, QuestDB, Vastbase, YashanDB, KingbaseES, GaussDB, HighGo, UXDB, OpenGauss, GBase8c, Greenplum, EnterpriseDB, CrateDB, Materialize, AlloyDB, Cloud SQL for PostgreSQL, Fujitsu Enterprise Postgres |
| **MySQL 프로토콜 호환** | MariaDB, TiDB, OceanBase, TDSQL, PolarDB, Doris, SelectDB, StarRocks, Databend, GoldenDB, ManticoreSearch, SingleStore, Cloud SQL for MySQL |
| **JDBC 브리지** | Oracle, DuckDB, Firebird, DB2, H2, Snowflake, TDengine, Apache Derby, Hive, Databricks, SAP HANA, Teradata, Vertica, Exasol, BigQuery, Informix, Apache Kylin, Cassandra, InterSystems IRIS, Access, Dameng, XuguDB, GBase8a |
| **HTTP 브리지** | Trino, Presto, RQLite, Turso |

### 프로덕트급 에디터

Monaco(VS Code 엔진) 기반으로 완전한 SQL 구문 강조, 자동 완성, 멀티 탭을 지원합니다. 스키마를 시각적으로 탐색하고, DDL을 확인하고, 데이터베이스 전체에서 객체를 검색할 수 있습니다.

- **Monaco Editor** — 구문 강조와 자동 완성을 갖춘 VS Code급 SQL 편집
- **멀티 탭** — 탭 관리로 여러 쿼리를 동시에 처리
- **스키마 브라우저** — 데이터베이스, 스키마, 테이블, 컬럼, 인덱스의 트리 뷰
- **쿼리 히스토리** — 자동 저장, 검색 가능, 재실행 가능
- **결과 그리드** — 페이지네이션, 정렬, 인라인 편집, CSV/JSON/Markdown 내보내기 지원
- **DDL 뷰어** — 모든 객체의 CREATE 문 조회
- **객체 검색** — 스키마 전체에서 테이블, 뷰, 프로시저를 빠르게 검색

### 대용량 데이터 전송

지원되는 어떤 엔진 간에도 데이터를 이동할 수 있습니다 — PostgreSQL에서 ClickHouse로, Oracle에서 SQL Server로, MySQL에서 BigQuery로. 중간 파일이 필요하지 않습니다.

- **크로스 엔진 전송** — 서로 다른 데이터베이스 유형 간 데이터 마이그레이션, 타입 매핑은 자동
- **가져오기 / 내보내기** — CSV, JSON, JSONL 형식
- **벌크 작업** — 배치 처리로 수백만 건의 레코드 처리

### 보안 및 연결

- **SSH 터널** — 키 또는 비밀번호 인증을 통한 SSH 연결
- **암호화 저장소** — OS 키체인으로 보호되는 자격 증명 (macOS Keychain, Windows Credential Manager, Linux Secret Service)
- **SSL/TLS** — 지원되는 데이터베이스에 대한 암호화 연결
- **자동 재연결** — 안정적인 연결 처리

### 크로스플랫폼

- **macOS** (Apple Silicon 및 Intel) — 네이티브 `.dmg` 설치 프로그램
- **Windows** — `.exe` 설치 프로그램
- **Linux** — `.AppImage` 및 `.deb` 패키지

## 개발

### 사전 요구 사항

- [Node.js](https://nodejs.org/) >= 18
- [Rust 툴체인](https://www.rust-lang.org/tools/install)

**Linux (Ubuntu/Debian):**

```bash
sudo apt-get install -y libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev
```

**macOS:**

```bash
xcode-select --install
```

**Windows:** [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) 설치

### 빠른 시작

```bash
npm install
npm run tauri dev
```

### 스크립트

| 명령 | 설명 |
|---------|-------------|
| `npm run dev` | Vite 개발 서버 시작 |
| `npm run build` | 프론트엔드 프로덕션 빌드 |
| `npm run lint:check` | ESLint 실행 |
| `npm run lint:fix` | 린트 문제 자동 수정 |
| `npm test` | 프론트엔드 테스트 실행 |
| `npm run tauri dev` | Tauri 개발 모드 시작 |
| `npm run tauri build` | Tauri 애플리케이션 빌드 |

### 빌드 안내

플랫폼별 빌드 요구 사항과 문제 해결에 대한 자세한 내용은 [BUILD.md](BUILD.md)를 참고하세요.

## 기술 스택

| 레이어 | 기술 |
|-------|------------|
| 프레임워크 | [Tauri v2](https://tauri.app/) (Rust) |
| 프론트엔드 | [Vue 3](https://vuejs.org/) + [TypeScript](https://www.typescriptlang.org/) |
| UI | [shadcn-vue](https://www.shadcn-vue.com/) + [UnoCSS](https://unocss.dev/) |
| 에디터 | [Monaco Editor](https://microsoft.github.io/monaco-editor/) |
| 데이터베이스 | [sqlx](https://github.com/launchbadge/sqlx) + 엔진별 드라이버 |

## 자주 묻는 질문

<details>
<summary><strong>SqlKit은 무료인가요?</strong></summary>

네 — **Community 에디션**은 Apache 2.0 라이선스 아래 무료이며 오픈 소스입니다. 연결, SQL 편집, 스키마 탐색, 데이터 편집, 쿼리 히스토리, 결과 내보내기는 모두 무료이며 인위적인 제한이 없습니다.

고급 기능은 — AI 에이전트(직접 준비한 LLM 사용), MCP 서버, ER 다이어그램, 대량 가져오기/내보내기, 크로스 엔진 데이터 전송 — 유료 **GEEKFUN Data Studio Ultimate** 구독(월 $9.9 또는 연 $99, 7일 무료 체험 제공)에 포함되어 있습니다. 구독 중에 출시된 모든 버전은 해지한 뒤에도 영구적으로 여러분의 것입니다.

[요금제 보기 →](https://www.geekfun.club/pricing)
</details>

<details>
<summary><strong>SqlKit은 데이터를 외부로 전송하나요?</strong></summary>
사용 통계는 수집하지 않으며 업데이트 확인은 끌 수 있습니다. AI를 켜면 모델 제공업체에 프롬프트, 스키마 및 쿼리 결과가 전송될 수 있습니다. 데이터베이스 비밀번호는 MCP로 전송하지 않습니다.
</details>

<details>
<summary><strong>인터넷 연결 없이 SqlKit을 사용할 수 있나요?</strong></summary>
드라이버가 설치된 로컬 데이터베이스는 오프라인에서 사용할 수 있습니다. 원격 데이터베이스와 클라우드 모델은 네트워크 연결이 필요합니다.
</details>

<details>
<summary><strong>SqlKit은 DBeaver / TablePlus / DataGrip과 어떻게 다른가요?</strong></summary>
SqlKit은 SQL 편집기와 시각적 실행 계획을 제공하며 AI와 MCP 기능을 선택할 수 있습니다. 이전하기 전에 드라이버와 내보내기 형식을 확인하세요.
</details>

<details>
<summary><strong>어떤 데이터베이스가 지원되나요?</strong></summary>
PostgreSQL, MySQL, Oracle, SQL Server, SQLite, DuckDB, ClickHouse, Firebird, MariaDB, CockroachDB, TiDB, OceanBase, Snowflake, DB2, H2, Trino, Greenplum, CrateDB, SingleStore 외 60개 이상을 지원합니다. 전체 목록은 <a href="#multi-database-support">멀티 데이터베이스 지원</a> 섹션을 참고하세요.
</details>

<details>
<summary><strong>버그를 신고하거나 기능을 요청하려면 어떻게 해야 하나요?</strong></summary>
<a href="https://github.com/geek-fun/sqlkit/issues">GitHub Issues</a>에서 이슈를 열어주세요.
</details>

## 커뮤니티

<p align="center">
  <img src="docs/images/wechat_official.png" width="300" alt="WeChat 공식 계정">
</p>

<p align="center">
  <a href="https://x.com/geekfun_club"><img src="https://img.shields.io/badge/X-Follow-000000?logo=x&logoColor=white" alt="X / Twitter" /></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://www.youtube.com/@geekfun-club"><img src="https://img.shields.io/badge/YouTube-Subscribe-FF0000?logo=youtube&logoColor=white" alt="YouTube" /></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://github.com/geek-fun"><img src="https://img.shields.io/badge/GitHub-Follow-181717?logo=github&logoColor=white" alt="GitHub" /></a>
</p>

## 스폰서

<p align="center">
  <img src="docs/images/wechat_ponsor.jpg" width="140" alt="WeChat 후원 QR 코드">
  &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://github.com/sponsors/geek-fun"><img src="https://img.shields.io/badge/GitHub_Sponsors-%E2%9D%A4_Support-EA4AAA?logo=githubsponsors&logoColor=white" alt="GitHub Sponsors" /></a>
</p>

## 라이선스

[Apache 2.0](LICENSE) © GEEKFUN
