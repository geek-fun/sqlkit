# Encrypted workspace

Open **Settings → Account & Plan → Encrypted workspace** on a computer. On a
phone or tablet, open **GEEKFUN account → Encrypted workspace**. Sign in and
activate the device first. Cloud sync requires an active Ultimate entitlement.

## Move work between devices

1. Choose **Set up sync** on the first device. Save the recovery code outside
   SqlKit before enabling sync. A password reset cannot recover this code.
2. Choose a connection, preview its fields and save. For a SQL file or draft,
   make its editor tab active, then preview the query, snippet or parameter
   template. Check the text for secrets and customer data. Filtering can catch
   common credential formats but cannot recognize every sensitive literal.
3. On the other device, sign in to the same account. Enter the recovery code
   or request approval and enter the short-lived pairing code on a trusted
   device. Approve only your own devices.
4. Open a profile with **Configure a local copy**. Check the endpoint and TLS
   mode, then supply credentials, certificates, local file paths, SSH routes
   and host trust separately. The local copy uses the normal connection form.
5. Select a local connection before opening SQL. Verify the target database
   and review each statement. Opening a table favorite prepares a quoted,
   limited SELECT using the selected database engine. Opening an item never
   executes its SQL.

Only reviewed items enter the workspace. Connection profiles include a name,
group, engine, endpoint, database, TLS mode and read-only preference. File
databases omit their path. Template text can contain placeholders. SqlKit
does not include bound values, result sets or SSH keys in those records.
Query history requires individual selection and expires after 30 days.
Existing local connections, files and history remain separate. Saving a local
copy or writing a file explicitly uses the normal local storage policy.

## Conflicts, recovery and removal

- Changes saved offline queue on this device. Reconnect and use **Sync now**.
  A conflicting edit remains available as a separate copy. Review the remote
  version before deciding whether to discard the offline change.
- Synced SQL tabs stay out of normal tab persistence and query history. On
  lock, dirty synced tabs are encrypted as local drafts, then closed. Reopen
  the workspace under the same account to review those drafts. Save work
  before closing a tab, clearing storage or uninstalling the app.
- Untrusted sessions lock after five minutes without activity. Trusting a
  device enables local unlock with a protected device key. Revoking sync
  access cannot erase downloaded data. Revoke a lost device and rotate the
  recovery code. Keep the old recovery code for earlier exported files.
- Use **Backups and export** to preview a restore point or encrypted file.
  Select referenced connections along with the queries that depend on them.
  Imports create copies. Local cache removal discards unsent edits on that
  device. Cloud erasure removes all versions and requires confirmation.

## Regression checks

Use synthetic profiles and queries. Test a desktop session and two mobile
sessions. Pair a second device, edit the same query offline on two devices,
restore a deleted version and rotate the key. Check that the old code fails
on a fresh device. Sign out during a pull and verify that no SQL appears in
the next account. Check encrypted storage and outgoing requests for the test
profile, query text and recovery code. Repeat with a changed server version
and an expired entitlement.

The workspace unit tests exercise the wire records, recovery and account
lifecycle. The touch and HarmonyOS browser tests exercise the production UI
with a simulated native bridge. See [device testing](harmony/device-testing.md)
for the signed-device checks.
