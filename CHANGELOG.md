# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- QuickSilver Pro provider preset in AI settings (OpenAI compatible, base URL `https://api.quicksilverpro.io/v1`)

## [1.1.0] - 2026-12-14

### Added

- Conversation search in Data Studio, plus Back/Forward navigation between conversations (⌘[ / ⌘] on macOS, Alt+← / Alt+→ on Windows and Linux)
- A quick-view minimap for navigating long Data Studio chats, with a centered layout on wide screens
- SSH profiles are managed in the same grid and list arrangement as saved connections
- SQL over SSH shares forwarding routes across connections and reconnects the tunnel automatically (#234)
- Disconnected connection workspaces show a details card (endpoint, engine, version, SSL/SSH) with a Reconnect button

### Changed

- The workspace shell is redesigned: three full-height columns — navigation sidebar, workspace with its own title bar, and utility pane — with the macOS traffic lights merged into the selected connection tab and an 8px seam between workspace and utility pane
- Clear-all actions in History moved into the search row as tooltip icon buttons
- The default window size is 1280×800, centered on first launch; a restored window that landed off-screen or oversized (monitor change, different scale factor) is clamped back into view, and on macOS the first click on an inactive window takes effect
- Nav rail and tab indicators animate with a springy liquid slide, buttons respond to presses, and all motion honors reduced-motion settings
- Input focus rings and selected-item highlights are refined, and selection surfaces are consistent across lists, tabs, and the nav rail

### Fixed

- Undecorated Linux windows can be resized from their edges again
- The Data Studio chat keeps auto-scroll pinned while responses stream or the layout changes, and your reading position survives scrolling back up
- The local MCP bridge authenticates AI clients with a dedicated token and Host/Origin checks, and MCP discovery credentials are cleared when the app exits
- The Settings code copy button copies the displayed code again

## [1.0.5] - 2026-12-01

### Added

- Connection workspaces in Queries: open each connection as its own tab with a dedicated schema tree and database selector, and switch between connections without losing results, filters, scroll positions, or editor history
- Explain at the cursor: press F6 or right-click a statement in the SQL editor to run EXPLAIN ANALYZE without selecting text first
- Conversation management in Data Studio: start new conversations, switch back to previous ones, and every conversation keeps its full history
- onomeo provider preset in AI settings (OpenAI compatible, base URL `https://onomeo.com/v1`)
- LLMTR provider preset in AI settings (OpenAI compatible, base URL `https://llmtr.com/v1`)

### Changed

- Settings, Connections, History, and Transfer drop redundant subtitles and duplicate help text, with non-obvious explanations moved into hoverable info tips

### Fixed

- JDBC connections no longer time out while a driver is still being downloaded
- SQL editor autocomplete works again
- The built-in local data source is discoverable by AI clients again and works through MCP tools without extra connection access setup
- Form fields no longer show a doubled outline on focus, and the schema tree search bar slides open smoothly
- Query tabs apply theme changes immediately
- Connection tabs stay visible in narrow windows, and inactive connection tabs offer a Reconnect action
- The AI sidebar keeps receiving updates when you switch to another page

## [1.0.4] - 2026-11-24

### Added

- MCP Bridge status at a glance: the tray shows whether the bridge is running (with its port), offers Copy Bridge URL, and when the bridge was stopped for subscription reasons adds an Unlock MCP Bridge shortcut that opens the upgrade dialog (#218)
- The Settings MCP tab becomes a connection center: a Bridge card with status, restart, port, auto-start and the reason a gated bridge stopped, plus a server card with live sessions and a "Connect an AI client" guide for Claude Code, Codex, Cursor and generic clients (#218)
- cheapaimodel provider preset in AI settings (OpenAI compatible, base URL `https://api.cheapaimodel.ai/v1`) (#204)

### Changed

- Settings rows follow one aligned pattern: label on the left, control on the right, and AI provider rows show monochrome brand icons (#218)
- The UberLLM provider preset is renamed to MartLLM with the new API base URL `https://api.martllm.com/v1`; existing UberLLM configurations keep matching and the old domain still works (#221)

### Fixed

- The account avatar no longer turns into a blank box weeks after login: its signed URL renews automatically before it expires, a failed renewal falls back to the default avatar without touching your session, and avatars only load from trusted hosts (#219)

## [1.0.3] - 2026-11-19

### Added

- Apache Cassandra and ScyllaDB support: connect with TLS or plaintext, browse keyspaces, and run CQL queries, with official database logos
- App language setting: choose the UI language in Settings, with system detection aligned to the same choice, plus five new languages — 繁體中文, Português (Brasil), 日本語, 한국어, Español
- SQLKit keeps running in the system tray when you close the window
- Device activation and session refresh report the app's UI language, so re-logging in after changing it keeps the console device list accurate (#209)

### Fixed

- Running an empty or comment-only script on SQLite no longer errors
- Cassandra/ScyllaDB `sslmode=prefer` connects in plaintext instead of forcing TLS
- Title bar dragging works again

## [1.0.2] - 2026-11-13

### Added

- UberLLM provider preset in AI settings (OpenAI compatible, base URL `https://api.uberllm.dev/v1`) (#205)
- CloudGPU provider preset in AI settings (OpenAI compatible, base URL `https://cloudgpu.app/v1`)
- Runcrate provider preset in AI settings (OpenAI compatible, base URL `https://api.runcrate.ai/v1`)

### Changed

- Unified the app's type scale and tightened workspace density: sidebar trees and query tabs read at the 13px body tier, with a more compact navigation rail, object tree, and toolbars.

### Fixed

- AI chat no longer sends the message when Enter confirms an IME candidate during Chinese/Japanese input.

## [1.0.1] - 2026-10-28

### Added

- AI permissions use one policy across Data Studio and MCP clients: a per-connection access level overrides the system default, and individual actions can be tuned in Custom. Editing permissions requires Ultimate.
- Blocked agent actions can be recovered in place — the denial names the connection, required action, and source, with Review permissions and Retry request that starts a fresh turn without replaying earlier work.
- Layered agent prompts: a global system prompt in AI settings plus an optional prompt per connection give the agent business context wherever it runs (#187).
- Query results and table views are paginated — choose rows per page, jump to the first or last page, or show all returned rows. Sorting applies to the visible page.
- Table and result footers show the active database, affected rows, execution time, and per-tab counts for columns, indexes, foreign keys, and triggers.
- Table context menus lead with View Data and open View Structure directly on the schema sub-page; each tab remembers the sub-page you last viewed.
- Database menus gain Create Script, which opens a new query tab for that database.
- Cheaper Inference provider preset in AI settings (OpenAI compatible, base URL `https://api.cheaperinference.com/v1`)

### Changed

- The workspace uses a graphite dark theme with consistent semantic colors, while keeping existing data, status, and database-type recognition cues.
- Settings consolidates account, plan, theme, and update controls into a General tab, and pagination uses the same controls in table views and result grids.
- SSH tunnel details are read-only until you explicitly edit them, so saved hop chains no longer show open editable fields in the connection form.
- Monaco scrollbars match the app's thin scrollbars.

### Fixed

- Sessions now survive app restarts: you stay signed in with entitlements restored, and overlapping session refreshes no longer invalidate each other.
- Idle connections recover before a database action runs — metadata browsing, queries, edits, DDL, transfers, and AI/MCP tools replace a dead session instead of failing.
- PostgreSQL scripts that return multiple result sets keep all of them and let you switch between result sets.
- Permission changes apply immediately to agent dispatches, and earlier denials remain labeled as previous attempts instead of implying current access.
- About shows the running app version and is consolidated into Settings.
- The source permission modal follows the permission editor's radio cards and switch rows, with an explicit detach confirmation (#199).

### Security

- Upgraded DOMPurify to pick up upstream security fixes, including the copy bundled with Monaco.
- Removed an unused command that allowed generic capability invocation from the WebView, and limited permission cleanup to connections that no longer exist.

## [1.0.0] - 2026-10-18

### Added

- **DuckDB failure diagnosis and file-format reporting** — DuckDB connection failures are translated into an explanation with the fix attached: file lock held by another process or connection, instance-configuration conflict, and storage-format incompatibility each get their own message, and the two lock cases offer **retry as read-only** inline in the connection form (the connecting modal shows the same explanation on connect). `probe_database_file` additionally reports the DuckDB storage-format version (header bytes 12..20, mapped to the oldest release that can open the file) and whether a sibling `.wal` write-ahead log is present, both shown under the file path.

- **Create DuckDB / SQLite databases from the connection form** — the file-based path field is editable again and gains `New…` / `Open…` actions backed by the native save dialog (extension appended automatically), an inline explanation of what will happen on connect (the engine creates a missing file, the file exists, is empty, is read-only, is a folder, is a different engine's file, or the parent folder is missing with a one-click "Create folder"), and a per-engine recent-files list with reveal/remove actions. DuckDB also gets the SQLite-style **File / In-Memory** tabs; in-memory connections are stored as named instances (`memory:<label>`) because unnamed DuckDB in-memory databases are private to a single connection and would otherwise give every pooled connection its own empty database. A new **read-only** access mode (`access_mode=READ_ONLY`) is meant to let DuckDB share a file with other processes (`~` is expanded for file-based paths, and opening the same DuckDB file a second time with a conflicting access mode is blocked with "switch to that connection" / "open read-only" choices — read-only needs a bridge build with the HikariCP flag alignment below, and the form explains that until it ships). New Tauri commands: `probe_database_file` (existence, size, writability, header sniffing) and `create_database_directory`. `scripts/verify-duckdb-jdbc-urls.sh` records the DuckDB JDBC semantics these decisions rely on.

- **Entitlements & version-lock subscription model (geekfun#56)** — client-side implementation of the Ultimate entitlement contract: the two server-computed fields `ultimateExpiresAt` + `versionLockHorizon` are consumed via a new Rust entitlement module (persisted cache, offline tolerance, failure degradation, 5-minute refresh throttle, `app.releaseDate <= versionLockHorizon` unlock check). Rust command gates return `ENTITLEMENT_REQUIRED` for AI (agent loop/step, compaction, LLM validation), the whole Transfer module (import/export/migration/structure execution), SSH tunnel establishment, and the MCP bridge (config/policy save + auto-start). The frontend adds an entitlement store, Geekfun login entry, paid-feature gates with upgrade guidance on Data Studio, Transfer, AI assistant sidebar, ER diagram actions, AI/MCP settings, SSH tunnel option in the connection form, plus an Account & Plan settings tab showing the version-lock state with Geekfun login and logout (logout clears the local entitlement cache so entitlements never outlive the account session).
- Requesty provider preset in AI settings (OpenAI compatible, base URL `https://router.requesty.ai/v1`)
- Opper provider preset in AI settings (OpenAI compatible, base URL `https://api.opper.ai/v3/compat`)
- API Route provider preset in AI settings (OpenAI compatible, base URL `https://global.api-route.com/v1`)

- **SSH tunnels for any connection** — connect through a bastion, with multi-hop chains, reusable SSH profiles, an optional proxy hop, password or key auth (ED25519/RSA, optional passphrase), and trust-on-first-use host-key pinning plus an unpin command for when a server key changes.

- **Cross-database browsing without reconnecting** — table, column, index, foreign-key, view, routine and trigger panels can inspect any database on the server; PostgreSQL and SQL Server route through a short-lived connection instead of asking you to reconnect.

- **Instant result-grid sorting** — sorting runs in the frontend over the rows already returned, so clicking a header no longer re-runs the query; primitive columns sort consistently even when one column mixes numbers, dates, booleans and text.

- **Settings report what is happening** — JRE/driver installs, provider sync, update checks and other settings actions show pending, success and failure inline with progress and retry, replacing silent no-ops.

### Changed

- **JDBC connections are much faster (DuckDB "Test connection" above all)** — measured per connect before: an Adoptium JRE update check (1.4-2.5 s, on *every* connect), two Maven Central metadata round trips (0.6-0.8 s each), a fresh bridge JVM (DuckDB maps a ~107 MB native library, ~1.4 s) and a new driver class loader per connection. Now: the JRE check is memoised for 6 hours, a cached driver JAR skips the Maven resolution on the Rust side (the Java side follows in the next bridge build), bridge downloads use a shared HTTP client with a bounded connect timeout instead of `reqwest::get` (which had none), the bridge process is shared across connections (`shared_launcher`), and a connection releases only its own pool through the `disconnect` RPC instead of killing the process. Verified with `src-tauri/tests/duckdb_bridge_integration.rs`: a warm connect went from ~4.3 s to **5.5 ms** with a bridge build that also caches the driver class loader; with the currently released bridge the same test measures ~1.4 s per warm connect.


- **Result grids use the available width** — data columns stretch to fill spare space and the Actions column stays pinned to the right edge.

### Fixed

- Editing an AI provider now selects its exact provider preset before falling back to API compatibility.

- **DuckDB read-only mode is rejected by the released JDBC bridge** — DuckDB refuses `Connection.setReadOnly()`, and HikariCP calls it whenever its own read-only flag disagrees with the opened connection (it defaults to false), so a read-only URL failed with `Can't change read-only status on connection level`. The bridge now derives HikariCP's flag from the URL (`ConnectionManager.isReadOnlyUrl`); until a bridge build with that change ships, the connection form explains the limitation and offers **retry as read-write**. Verified against a patched bridge in `src-tauri/tests/duckdb_bridge_integration.rs`.

- **Untranslated keys could render in the UI** — the new-connection menu displayed `pages.connections.newMenu.*` because those strings were added under the wrong node of the locale files; `src/__tests__/i18nKeys.test.ts` now scans every literal `t('…')` in `src/` and fails when a key does not resolve in `enUS` or `zhCN`, so this class of regression is caught by `npm test` instead of by a screenshot. The same scan surfaced two latent gaps, both fixed: `common.cancel` (used by the device-replace dialog, now the existing `common.buttons.cancel`) and the missing `zhCN` value for `components.serverForm.placeholders.encryptionKey`.

- **DuckDB database files whose path contains `;` were mis-parsed** — the DuckDB JDBC driver splits its URL on `;`, so `jdbc:duckdb:/path/semi;colon.duckdb` failed with `Invalid URL entry` (verified against `duckdb_jdbc` 1.5.6); such paths are now rejected with an explanation in the connection form and in the backend instead of surfacing a confusing driver error, and read-only mode is never silently dropped for them.

- **DuckDB connections fail with "The following options were not recognized: ssl" (issue #158)** — embedded/file-based engines (DuckDB, SQLite, SQLCipher, Access) have no SSL settings in the UI, so their stored ssl mode is just the `Prefer` default; the JDBC bridge now receives no ssl mode for such types instead of injecting `ssl=true`, which DuckDB's driver rejects as an unknown option; the bridge's property mapper also stops blindly setting `ssl=true` for drivers without explicit SSL support (H2 and Firebird previously fell into that fallback).

- **Deep-link sign-in on cold start** — a `sqlkit://auth` link that launches the app no longer drops the token: the payload is parked in a pending-auth slot during startup and the frontend pulls it via `consume_pending_auth` once mounted; running-instance links double-write the same slot, closing the startup window too.

- **Complex queries across all four databases** — PostgreSQL multi-statement batches keep their result sets and exotic types (arrays, JSON, ranges, geometry); MySQL and SQL Server keep sessions across requests and preserve later or empty result sets, row counts and errors; Oracle keeps PL/SQL definitions and slash delimiters and returns complete DDL. MySQL functional-index crashes and numeric/binary conversion, SQL Server duplicate columns and missing precision, and Oracle JSON, timestamp and object-type conversion are fixed.

- **Statements that start with a comment or end in RETURNING** — these were classified as non-row statements, so the UI showed "N row(s) affected" and an empty grid; they now return rows.

- **Numeric column headers line up with their values** — headers take the same alignment as their cells, the sort indicator stays after the column name, and sort-priority numbers appear only for multi-column sorts.

- **The DDL panel's close button no longer overlaps Copy** — the header reserves the space the dialog close button occupies.

- **AI providers update instead of duplicating** — adding an existing provider updates it in place, and a failed model sync reports the error instead of silently leaving the default model list.

- **DuckDB native-load warnings** — the bridge JVM starts with native access enabled, so JDK 24+ no longer prints restricted-method warnings into connection error messages.

- **Themed default avatar** — accounts without a picture get a deterministic gradient initial derived from the account name instead of the flat ink block.

## [0.8.7] - 2026-08-17

### Added

- DBA capabilities for session, slow-query, and privilege management (#138)

### Fixed

- Use Pinia appStore as the single theme source for the editor (#137)

## [0.8.6] - 2026-08-11

### Added

- Guide agents to sqlkit tools for database access (#134)
- Advertise a discovery tool per connection in `list_connections` (#135)

### Changed

- Bump data-studio-agent to v0.1.6

## [0.8.5] - 2026-08-08

### Added

- Editable query results and empty SELECT rendering (#133)

### Fixed

- Resolve saved-but-inactive connections in the MCP bridge (#132)

## [0.8.4] - 2026-08-07

### Added

- Schema-aware autocomplete with dialect switching (#131)
- Primary button opens editor when connected
- Toggle connect button label/icon by connection state
- Disconnect action for connected connection cards
- Database context menu with dismiss on outside click

### Fixed

- Use power icon for close connection action
- Label the action 'Close Connection' instead of 'Disconnect'
- Scrollable edit dialogs for wide tables
- Generate executable top-N SQL per database dialect
- Transparently reconnect lost or evicted sessions

## [0.8.2] - 2026-07-30

### Added

- Improve default export filename with connection-db-schema-table-timestamp
- Soft-split SQL statements at 2+ blank lines when `;` is missing

### Fixed

- Match refresh button style to other toolbar icons (ghost)
- Properly separate refresh button from columns dropdown (was nested)
- Change refresh button to outline variant so it's visible
- Use correct icon for refresh button (i-carbon-renew)
- Make table view refresh button visible with text label
- Align SQL execute gutter icon to actual statement start line (#123)

### Changed

- Move search/filter icons inside input boxes, remove external icons and separator

## [0.8.1] - 2026-07-27

### Fixed

- Fix sidebar navigation buttons not responding to clicks (#122)
- Fix DataGrid row selection triggering on cell click instead of checkbox only (#122)
- Fix DataGrid row actions hidden until hover, now always visible (#122)

### Changed

- Unify result panel icon styles with editor toolbar — semantic colors, consistent sizing, lucide icons (#122)

## [0.8.0] - 2026-07-27

### Added

- Add SQLCipher integration — encrypted SQLite variant with passphrase support (#121)

## [0.7.9] - 2026-07-27

### Fixed

- Fix auto-update restart by registering tauri-plugin-process (#120)

## [0.7.8] - 2026-07-27

### Changed

- Reduce frontend bundle by 57% by limiting Monaco Editor to SQL languages only (#97)

## [0.7.7] - 2026-07-23

### Fixed

- Fix auto-update install failure not visible: enable F12 devtools in release builds, show persistent error in update notification with retry option

## [0.7.6] - 2026-07-23

### Added

- Add GitHub repo link to sidebar

### Fixed

- Fix updater failure on startup
- Fix lint issues

## [0.7.5] - 2026-07-23

### Added

- Add ER diagram with orthogonal routing, zoom controls, focus mode, and info badges
- Add ER diagram button to database toolbar and sidebar
- Wire ER diagram button to open in query tab
- Add backend SQL construction service for ER diagram queries
- Add About page to settings with version, license, and community links

### Fixed

- Fix ER diagram routing (orthogonal, bezier), interaction, layout, and pan behavior
- Fix schema fetching in ER diagram to directly invoke backend
- Fix ER diagram Select empty value and zoom button ordering
- Fix ER diagram node dragging and layout issues
- Restore ER diagram context menu
- Show all schemas in database-level ER diagram
- Fix input border contrast for better visibility
- Fix database selector icon consistency

### Changed

- Refactor ER diagram to single TB layout with Record position tracking
- Replace ER diagram SVG rendering with pure HTML for better performance
- Adopt compact toolbar layout
- Refactor sidebar: move ER diagram button to database actions dropdown

## [0.7.4] - 2026-07-01

### Added

- Add floating update notification card with skip version support
- Add success color tokens to CSS design system

### Changed

- Refactor update notification to use CSS variables and module-scoped composable state

## [0.7.3] - 2026-06-25

### Added

- Add sidebar redesign with modular components (ConnectionSelector, DatabaseSelectorRow, SchemaTree, SavedQueriesPanel, SidebarSplitView, TreeGroup)
- Add PostgreSQL materialized view support across backend and frontend
- Add 9 database CRUD actions: Create Database/Schema/Table/View/Function/Procedure, Drop Database, Backup, Export
- Add Create Database dialog with MySQL charset/collation and PostgreSQL encoding/locale options
- Add Create Table visual designer with column grid, type selector, MySQL ENGINE option, SQL preview
- Add MySQL PK detection using INFORMATION_SCHEMA.KEY_COLUMN_USAGE as fallback for charset-safe column reads
- Add Lucide icons, category-specific tree group icons (DBeaver-style)
- Add global thin scrollbar styles
- Add SSL/TLS support across all adapter types including mTLS, self-healing, and bridge forwarding (#113)
- Add OceanBase Oracle as separate JDBC bridge database type
- Add connection resilience layer — health guardian, trait dispatch, LRU cache
- Add SearchableSelect component integrated in connection form
- Add custom window controls with draggable regions

### Fixed

- Fix treeview loading flicker — absolute positioned overlay only during initial fetch
- Fix table view edit/delete on tables without primary key — falls back to all-column identification
- Fix MySQL `list_columns` PK detection — silent `FromValue<String>` failure on INFORMATION_SCHEMA virtual tables
- Fix editor toolbar icons — explain icon now renders (was non-existent `carbon-wand`), each button has distinct color
- Fix DataTableView pagination overflow — min-h-0 + shrink-0
- Fix saved queries layout — compact two-row layout with icon dates, double-click to open
- Fix database switching for MySQL, ClickHouse, JDBC bridge, Rqlite, Turso in get_table_data/get_table_count
- Fix procedure/function DDL display — async fetch via getObjectDdl
- Fix ApiResponse error checking — was silently swallowing all SQL errors (tagged enum, not `success` field)
- Fix CREATE/DROP DATABASE quoting per database type (backticks, double quotes, square brackets)
- Fix crash on NULL values and hanging connections with OceanBase
- Fix http-adapters to respect connect_timeout_secs config
- Fix MySQL list_schemas regression — return only requested database
- Fix connection P0 connect timeout and P1 evict_idle logic bug
- Fix agent single-tool hang, JDBC bridge timeouts, connection loss during long queries
- Fix SSL blacklist after review — three-tier approach with exhaustive type mapping
- Fix connection store types, i18n, tests, and YashanDB formatter

### Changed

- Refactor sidebar from monolithic DatabaseBrowser.vue to 11 focused, composable components
- Replace Carbon icons with Lucide in treeview
- Upgrade to Tauri v2 with enhanced IPC and window management
- Consolidate DM8 and DM8Oracle into single Dameng database type
- Enhance Oracle connection form with 3 connection methods and JRE download
- Enrich ServerCard with version badges, strategy icons, Oracle URL

## [0.7.2] - 2026-06-21

### Added

- Consolidate DM8 and DM8Oracle into a single Dameng database type
- Add connection resilience layer — health guardian, trait dispatch, LRU cache, JDBC driver expansion (#109)
- Add custom window controls with draggable regions across platforms
- Add Oracle Cloud Wallet (ATP/ADW) connection support
- Enhance Oracle connection form with 3 connection methods and robust JRE download

### Fixed

- Aggregate multi-statement SQL results properly in JDBC bridge
- Enable schema browser for JDBC databases and show Actions column in query results
- Split multi-statement SQL in JDBC bridge and make list_connections resilient
- Fix Oracle DB listDatabases returning empty causing broken DB browser
- Fix agent self-healing, tool timeout, JDBC bridge hang, and UI polish
- Expand download_jdbc_driver_direct to all 22 JDBC databases
- Complete trait migration for remaining match arms in browse and explain_query
- Fix MySQL list_schemas regression — return only requested database
- Fix connection P0 connect timeout and P1 evict_idle logic bug
- Fix Oracle connection form issues and show full TNS alias names as-is
- Fix window dragging behavior across platforms
- Fix cross-database audit issues in JDBC bridge

### Changed

- Update READMEs for Dameng DM8 consolidation

## [0.7.1] - 2026-06-19

### Added

- Read `APP_VERSION` from `package.json` at compile time to prevent version drift between Cargo.toml and package.json
- Add `--version` flag to bridge JAR for download validation
- Prefer managed JRE (auto-downloaded from Adoptium) over system Java; only fall back to system Java when download fails and version is 25+
- Validate bridge JAR download with HTTP 200 check, minimum file size, and `java -jar --version` verification with automatic retry

### Fixed

- Capture stderr from crashed JDBC bridge subprocess — includes actual JVM error in the error message instead of opaque `exit status: 1`
- Prevent OS pipe deadlock by draining bridge stderr via background reader thread
- Show actual parsed Java version (e.g. `25.x`) in settings instead of literal `"system"`
- Fix stale version references from 21 to 25

## [0.7.0] - 2026-06-18

### Added

- Migrate TLS from OpenSSL (native-tls) to rustls for pure Rust TLS across all platforms (#105)
- Standardize result panel data contract and improve toolbar UX

### Fixed

- Render object cell values as JSON in DataGrid instead of `[object Object]`
- Fix i18n scope issues across DataGrid and agent UI — use `$t` instead of `t()`, add locale validation and fallback
- Make markdown table borders visible in dark mode
- Fix agent auto-connect so it connects to databases automatically on adapter resolve
- Resolve connection_id type mismatch — agents now use UUID strings instead of i64
- Resolve Unknown connection_id errors with UUID string comparison and dual-key connections map
- Align agent architecture with Dockit pattern — ChatFormatter trait, message loading, tool schemas, capabilities
- Resolve Data Studio UI bugs — duplicate status text, permission buttons, cancel action, source persistence, connection filtering (#103)
- Align Dockit UI across DataStudio, dialogs, and sidebar (#99)
- Use data-studio-agent from GitHub release instead of local path

## [0.6.5] - 2026-06-17

### Added

- Export `dbTypeFromBackend` for database icon resolution in JRE/Drivers section
- Redesign JRE/Drivers settings with icon buttons and compact layout

### Changed

- Remove JDBC toggle — JDBC support is now always enabled
- Align UnoCSS and CSS theme config with dockit approach

### Fixed

- Remove duplicate jdbc-bridge.jar from CI releases
- Fix lint issues
- Add cursor-pointer to interactive UI elements (dropdown items, toggle buttons)

## [0.6.4] - 2026-06-17

### Added

- Redesign JDBC management panel with bridge status display and database toggle
- Update frontend API layer with new JDBC types and methods
- Add JDBC management commands with automatic gate for non-JDBC connections
- Add two-phase driver resolution with JRE auto-update on connect
- Add ResolveDriver protocol, Adoptium JRE integration, and versioned bridge JAR
- Add Java-side Maven driver resolver using okhttp3
- Simplify drivers.toml and driver registry, remove fallback chains

### Changed

- Flatten bridge JAR storage, use versioned filenames instead of subdirectories

### Fixed

- Address review issues — fix classifier parsing, race condition, dead code, and code consolidation
- Upgrade JRE from 21 to 25 LTS for bridge JAR and Adoptium
- Use JDK 21 for bridge JAR, sync version with app

## [0.6.3] - 2026-06-17

### Added

- Support 70+ databases (up from 55) with 12 new wire-protocol compat databases: Greenplum, EnterpriseDB, CrateDB, Materialize, AlloyDB, CloudSQLPG, FujitsuPG, SingleStore/MemSQL, CloudSQLMySQL (#98)
- Dedicated SVG icons for Firebird, Derby, RQLite, Turso, TDengine and 7 new databases

### Changed

- Migrate DuckDB, Firebird, Oracle from native Rust adapters to JDBC bridge — reduces binary size by removing bundled C libraries (#98)
- Native pure Rust adapters now limited to PostgreSQL, MySQL, SQL Server, SQLite
- ClickHouse, RQLite, Turso consolidated under HTTP bridge
- README updated with current adapter strategy and 70+ database support

### Fixed

- CI: Replace deprecated `macos-13` runner with `macos-15-intel` for JRE builds
- CI: Add missing `actions/checkout` to publish job to fix JRE asset upload
- Fix pre-existing test compilation errors in JDBC registry, SSH transport, and agent loop

### Removed

- Babelfish (PG feature, not standalone database)
- RisingWave (dropped from scope)
- NDB Cluster (MySQL storage engine, not a separate product)

## [0.6.2] - 2026-06-17

### Added

- Port Dockit chat components — markdown-render, model-picker, context-indicator, agent-message-bubble (#96)
- Add i18n translations for Firebird, RQLite, Turso, TDengine

### Changed

- Reduce frontend bundle size by 57%
- Empty provider list by default with dropdown selector for provider type
- Replace raw SVGs with Carbon icon classes across app UI and database browser
- Sort database types by DB-Engines rank and remove Native/JDBC grouping

### Fixed

- Frontend bundle optimization and JRE auto-download for Oracle connections
- Dockit alignment — permission trigger CSS, button component, toolbar-center, chat input layout, model-picker panel styling
- Lazy-load highlight.js CSS to prevent FOUC at startup
- i18n overhaul — add 67 missing zhCN keys, fix Dialog crash, resolve HMR stale references, add HMR handler
- Resolve app freeze when navigating to Data Studio
- Wire data pipeline — progress, stopReason, auto-scroll
- Make i18n module safe for Jest by wrapping browser API access in try/catch
- Auto-fill Display Name from preset provider name
- Remove dead code causing Rust compiler startup warnings
- Various fixes — lint issues, test mock issues, ModelPicker visibility, ContextIndicator display, CSS consistency

## [0.6.1] - 2026-06-16

### Added

- Visual query execution plan as structured tree with cost highlighting (#94)

## [0.6.0] - 2026-06-16

### Added

- Firebird, RQLite, Turso, and TDengine database adapters (#93)
- SSH tunnel and transport layer support (#11, #91)

## [0.5.5] - 2026-06-16

### Added

- SQL formatting with configurable dialect and style (#92)

### Changed

- Format shortcut from Cmd+Shift+F to Shift+Alt+F for cross-platform consistency

## [0.5.4] - 2026-06-15

### Added

- Support for 12 new JDBC databases: database type variants with strategy routing, driver registry entries, string-to-enum parsing, driver download and fallback support, frontend DatabaseType entries, database icons, connection form dropdown entries, and i18n translations

### Fixed

- Review issues and code quality improvements

## [0.5.3] - 2026-06-15

### Added

- Virtual-scrolled data grid with sort, filter, action-based editing, and copy (#65, #89)

## [0.5.2] - 2026-06-15

### Changed

- Version bump only — no functional changes

## [0.5.1] - 2026-06-15

### Added

- ER diagram visualization with interactive canvas (#85)

## [0.5.0] - 2026-06-15

### Added

- JDBC driver management with registry, fallback chains, and JRE auto-detection (#87)
- Schema browser with views, procedures, functions, and enhanced table view with sub-pages (#84)

### Fixed

- Various review issues and code quality improvements

## [0.4.1] - 2026-06-15

### Changed

- Agent module fixes and database adapter improvements (#86)

## [0.4.0] - 2026-06-15

### Added

- Inline row data search across all columns in table view (#83)
- Confirmation dialogs for UI destructive actions in data grid and sidebar (#78)
- HTTP proxy configuration for LLM provider connections (#74)

### Fixed

- Windows MSVC build compatibility by setting CXXFLAGS for Visual C++ build tools

## [0.3.0] - 2026-06-14

### Added

- AI assistant sidebar, task manager, agent configuration, and provider alignment with Dockit (#63)
- 30+ SQL database support via protocol aliasing, JDBC bridge, and native drivers (#61)
- AI provider configuration UI in settings (#60)
- AI agent with SQL capabilities in Data Studio (#58)
- Data Studio agent improvements and transfer enhancements (#62)
- Scope-based architecture for Transfer module with 4-tab layout: Import, Export, Structure, Migration (#56)
- Migration wizard for cross-engine data transfer with column auto-mapping
- Structure tab: DDL generation for selected tables + SQL file execution against a target database
- New Tauri commands: `preview_migration`, `execute_migration`, `auto_map_migration_columns`, `generate_ddl_for_objects`, `execute_sql_content`
- `execute_sql_content` honors `onError` strategy: `stop` (default) and `skipAndContinue`
- DDL generation reconnects to the requested database for PostgreSQL and SQL Server when it differs from the active connection
- Full zh-CN i18n coverage for Transfer surfaces
- Consolidated refresh button in database browser (refreshes databases, tables, views, and saved queries)
- New Query (+) icon in saved queries section header

### Fixed

- tabStore API aligned with connectionId-first signatures (#53)
- PostgreSQL type conversion for NUMERIC/DECIMAL (exact precision via rust_decimal), UUID, ENUM, and INT2
- MySQL NULL value handling in column metadata (panic when INFORMATION_SCHEMA returns NULL values)
- SQL Server identity column update error by excluding auto-increment columns
- DECIMAL/NUMERIC precision preserved as string instead of lossy f64 conversion

### Changed

- Codebase simplification and cleanup
- Transfer module redesigned with scope-based architecture (#56)

### Known Limitations

- Migration backend currently emits PostgreSQL-flavored DDL; full cross-engine SQL dialect translation is pending
- DDL options for indexes, foreign keys, and target-engine type mapping are partially honored
- `execute_sql_content` cannot perform true transactional rollback: the database adapters acquire a fresh pooled connection per call, so BEGIN/COMMIT issued by this command would not span the executed statements. The `rollback` `onError` strategy is therefore implemented as "abort on first error" (same as `stop`). For atomic multi-statement batches, use the Query editor (single session).
- Pre-existing baseline issues outside Transfer scope are untouched: `cargo clippy` warnings in `commands/converter.rs` (PI literals), and 9 failing tests in `tests/store/tabStore.test.ts`

## [0.2.0] - 2025-04-15

### Added

- Saved queries feature with file list in DatabaseBrowser sidebar
- Context menu for saved queries (Open, Delete, Reveal in Finder)
- Auto-refresh saved query list after saving files
- Connection-prefixed default filenames (lowercase, hyphen-separated)
- Platform-aware keyboard shortcuts display (⌘ on Mac, Ctrl elsewhere)
- Connecting modal with spinner, error display, and retry/cancel actions
- Database logos for PostgreSQL, MySQL, MariaDB, MSSQL, SQLite in connection cards
- Spinner component with sm/md/lg sizes
- useMinLoadingTime composable for better loading UX
- usePlatform composable for OS detection
- useDatabaseIcon composable for database-specific logos

### Fixed

- False unsaved indicator when switching tabs in SQL editor
- SQLite in-memory database connection pooling issues
- Sidebar selector overflow for long hostnames
- AlertDialogAction button styling conflicts
- Connection state reset when switching connections
- SQLite in-memory connection test and save error handling

### Changed

- Reorder navigation: Connections → Queries → Import/Export → History
- Hide Data Studio from navigation
- Double-click on connection card now connects and navigates to editor
- Enforce `type` over `interface` declarations in TypeScript
- Migrate ConnectionManager to async RwLock for better concurrency
- Refactor get_table_data command to use TableDataQuery struct

## [0.1.1] - 2025-03-31

### Added

- Auto-update checker with manual check in settings
- SSL/TLS support for database connections
- Comprehensive loading UX improvements

### Fixed

- Various UI and connection handling improvements

## [0.1.0] - 2025-03-25

### Added

- Initial release
- Support for PostgreSQL, MySQL, MariaDB, MSSQL, SQLite
- SQL editor with syntax highlighting and auto-completion
- Database browser with tables, views, and columns
- Query execution with results display
- Connection management with saved connections
- History tracking for executed queries