# AppGallery listing for HarmonyOS PC

Check this draft against the signed release and the [device test plan](device-testing.md)
before submission. The [local build](../../src-tauri/ohos/README.md) produces an
unsigned debug HAP for emulator testing.

## Store metadata

| Field | Value |
| --- | --- |
| Display name | SqlKit |
| Device | HarmonyOS PC (`2in1`) |
| Primary language | Simplified Chinese |
| Category and primary tag | Apps / Tools, Tools |
| Website | [SqlKit product page](https://www.geekfun.club/zh/products/sqlkit/) |
| Support | support@geekfun.club |
| Icon | [1024 × 1024 PNG](../../app-icon.png) |

Use the bundle identifier and version from the packaged manifest. Keep signing
material, console identifiers, reviewer contacts, and certificates out of the repository.

## Description and screenshots

SqlKit connects to MySQL, PostgreSQL, and SQLite on HarmonyOS PC. Inspect
tables and indexes, write SQL in separate tabs, and check query results in
the same workspace. Type a table alias followed by a period to see matching
columns. Select a statement and press Ctrl+Enter to run it. Filter and sort
rows, inspect execution plans, and reopen saved scripts or previous queries.

For the Simplified Chinese listing, keep the short description within 17
characters and the full introduction within 8,000. Only advertise features
verified on the target build. Before adding Data Studio Agent, ER diagrams
or SSH, repeat the [account and feature checks](device-testing.md) on the
signed package with live verification and a review account. Keep subscription
purchases, JDBC and file workflows out of the listing until separately tested.

Capture the app window with synthetic records and no personal or production
data. The PC form accepts 3–10 landscape PNG or JPEG files at 16:9, at least
1920 × 1080 and under 5 MB each. Use the same dataset for all four views.

1. Show the SQL editor with a join and its aggregate results.
2. Show the data grid with readable column names and realistic rows.
3. Show alias completion in the dark theme.
4. Show the schema with field types, defaults, and a primary key.

## Offline review

1. Add a SQLite connection and choose **In-memory**. Create the connection
   and double-click its card. The local workflow requires no account or server.
2. Open a query tab. Run each statement separately using Ctrl+Enter.

   ```sql
   CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT);
   INSERT INTO items VALUES (1, 'Keyboard'), (2, 'Mouse');
   SELECT * FROM items;
   ```

3. Expect two rows. Reload the database list, double-click `items`, then
   switch from **Data** to **Schema**. Check that `id` is the primary key
   and `name` is a text column.
4. Disconnect to release the in-memory database. Recreate the table when
   starting a new session. An editor tab can outlive the connection.

## Permissions and privacy review

- Review the final module manifest. Explain network access for configured
  databases, SSH hosts, account services and optional AI providers.
- Document where the app stores connection profiles, credentials, host
  keys, history, device identity and session data. Verify storage protection,
  deletion, backups and uninstall behavior on a device.
- Check what SQL, schema information and results can be sent to configured
  AI endpoints. Describe the applicable permissions and user controls.
- Verify sandbox and user-selected file access, cancellation and cleanup.
  Record any additional host SDKs, diagnostics or third-party data flows.
- Check that distribution uses the store update channel and that the app
  makes no desktop update requests. Review the final privacy notice,
  support contact, release notes and screenshots before submission.
- Match the operator and app name in the published privacy notice to the
  listing. Review [Huawei's privacy guidance](https://developer.huawei.com/consumer/cn/doc/app/50128/),
  the privacy labels, content rating, and AI declaration against the same release.
- Select the signed release package, verify the required ownership documents
  and reviewer contact, then run the console precheck before requesting review.
