# BarFlow mobile app (Android)

The BarFlow app for Android phones. It packages the website in [`../frontend`](../frontend)
with [Capacitor](https://capacitorjs.com), so every screen, role and feature works exactly
like the website. Changes to the website reach the app the next time you build it.

```
mobile/
  app-config.json        Optional backend and website addresses for the app (see below)
  capacitor.config.json  App name (BarFlow) and ID (com.barflow.app)
  scripts/               Build helpers
  android/               The Android Studio project (makes the APK)
  www/                   The website build copied into the app (generated, not in git)
```

## What you need

- Node.js 22 or newer
- Android Studio (it includes the Android SDK and Java)
- `npm install` run once in both `frontend/` and `mobile/`

## Where the app finds the backend

The mobile app requires a backend HTTPS URL with a certificate trusted by Android. It does
not use an HTTP address on the local network: that would expose login credentials and API
traffic to other devices on the network. For local testing, use a trusted HTTPS reverse
proxy/tunnel. Do not use a self-signed certificate or ship a build that disables certificate
validation.

## Settings: `app-config.json`

Set `apiUrl` to the backend's HTTPS URL before building. `publicWebsiteUrl` should be the
public website's HTTPS URL if the app creates customer QR codes or payment links.

| Key | What it is |
| --- | --- |
| `apiUrl` | Required. The backend HTTPS URL, for example `https://api.example.com`. HTTP and self-signed/untrusted certificates are not accepted. |
| `publicWebsiteUrl` | The public website HTTPS URL that customer QR codes and payment links printed from the app point to. |

The Android app disables cleartext HTTP traffic. Configure a TLS certificate for the backend
hostname and use a certificate chain trusted by Android before building.

## Install on your phone in one step

Connect the phone with a USB cable (USB debugging on, "Allow" tapped on the phone), then:

```bash
cd mobile
npm run phone
```

It checks the phone is connected, builds the app, installs it on the phone and opens it.
If no phone is found, it says what to turn on.

## Build an APK to install on a phone

```bash
cd mobile
npm run apk
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. Copy it to the
phone and open it (Android asks you to allow installing apps from that source).

## After changing the website

Run `npm run apk` again. It rebuilds the website for the app, copies it in and builds a new
APK. `npm run build` does the first two steps only (useful before opening Android Studio).

## Open in Android Studio

```bash
npm run build
npm run open
```

From Android Studio you can run the app on an emulator or a phone connected with USB.

## Publish on Google Play

In Android Studio: **Build → Generate Signed App Bundle / APK → Android App Bundle**, create
an upload key (keep it safe: every future update must be signed with it), then upload the
`.aab` file in the Google Play Console. Raise `versionCode` and `versionName` in
`android/app/build.gradle` for every release.

## How website features work in the app

The website code detects the app (`frontend/src/config/nativeApp.js`) and hands these
features to Android (`android/app/src/main/java/com/barflow/app/BarFlowNativePlugin.java`):

- **Print** buttons (receipts, reports, QR codes) open Android's print dialog, which can
  print to a connected printer or save as PDF.
- **Downloads** (PDF, Excel, CSV, receipts) are saved to the phone's **Downloads** folder and
  opened.
- **Links that open a new tab** open inside the app; links to other websites open the phone's browser.

In a normal browser none of this runs, so the website is unchanged.

## App lock

Before the app shows anything, Android asks for the phone's own unlock: fingerprint or
face, or the phone PIN, pattern or password (`android/app/src/main/java/com/barflow/app/AppLock.java`).
It asks only when the app has been away for **30 minutes or more**: left with Home, another app,
recent apps or screen off, or closed and opened again. Coming back sooner opens the app straight
away. After the phone restarts it always asks. While away, the app is covered in the recent-apps
screen, and while locked, Back leaves the app. Phones without a screen lock open normally.

The phone's back button goes to the previous page, like the Back button at the top of the app;
on the home page it puts the app in the background.
