# AZi Android release signing

The Play Store AAB workflow is `.github/workflows/android-release-aab.yml`. It runs manually and does not run on ordinary pushes.

## Required GitHub Actions secrets

In the repository settings, open **Secrets and variables → Actions → New repository secret** and add:

- `AZI_ANDROID_KEYSTORE_BASE64`: the complete keystore file encoded as one Base64 string.
- `AZI_ANDROID_KEYSTORE_PASSWORD`: keystore password.
- `AZI_ANDROID_KEY_ALIAS`: key alias inside the keystore.
- `AZI_ANDROID_KEY_PASSWORD`: password for that key.

Never commit the keystore, passwords, or decoded key file. Keep a secure offline backup of the original keystore. Losing the signing key can prevent updates to the same Play app, depending on the Play App Signing setup.

## Create and encode a keystore locally

Run these commands on a trusted computer. Choose your own strong passwords; do not send them in chat or put them in source files.

```bash
keytool -genkeypair -v -keystore azi-upload-key.jks -keyalg RSA -keysize 2048 -validity 10000 -alias azi-upload
base64 -w 0 azi-upload-key.jks
```

Copy only the Base64 output into the `AZI_ANDROID_KEYSTORE_BASE64` secret. Add the three password/alias values as their respective secrets. Store the original `azi-upload-key.jks` and its passwords in a secure backup.

## Build

After all four secrets are saved, open **Actions → Build AZi Android Play Store AAB → Run workflow**. The signed `app-release.aab` will appear as the `AZi-Android-Play-Store-AAB` artifact if the workflow succeeds.

The workflow intentionally fails before building if any signing secret is missing. The current Android application ID is `app.azi.mobile`; do not change it after publishing the app.
