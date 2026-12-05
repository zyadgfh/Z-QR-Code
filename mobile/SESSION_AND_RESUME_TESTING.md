# Mobile session and resume checks

The shared login screen offers an opt-in **Stay signed in on this device** for
both mobile editions. It stores the authenticated session in platform secure
storage, not the password or the MFA challenge. Without the option, the session
is held only in memory until the process ends. Signing out removes the saved
session. Changing the API server also clears it. Existing sessions from older
versions without a server binding are discarded once, requiring a new login.
Server-side token expiry and revocation still apply.

Run `flutter pub get`, `flutter analyze`, and `flutter test` in `mobile/`. Then
check release builds on representative Android and iOS devices, including a
low-end Android device and both light and dark system themes:

1. Sign in as a merchant and platform admin with the option off; kill and restart
   the process and verify login is required. Repeat with it on, verify restoration,
   then sign out and confirm the next launch requires login.
2. Exercise both the MFA challenge and mandatory setup, including killing the app
   before verification. No incomplete session should be restored. Complete MFA and
   repeat with the option on and off.
3. Switch the API server after signing in and verify no old session is reused.
4. Background and resume the app repeatedly, both during and after network requests;
   verify the admin and order screens refresh, notification registration still works,
   and no black screen appears. Repeat under poor connectivity, with device rotation
   and the system dark theme enabled.
5. Profile a release build using Flutter DevTools frame charts and Android logcat or
   Xcode device logs. Record device model, OS, logs, and reproduction steps if a
   black frame or jank persists; these changes alone do not establish its root cause.

## iOS project preparation

The QR scanner plugin requires iOS 15.5 or later. After installing Flutter and
CocoaPods, run `bash scripts/prepare-ios-project.sh` from `mobile/` to generate
the Xcode project and align its deployment target with the Podfile. Older iOS
versions are not supported by this configuration.

## Automated simulator coverage

`integration_test/auth_session_test.dart` drives the shared login UI using a
fake authentication service and the device's real secure-storage plugin. It
checks opt-in and opt-out persistence, logout, server changes, MFA challenge
failure/success, and mandatory MFA setup. CI runs it for both Android debug
flavors and on an iOS simulator. The tests clear the test app's secure storage;
run them only in an isolated test installation, never on an app containing real
data. These tests do not verify the production auth service or force-stop the
process. The separate Android smoke test exercises release APK launch/resume;
it does not authenticate. Neither is a physical-device performance test.
