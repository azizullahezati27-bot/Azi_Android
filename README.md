# AZi Android

Independent Android application repository for the main AZi platform.

- Android application ID: `app.azi.mobile`
- App name: `AZi`
- Native packaging: Capacitor 7
- Web application: bundled locally in `www/index.html`
- Build output: GitHub Actions debug APK artifact

## Build locally

```bash
npm install
npx cap add android
npx cap sync android
cd android
./gradlew assembleDebug
```

The APK is created at `android/app/build/outputs/apk/debug/app-debug.apk`.

## Automated build

Open the Actions tab and run **Build AZi Android APK**, or push a change to `www/**`, `package.json`, or `capacitor.config.json`.

This repository packages the main AZi application only. AZi Messenger and AZi VPN remain separate projects. The app bundle is copied from the main AZi website source; backend services still require internet access.

## Release signing

The workflow produces a debug APK for testing. A Play Store release requires a protected Android signing key and a separate signed AAB workflow. Never commit signing keys or passwords.
