# HarmonyOS device testing

## Run the PC build

1. Follow the [build instructions](../../src-tauri/ohos/README.md) and run
   `npm run ohos -- hap` from the repository root.
2. In DevEco Studio's Device Manager, start an ARM64 HarmonyOS PC (`2in1`)
   emulator with a compatible image. Use the SDK's
   `default/openharmony/toolchains/hdc` to list targets.
3. Select the emulator explicitly. For a target that requires signing,
   open `src-tauri/ohos/app` in DevEco Studio, configure local debug signing
   and rebuild. Use the corresponding signed HAP for that target.

On macOS, the following DevEco CLI commands reproduce the MateBook Pro
configuration tested with HarmonyOS 7.0.0 and SDK 26.0.1. Review the license
prompts when requested. Install the image and create the instance only once.

```sh
studio=/Applications/DevEco-Studio.app/Contents
export PATH="$studio/sdk/default/openharmony/toolchains:$PATH"
emulator="$studio/tools/emulator/Emulator"
image='HarmonyOS 7.0.0(26.0.1)'
"$emulator" -install -deviceType 2in1 -osVersion "$image"
"$emulator" -create 'SqlKit PC' -deviceType 2in1 -osVersion "$image" \
  -screenProfile 'MateBook Pro' -memory 4 -storage 6 -hotBoot false
"$emulator" -start 'SqlKit PC'
```

After the desktop appears, run the following in a terminal with `hdc` on
the path. This emulator accepts the unsigned debug HAP.

```sh
hdc list targets
target='<emulator connection key>'
outputs=src-tauri/ohos/app/entry/build/default/outputs/default
hdc -t "$target" install -r "$outputs/entry-default-unsigned.hap"
hdc -t "$target" shell aa start -a EntryAbility -b club.geekfun.sqlkit
hdc -t "$target" shell pidof club.geekfun.sqlkit
```

## Smoke test

Launch with the Vite server stopped. Verify that the connection workspace
renders. Create an in-memory SQLite connection and use **Test Connection**
before saving it. Open Settings, change the theme, force-stop the **test**
instance with `hdc -t "$target" shell aa force-stop club.geekfun.sqlkit`
and launch it again. Check that the theme and connection profile persist.
The in-memory database itself starts empty on each new connection.

Connect to the saved profile, open a query tab and execute this statement
with Ctrl+Enter and again with the toolbar button.

```sql
SELECT sqlite_version() AS version, 84 / 2 AS result;
```

Both runs should return one row with a SQLite version and a result of 42.

If the process exits, inspect the device logs for N-API loader errors,
missing native dependencies or failures opening the sandbox database.
For a blank window, check that `pages/Index` mounts a Web component. If
ArkWeb loaded `tauri://localhost` but the workspace is blank, inspect
`ARKWEB-CONSOLE` in the app logs. An error reading `getItem` on null
indicates that DOM storage is unavailable.

## Acceptance checks

Use disposable accounts and synthetic data. Record the device family, OS and
SDK versions and the result of each check. Omit credentials and private logs.

- On a phone, follow the [mobile task navigation rules](../../DESIGN.md#mobile-task-navigation).
  Open a connection, edit a child form, open the keyboard and rotate the device.
  Confirm that Back closes one layer, that only unsaved edits require confirmation
  and that the parent retains focus, scroll position and input. Check the same
  task in a wide tablet window and confirm that a PC keeps desktop controls.
- Open Connections and Settings with a mouse and keyboard. Check light and
  dark themes at normal and compact window sizes. Confirm there is no
  desktop updater, Java driver management, MCP server or duplicate window controls.
- Check the [freeform window layout](https://developer.huawei.com/consumer/cn/doc/harmonyOS-guides/application-adaptation-freeform-window/)
  with the task pane both open and closed. Maximize, restore and resize.
  Verify that the system controls stay clear of every title bar action.
  Switch between light, dark and system appearance. Check the native window
  buttons and highlighted completion text against their backgrounds. A
  normal query workspace has one connection row and one query/action row.
  A narrow editor can wrap the actions without clipping the active target.
- In Connections, check that SSH Profiles appears above Saved Connections,
  including when there are no profiles. Filter each list independently.
  Scroll to the last row and verify the floating plus stays at the lower
  right, clear of the last connection card. Open New Connection with the
  plus and the desktop creation card. Check that the section headings
  have no extra add buttons. Open Tasks and verify that Settings still
  shows complete language names.
- Open a table with Tasks closed and then open. Switch through Data,
  Schema, Indexes, Foreign Keys and Triggers. Check that column headings
  start immediately below the view switches in metadata views. Return to
  Data with a pending filter, select a row, open the column menu and check
  that the page navigation buttons stay together.
- Test, save, connect and disconnect with PostgreSQL and MySQL. Verify TLS
  and rejected credentials. Repeat with a supported HTTP driver. Test a
  sandbox SQLite database and verify persistence after a cold start.
- Browse schemas and tables, run a query in Monaco, page results, cancel a
  long query and check an empty result. Change the active workspace during
  a request and verify the result stays with its original tab.
- Open one MySQL and one PostgreSQL editor. Put a distinct read-only marker
  in each, return to the first editor, and execute with Ctrl+Enter. Check
  the marker, server, database and history. Repeat for a selection and F6.
- Test dot and Ctrl+Space completion with aliases, joins, qualified tables,
  and same-named tables in different schemas. Refresh after adding or
  removing a column and check that the suggestions change.
- Run a script with multiple SELECTs including an empty result. Inspect
  every result, then run a single SELECT and filter a value containing
  an apostrophe. Confirm that the old plan and filters cannot replace it.
- Try a saved JDBC profile. Confirm it fails without Java detection, driver
  downloads or a child process. Confirm a native connection still works.
- Use the in-app form to register with consent. Check Community access,
  password login, email-code login and password reset. Verify the challenge
  and email delivery on the intended service before release. Confirm a
  failed challenge cannot create a session.
- Sign in with Ultimate. Check the account and expiration date, restart the
  app and refresh. Verify one desktop activation for the same PC and no
  mobile slots. With three computers already active, cancel replacement,
  then repeat and confirm a specific computer. Only that computer should
  lose access. After sign-out, restart and confirm the session stays closed.
- Restart offline with a saved PC session. Check that the cached plan alone
  cannot enable SSH. Reconnect and confirm access returns without another
  sign-in. Repeat with a revoked lease and confirm access stays closed.
- Connect to a disposable PostgreSQL server through SSH. Compare the host
  key before accepting, then test reconnection and tunnel recovery. With
  SELECT-only access, open an ER diagram and check both primary keys and
  foreign-key edges against the schema.
- In Data Studio Agent, select the same database with read-only permission.
  Ask for a row count. Check the tool call, target and returned rows against
  a direct SELECT. Verify denied actions and missing targets cannot run.
- After picker support lands, verify CSV and spreadsheet imports and
  exports, including denied access and cancellation.
- Exercise repeated queries, suspend and resume, network loss and recovery
  over a 30-minute session. Test tablet input separately before claiming it.

## Prepare an IAP sandbox device

Use a local physical device for [Huawei sandbox purchases](https://developer.huawei.com/consumer/cn/doc/harmonyos-faqs/iap-kit-faqs-0004/).
The PC emulator can test the workspace and desktop activation only.

1. Register the physical device and sign in with a Huawei sandbox test account.
   Enable sandbox testing for the matching app. Create a debug profile for
   this app, device and debug certificate. Keep all signing files outside Git.
2. Start the isolated test API on the host loopback interface, port 5174.
   Use test accounts and a separate database. Verify that it accepts only
   sandbox receipts and that test notifications reach the sandbox listener.
3. Set the numeric Huawei client ID as described in the
   [build instructions](../../src-tauri/ohos/README.md). Run
   `npm run ohos -- sandbox`. Sign the debug HAP with the matching debug
   profile and verify the signature and bundled client ID before installing.
4. Select the test device with `hdc -t "$target" rport tcp:5174 tcp:5174`
   and install the signed HAP. When the SDK fails to confirm the sandbox,
   the app must block checkout. Stop if the cashier lacks a sandbox indicator.
   If payment succeeds but the app reports a network error, check
   `hdc -t "$target" fport ls` for the reverse rule on that device. A USB
   reconnect can remove the rule while the host API remains healthy. Verify
   the target and isolated API before re-adding a missing rule. Reopen the
   app and restore the purchase. Confirm a single transaction and delivery
   acknowledgement before considering any new checkout.
5. Remove the forwarding rule after testing with
   `hdc -t "$target" fport rm tcp:5174 tcp:5174`.

## Accounts, workspace and Huawei subscriptions

Check PC/2in1, phone and tablet separately on signed builds. All three use
the same Huawei subscriptions. On PC, confirm that resizing, buying and restoring
preserve the desktop activation without creating a phone or tablet session.
Use the account menu, Settings and a gated feature to open the in-app plan.
Verify that no path offers web checkout or shows website prices. Reject a
revoked PC lease and confirm that an existing paid account cannot pay twice.

1. Use dedicated test accounts. Sign in, relaunch and sign out. Check that
   replacing a phone preserves the tablet session and desktop activations.
   Verify the server classification of each test model before testing sales.
2. Follow the [workspace checks](../encrypted-workspace.md). Test recovery
   code entry, pairing, local unlock after restart, locking, key rotation and
   the system document picker for encrypted backup import and export.
3. Use an authorized Huawei sandbox account and matching subscription products
   in mainland China. Compare currency, period and the displayed and numeric
   price against the current catalog. Test both terms, cancel the cashier and
   check that no charge or entitlement is recorded. A changed price must stop
   checkout before the cashier opens.
4. Complete a test purchase. Disconnect after authorization and reopen the
   app. Check unfinished orders, server verification, delivery confirmation
   and the refreshed Ultimate entitlement. Check for one renewal status and
   a **Manage subscription** action. A different account must not inherit
   the purchase. Cancel renewal and return to SqlKit. Check that automatic
   renewal is off and access continues through the displayed end date.
   Test expiration separately.
   In a renewed sandbox subscription, match the latest sandbox order to the
   verified renewal before requesting its refund in the device purchase history.
   Return to SqlKit without tapping Refresh. Verify that the cloud entitlement
   follows the store status, any earlier valid version lock remains clear and
   restoring the refunded order cannot reactivate it. Check signed notifications
   separately from order queries.
5. Buy on PC and sign in on a phone with the same GEEKFUN account. Repeat
   from a tablet to a fresh PC using another test account. Access must
   appear automatically after sign-in and any required desktop activation.
   At the desktop limit, replace a test device and verify the same access.
   Neither path should prompt for purchase recovery or open checkout.
   Verify one ledger entry per order and separate cloud and local expiry.
6. Sign in to DocKit with the same GEEKFUN account. Verify the same Ultimate
   expiry and shared device limit. Existing subscribers must not be offered
   another purchase. Repeat with a DocKit subscription and a fresh SqlKit PC
   session. For a standalone trial, check its end date, the no-charge notice
   and the single action to view plans. Check that the user can opt in to sync,
   make a backup and restore it during the trial. Verify that cloud access alone
   never confirms a purchase. After the last eligible period ends, verify that
   sync, backup and restore stop. A retained desktop release should still allow
   local work. Test a renewing store trial separately.
7. For a paid order with missing access, check automatic reconciliation
   first. Use **Restore purchases** under the plans or pending order only
   in the originating application and store. Block repeat checkout while
   confirmation is pending. Contact support if the store has no matching
   receipt. Keep proof, purchase tokens, account identifiers and private
   signing material out of reports.

A local HAP build and simulated store responses do not verify product
availability, real checkout or notification delivery.
