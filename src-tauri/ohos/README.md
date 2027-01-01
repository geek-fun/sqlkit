# HarmonyOS PC

The experimental ARM64 target uses SQLKit's desktop workspace on HarmonyOS PCs.
The [ArkTS entry ability](app/entry/src/main/ets/entryability/EntryAbility.ets)
loads `libsqlkit_lib.so` through N-API. Tauri serves the embedded Vue build to
ArkWeb and handles requests in the shared Rust backend.

## Build from the repository root

Install Node.js, Rust, CMake and DevEco Studio with the HarmonyOS 26 SDK.
On macOS the script looks in the standard DevEco Studio application bundle.
For another installation, set `OHOS_HOME` to the SDK directory. The HAP build
uses the adjacent DevEco tools or `ohpm` and `hvigorw` on the path. For a
separate native toolchain, set `OHOS_NDK_HOME` to the directory containing
`native/llvm` and `native/sysroot`.

```sh
npm ci
rustup target add aarch64-unknown-linux-ohos
npm run ohos -- hap
```

- `npm run ohos -- hap` builds the frontend and native library, stages the
  ARM64 library and shared icon, runs OHPM and assembles a debug HAP in
  `app/entry/build/default/outputs/default/`. The default output is unsigned.
  See [device testing](../../docs/harmony/device-testing.md) for installation.
- `npm run ohos -- sandbox` builds a debug HAP for Huawei IAP testing. It uses
  a local test API over HDC, separate session aliases and a mandatory sandbox
  check before each store operation. The ordinary debug HAP blocks checkout.
- `npm run ohos -- app` stages the production backend and assembles the release
  APP. It does not upload the package. Both this mode and `sandbox` require
  `SQLKIT_HUAWEI_CLIENT_ID` or a local `~/.ohos/config/sqlkit/client-id` file.
  Use the decimal client ID as text. Never put a client secret in the app.
  Rebuild with the matching mode when switching environments in DevEco Studio.
- `npm run ohos` checks the shared Rust library for the OHOS target. It does
  not require a running Vite server or an existing frontend build.
- `npm run ohos -- build` builds the Vue workspace in this directory's
  `dist/`, then links the release library with Tauri's custom protocol.
  The default output is `target/aarch64-unknown-linux-ohos/release/libsqlkit_lib.so`
  relative to this directory.
- `npm run ohos -- lock` refreshes the OHOS lockfile after dependency changes.
  Review the resolved Git revisions and rerun the check and HAP build.

## ArkTS host

After the first HAP build, open [app](app) in DevEco Studio for ArkTS changes.
Rerun the npm command after a change to Vue, Rust or application metadata.
The script derives the bundle name from Tauri and the version from
`package.json`. The last two digits of the HarmonyOS version code identify a
build of the same release. For example, 1.1.0 starts at 1010001. Increment
`SQLKIT_OHOS_BUILD` (1–99, default 1) when replacing a package for that version.
The build separates the white SqlKit mark from the blue gradient in the
1024 × 1024 master artwork and stages both launcher layers in AppScope.
The main module targets ARM64 `2in1`, phone and tablet devices and requests internet access.

The entry ability waits for native initialization before loading
[the workspace page](app/entry/src/main/ets/pages/Index.ets). The pinned
`@ohos-rs/ability` creates the Web component internally and has no option
for DOM storage. The [entry build script](app/entry/hvigorfile.ts) enables
it on the workspace Web component in the local OHPM installation. This
keeps language and theme preferences available at startup. When upgrading
the ability, check whether it supports this setting directly and repeat
the [cold start and SQLite smoke test](../../docs/harmony/device-testing.md#smoke-test).

The first build copies [the build profile](app/build-profile.template.json5)
to the ignored `app/build-profile.json5`. DevEco can store machine-specific
signing settings there. Subsequent builds preserve that file. Apply template
updates to an existing local profile manually. Keep certificates, keys and
provisioning profiles outside the repository.

## How the build stays separate

[The build script](../../scripts/ohos.mjs) derives the local Cargo manifest
from the shared package, dependencies and features in [Cargo.toml](../Cargo.toml)
and adds [runtime.toml](runtime.toml). Put OHOS-only dependencies in that file.
The generated Tauri configuration inherits the main app identifier, version
source and content security policy. Its local main window has a separate
[capability](capabilities/main.json). Edit the source files, since the script
regenerates both manifests.

The OHOS runtime uses a pinned Tauri fork and its matching build helper.
The local lockfile pins the transitive Wry, Tao and ability dependencies.
Desktop, Android and iOS continue to resolve through the parent manifest and
lockfile. No manual patching of the main app is needed.

The fork sets `cfg(mobile)` for OHOS. The native account plugin is specific
to Android and iOS. On the frontend, `isMobile` selects touch interactions,
while `hasDesktopShell` controls desktop plugins and window actions. OHOS
uses neither. ArkWeb can report Linux, so the build target takes precedence
and the user agent supplies a fallback.

Native and HTTP database drivers share the main connection code. Java-backed
engines are omitted from the picker. JDBC preparation and process launch
reject requests before provisioning a JVM or starting Java. The desktop
updater, MCP server, tray, native menus and manual window controls are off.
System file picking and native clipboard integration still require host support.

## Accounts on HarmonyOS PC

The PC host uses the shared in-app email form for password and email-code
login, registration with consent, and password reset requests. The native
command attaches a desktop identity. A PC uses one of the account's three
desktop activations. It does not use a phone or tablet slot. If all slots
are taken, sign-in stays pending until the user confirms a replacement.

The verification frame accepts only the configured verification page. The
app sends credentials through the native account command. No desktop
browser callback or third-party identity provider is required. Asset Store
holds the refresh token and account summary while the device is unlocked.
A cold start requires an online lease exchange before restoring paid access.
The cached plan has no account binding and cannot confirm a session. If the
exchange fails offline, the app keeps the lease and retries on reconnect or
when the window regains focus. A rejected lease is removed. Sign-out clears
the saved session. Test account access with an existing subscription before
claiming paid features in a listing.

Huawei subscriptions share one IAP Kit flow across PC, phone and tablet.
The PC exchanges its desktop lease for billing access. Handheld devices use
the mobile session vault. Purchases, recovery and subscription management stay
in the Huawei flow. Never offer web checkout from a HarmonyOS upgrade action.

See the [device test plan](../../docs/harmony/device-testing.md) and
[AppGallery preparation checklist](../../docs/harmony/appgallery.md).
