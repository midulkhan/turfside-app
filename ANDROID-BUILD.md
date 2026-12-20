# Build the TurfSides Android app (from the mnrkhn15 Expo account)

Use the branch `android-nephew-build`. It is the same app as `main`, set to the
`mnrkhn15` Expo project. `main` is set to another Expo account and will not build for you.

```bash
git clone -b android-nephew-build https://github.com/midulkhan/turfsides.git turfsides-android
cd turfsides-android
npm install
npx eas-cli@latest login
npx eas-cli@latest build -p android --profile production
```

- Log in as `mnrkhn15`.
- No new keys are needed. EAS uses the Android keystore already saved in that project.
  If it ever offers to make a new keystore, stop: Google Play would refuse the file.
- The Google Maps key also comes from that project: Environment variables > Production >
  `GOOGLE_MAPS_ANDROID_API_KEY`. Without it the map does not work.
- The version is already set: 1.0.1, version code 10.
- When it finishes, download the `.aab` and upload it to Play Console > Closed testing.
  This keystore is accepted only until 22 December 2026, 2:21 PM (Dhaka time).
