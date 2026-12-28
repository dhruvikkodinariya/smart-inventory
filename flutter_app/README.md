# StockSense Flutter App (`flutter_app/`)

Cross-platform Flutter client for **StockSense — Smart Inventory**, targeting **Android, iOS, Windows, macOS, Linux, and Web**.

## Prerequisites
1. Install the **Flutter SDK** (`>= 3.3.0`) and add `flutter/bin` to your system `PATH`.
2. For Android builds, install **Android Studio** + Android SDK.
3. For Windows desktop builds, install **Visual Studio (Desktop development with C++)**.

## Run & Build
```bash
cd flutter_app
flutter pub get

# Run on Windows PC / Laptop
flutter run -d windows

# Run on Android phone / emulator
flutter run -d android

# Build release Android APK
flutter build apk --release

# Build release Windows Desktop app
flutter build windows --release
```

## Security Notes
- Uses the StockSense REST API (`https://stocksense-smart-inventory.netlify.app/api`) + Firebase Auth tokens stored encrypted via `flutter_secure_storage` (Android Keystore, iOS Keychain, Windows Credential Manager).
- Never embeds Firebase Admin Service Account keys in client builds.
