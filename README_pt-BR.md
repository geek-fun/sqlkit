<div align="center">

<img src="docs/images/sqlkit-brand.webp" alt="SqlKit"/>

</div>

Cliente GUI de banco de dados SQL agêntico e multiplataforma — seu agente de banco de dados para [mais de 70 bancos de dados](#multi-database-support).

**[Baixar](https://www.geekfun.club/download)** · [Documentação](docs/DISTRIBUTION.md) · [Site](https://www.geekfun.club) · [Versões](https://github.com/geek-fun/sqlkit/releases)

[English](README.md) · [简体中文](README_zh.md) · Português (BR) · [日本語](README_ja.md) · [한국어](README_ko.md) · [Español](README_es.md)

[![Release](https://img.shields.io/github/v/release/geek-fun/sqlkit?color=orange&label=release&logo=github)](https://github.com/geek-fun/sqlkit/releases) [![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg?logo=apache)](LICENSE) [![CI](https://github.com/geek-fun/sqlkit/actions/workflows/node.yml/badge.svg)](https://github.com/geek-fun/sqlkit/actions/workflows/node.yml)

## Instalação

Baixe o instalador mais recente para **macOS** (Apple Silicon e Intel `.dmg`), **Windows** (`.exe` / `.msi`) ou **Linux** (`.deb`, `.rpm`, `.AppImage`):

- **[Página de download (geekfun.club)](https://www.geekfun.club/pt-BR/download#sqlkit)** — instaladores diretos para macOS, Windows e Linux
- **[GitHub Releases](https://github.com/geek-fun/sqlkit/releases/latest)** — todos os instaladores e notas de versão

> Fechar a janela do SqlKit mantém as tarefas em segundo plano e o servidor MCP em execução. Use **Mostrar janela** na barra de menus ou bandeja do sistema para retornar, ou **Sair** para encerrar o aplicativo.

### Integração com agentes de IA (MCP)

Conecte Claude Code, OpenAI Codex, Cursor, Windsurf, OpenCode ou qualquer cliente MCP aos seus mais de 70 bancos do SqlKit via [`@geek-fun/data-studio-mcp`](https://github.com/geek-fun/data-studio-agent).

```bash
# Claude Code
claude mcp add --transport stdio data-studio -- npx -y @geek-fun/data-studio-mcp

# OpenAI Codex
codex mcp add data-studio -- npx -y @geek-fun/data-studio-mcp

# Executar diretamente
npx -y @geek-fun/data-studio-mcp
```

<details>
<summary><strong>Configuração JSON (Cursor, Windsurf, .mcp.json ou porta personalizada)</strong></summary>

Adicione ao `.mcp.json`, `.cursor/mcp.json` ou `~/.cursor/mcp.json` (omita `env` para descoberta automática de porta, padrão `9121`):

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

- **Local e privado** — ponte HTTP local em `127.0.0.1`; credenciais, chaves SSH e certificados TLS permanecem no SqlKit e os agentes veem apenas IDs de conexão opacos
- **Permissões granulares** — configure **Configurações → Ponte MCP → Permissões padrão de IA** (**Sem acesso**, **Leitura**, **Ler e modificar dados**, **Acesso completo**, **Personalizado**) com substituições por conexão e classificação AST de consultas
- **Ferramentas SQL** — liste conexões, explore schemas, tabelas, views, índices e DDL, execute consultas somente leitura, explique planos de execução, inspecione sessões e consultas lentas e execute escritas ou DDL permitidos

> **Nota:** Mantenha o SqlKit em execução com **Início automático** ativado em **Configurações → Ponte MCP** (ativado por padrão; fechar a janela mantém a ponte ativa na barra de menus ou bandeja do sistema). Execute junto com o [DocKit](https://github.com/geek-fun/dockit) para expor bancos SQL e NoSQL pelo mesmo servidor MCP.
>
> **Documentação:** [Guia da Ponte MCP](https://www.geekfun.club/pt-BR/docs/sqlkit/mcp-bridge) · [Início rápido](https://www.geekfun.club/docs/data-studio-agent/quick-start) · [README do servidor MCP](https://github.com/geek-fun/data-studio-agent/blob/master/packages/data-studio-mcp/README.md)

## Funcionalidades

### Estúdio de Dados Agêntico

Descreva o que você precisa em linguagem natural — o agente lê seu esquema, escreve consultas, otimiza SQL lentas, explica planos de execução visualmente e corrige erros na hora. Compatível com OpenAI, Anthropic, DeepSeek e Ollama. Traga sua própria chave.

- **Geração de consultas com IA** — de linguagem natural para SQL com contexto ciente do esquema
- **Otimização de SQL** — reescreve consultas lentas e visualiza planos de execução
- **Correção de erros** — o agente diagnostica e corrige erros de SQL automaticamente
- **Segurança** — operações destrutivas exigem confirmação; credenciais nunca expostas ao LLM

### Leve e com desempenho nativo

Construído com Rust + Tauri v2 — sem Electron, sem JRE, sem Chromium embutido. Distribuído como um pequeno binário nativo, com desempenho nativo no macOS, Windows e Linux. O que outros aplicativos precisam de um runtime Java ou de uma licença JetBrains para fazer, o SqlKit faz com um único download.

<a name="multi-database-support"></a>

### Todos os seus bancos de dados, um só aplicativo

O SqlKit suporta **mais de 70 bancos de dados**.

| Estratégia | Bancos de dados |
|----------|-----------|
| **Nativo** (Rust) | PostgreSQL, MySQL, SQL Server, SQLite, SQLCipher, ClickHouse |
| **Compatível com protocolo PG** | CockroachDB, Redshift, YugabyteDB, TimescaleDB, QuestDB, Vastbase, YashanDB, KingbaseES, GaussDB, HighGo, UXDB, OpenGauss, GBase8c, Greenplum, EnterpriseDB, CrateDB, Materialize, AlloyDB, Cloud SQL for PostgreSQL, Fujitsu Enterprise Postgres |
| **Compatível com protocolo MySQL** | MariaDB, TiDB, OceanBase, TDSQL, PolarDB, Doris, SelectDB, StarRocks, Databend, GoldenDB, ManticoreSearch, SingleStore, Cloud SQL for MySQL |
| **Ponte JDBC** | Oracle, DuckDB, Firebird, DB2, H2, Snowflake, TDengine, Apache Derby, Hive, Databricks, SAP HANA, Teradata, Vertica, Exasol, BigQuery, Informix, Apache Kylin, Cassandra, InterSystems IRIS, Access, Dameng, XuguDB, GBase8a |
| **Ponte HTTP** | Trino, Presto, RQLite, Turso |

### Editor de nível profissional

Baseado no Monaco (motor do VS Code), oferece destaque de sintaxe SQL completo, autocompletar e suporte a múltiplas abas. Navegue pelos esquemas visualmente, inspecione o DDL e pesquise objetos em todos os bancos de dados.

- **Editor Monaco** — edição de SQL de nível VS Code com destaque de sintaxe e autocompletar
- **Múltiplas abas** — trabalhe em várias consultas ao mesmo tempo com gerenciamento de abas
- **Navegador de esquemas** — visualização em árvore de bancos de dados, esquemas, tabelas, colunas e índices
- **Histórico de consultas** — salvo automaticamente, pesquisável e reproduzível
- **Grade de resultados** — paginada, ordenável, com edição em linha e exportação em CSV/JSON/Markdown
- **Visualizador de DDL** — veja as instruções CREATE de qualquer objeto
- **Busca de objetos** — encontre rapidamente tabelas, views e procedures nos esquemas

### Transferência de grandes volumes de dados

Mova dados entre quaisquer engines suportados — PostgreSQL para ClickHouse, Oracle para SQL Server, ou MySQL para BigQuery. Nenhum arquivo intermediário é necessário.

- **Transferência entre engines** — migre dados entre diferentes tipos de banco de dados com mapeamento automático de tipos
- **Importação / Exportação** — formatos CSV, JSON e JSONL
- **Operações em lote** — processe milhões de registros com processamento em lote

### Segurança e conectividade

- **Túnel SSH** — conecte-se via SSH com autenticação por chave ou senha
- **Armazenamento criptografado** — credenciais protegidas pelo chaveiro do sistema operacional (macOS Keychain, Windows Credential Manager, Linux Secret Service)
- **SSL/TLS** — conexões criptografadas para bancos de dados suportados
- **Reconexão automática** — gerenciamento de conexões resiliente

### Multiplataforma

- **macOS** (Apple Silicon e Intel) — instalador nativo `.dmg`
- **Windows** — instalador `.exe`
- **Linux** — pacotes `.AppImage` e `.deb`

## Desenvolvimento

### Pré-requisitos

- [Node.js](https://nodejs.org/) >= 18
- [Toolchain do Rust](https://www.rust-lang.org/tools/install)

**Linux (Ubuntu/Debian):**

```bash
sudo apt-get install -y libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev
```

**macOS:**

```bash
xcode-select --install
```

**Windows:** Instale o [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)

### Início rápido

```bash
npm install
npm run tauri dev
```

### Scripts

| Comando | Descrição |
|---------|-------------|
| `npm run dev` | Inicia o servidor de desenvolvimento Vite |
| `npm run build` | Compila o frontend para produção |
| `npm run lint:check` | Executa o ESLint |
| `npm run lint:fix` | Corrige automaticamente os problemas de lint |
| `npm test` | Executa os testes do frontend |
| `npm run tauri dev` | Inicia o desenvolvimento com Tauri |
| `npm run tauri build` | Compila o aplicativo Tauri |

### Instruções de build

Consulte o [BUILD.md](BUILD.md) para ver os requisitos de build específicos de cada plataforma e a solução de problemas.

## Stack tecnológica

| Camada | Tecnologia |
|-------|------------|
| Framework | [Tauri v2](https://tauri.app/) (Rust) |
| Frontend | [Vue 3](https://vuejs.org/) + [TypeScript](https://www.typescriptlang.org/) |
| UI | [shadcn-vue](https://www.shadcn-vue.com/) + [UnoCSS](https://unocss.dev/) |
| Editor | [Monaco Editor](https://microsoft.github.io/monaco-editor/) |
| Banco de dados | [sqlx](https://github.com/launchbadge/sqlx) + drivers específicos de cada engine |

## Perguntas frequentes

<details>
<summary><strong>O SqlKit é gratuito?</strong></summary>

Sim — a **edição Community** é gratuita e de código aberto sob a licença Apache 2.0. Conexões, edição de SQL, navegação de esquemas, edição de dados, histórico de consultas e exportação de resultados são todos gratuitos, sem limites artificiais.

Recursos avançados — agente de IA (traga seu próprio LLM), servidor MCP, diagramas ER, importação/exportação em massa e transferência de dados entre engines — fazem parte da assinatura paga **GEEKFUN Data Studio Ultimate** (US$ 9,90/mês ou US$ 99/ano, com 7 dias de teste gratuito). Todas as versões lançadas enquanto sua assinatura estiver ativa permanecem suas para sempre, mesmo que você cancele depois.

[Ver preços →](https://www.geekfun.club/pricing)
</details>

<details>
<summary><strong>O SqlKit envia dados para servidores externos?</strong></summary>
Não. O SqlKit não coleta telemetria. O recurso de atualização automática verifica novas versões no GitHub Releases — você pode desativá-lo nas configurações. Suas credenciais e consultas ficam na sua máquina.
</details>

<details>
<summary><strong>Posso usar o SqlKit sem conexão com a internet?</strong></summary>
Sim. O aplicativo desktop funciona totalmente offline. Os recursos de IA exigem acesso à rede ao endpoint do modelo (ou um modelo local via Ollama).
</details>

<details>
<summary><strong>Qual é a diferença entre o SqlKit e o DBeaver / TablePlus / DataGrip?</strong></summary>
O SqlKit é um aplicativo Tauri nativo (Rust) — sem Java JRE, sem a sobrecarga do Electron. Inclui IA nativamente (não como plugin), suporta mais de 70 bancos de dados e roda no macOS, Windows e Linux a partir de um único binário. Privacidade em primeiro lugar, com armazenamento local e criptografado das credenciais.
</details>

<details>
<summary><strong>Quais bancos de dados são suportados?</strong></summary>
PostgreSQL, MySQL, Oracle, SQL Server, SQLite, DuckDB, ClickHouse, Firebird, MariaDB, CockroachDB, TiDB, OceanBase, Snowflake, DB2, H2, Trino, Greenplum, CrateDB, SingleStore e mais de 60 outros. Consulte a seção <a href="#multi-database-support">Suporte a múltiplos bancos de dados</a> para ver a lista completa.
</details>

<details>
<summary><strong>Como reporto um bug ou solicito um recurso?</strong></summary>
Abra uma issue no <a href="https://github.com/geek-fun/sqlkit/issues">GitHub Issues</a>.
</details>

## Comunidade

<p align="center">
  <img src="docs/images/wechat_official.png" width="300" alt="Conta oficial do WeChat">
</p>

<p align="center">
  <a href="https://x.com/geekfun_club"><img src="https://img.shields.io/badge/X-Follow-000000?logo=x&logoColor=white" alt="X / Twitter" /></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://www.youtube.com/@geekfun-club"><img src="https://img.shields.io/badge/YouTube-Subscribe-FF0000?logo=youtube&logoColor=white" alt="YouTube" /></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://github.com/geek-fun"><img src="https://img.shields.io/badge/GitHub-Follow-181717?logo=github&logoColor=white" alt="GitHub" /></a>
</p>

## Patrocínio

<p align="center">
  <img src="docs/images/wechat_ponsor.jpg" width="140" alt="QR Code de patrocínio do WeChat">
  &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://github.com/sponsors/geek-fun"><img src="https://img.shields.io/badge/GitHub_Sponsors-%E2%9D%A4_Support-EA4AAA?logo=githubsponsors&logoColor=white" alt="GitHub Sponsors" /></a>
</p>

## Licença

[Apache 2.0](LICENSE) © GEEKFUN
