# Mobile account checks

The avatar menu and settings open the same in-app account sheet. Local workflows remain available when signed out. Login and registration use the native session bridge. The web view receives a local session reference. Desktop authentication is unchanged.

## Build configuration

- Use a signed device build for login. Simulator hardware identifiers are unsuitable for device verification.
- The iOS target needs `SystemConfiguration.framework` for native device information. If you already generated the Xcode project, check its framework list. Tauri can keep an older `project.yml` during initialization. Preserve any local signing settings before regenerating it.
- Serve the verification document from the configured HTTPS Console origin with the widget site key and matching frame policy. The frame accepts a message port and the requested action from the packaged app origin. It receives no email, password or session credential. Check both login and registration with the real widget.
- In Xcode, enable Sign in with Apple on the app identifier and target, regenerate the provisioning profile and check the signed entitlement `com.apple.developer.applesignin` contains `Default`. Only then set the Boolean `GEEKFUNAppleSignIn` in the target Info.plist to true. The configured audience must match the installed bundle identifier.
- For Google on iOS, add the reversed iOS OAuth client ID to `CFBundleURLTypes` under `CFBundleURLSchemes`. Google login requires an enabled Apple option on iOS. For Android, register the application ID and signing certificate with Google, configure the server audience for Credential Manager and verify the device model classification.
- Keep signing secrets and provider private keys out of both apps. Recheck provider availability after changing the signing identity or distribution channel.

## Legal documents

Settings → General → About and the mobile account sheet use the same two actions.
The client passes a document identifier and the effective UI locale to
[`open_legal_document`](../src-tauri/src/legal.rs). The native command chooses
Chinese for Simplified and Traditional Chinese and English for other languages.
The webview cannot supply a destination URL through this command.

Before distribution, verify that each of the four links serves its complete
localized SqlKit article without sign-in, scripts or redirects. Test both links
before registration and after sign-in. Change the UI language and open the
other document without restarting. Returning from the browser must preserve
the form, including an unchecked consent box.

## Account management

Open the existing account sheet from the avatar or settings. The signed-in view uses the current account and entitlement stores. It reloads the server profile after device changes and discards the view when the login changes.

- Verify the current account before a sensitive operation. Linking also requires a fresh credential from the new provider. Only configured providers can be used for verification. A revoked Apple authorization cannot serve as a fallback when removing another method.
- Verify a new email address with the separate six-digit code within ten minutes. Setting an initial password requires a verified, reachable address. Changes to a sign-in method require a new login on all devices.
- The signed-in account survives a merge. Authenticate the second account independently. Review both masked contacts, sign-in methods, devices and billing history. Only eligible linked identities move. A blocked preview cannot be confirmed. Explicit confirmation is required within three minutes. Closing an eligible preview requests cancellation.
- The native bridge keeps server challenges in memory and binds their short-lived references to the current login. Do not log request bodies or persist the form, passwords or preview in the web view.

### Device checks

The phone and tablet slots are shared across apps that identify the same device. Check with two apps on a single device and one on a second device. Verify that the current device is marked and cannot be selected for remote sign-out.

1. Sign out a selected remote phone or tablet and check that every app on that device loses access. Local files remain.
2. Sign out all other devices. Check that apps on this device stay signed in, other mobile, web and desktop sessions end, and the desktop activation count is unchanged.
3. Deactivate a computer separately. Check that the seat is released, its session cannot renew and the current mobile login stays active. Previously cached offline access can last until the next check.
4. Replace a device after opening the list, then submit the old selection. The replacement must remain active. Return to the refreshed list and verify again.
5. Retry a wrong email code. Cancel a provider sheet and a merge preview. Test a conflicting sign-in method, a paid second account and a changed preview. Confirm that no blocked operation signs the user out or transfers ownership.

## Acceptance

Exercise both form modes with the keyboard open on phone and tablet. Check expired email codes, password recovery, verification failure and retry. Confirm that an interrupted provider sheet leaves the user signed out, an existing identity conflict requires authentication and first use requires consent. Test Apple private email, the Google redirect and cold start. Verify replacement of a device of the same class leaves the other class active. Sign out offline and relaunch.

Use disposable accounts for deletion. Verify the impact message, reauthentication, cancellation and final removal across devices. Store subscription renewal is managed separately. Verify purchases, restoration and account linking independently before distributing a build.
