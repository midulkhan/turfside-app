// Android only, written into the generated android/ project:
// 1. The phone's own pop-ups (Alert) in the app's colours: rounded card, lime buttons, no capitals.
// 2. Tablets turn any way up, like the iPad. Phones stay upright. (Android 16 does this by itself;
//    older versions would hold a tablet upright because of "orientation": "portrait".)
const { AndroidConfig, withAndroidStyles, withDangerousMod, withMainActivity } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const colors = (bg, text, action) => `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <color name="ts_alert_bg">${bg}</color>
  <color name="ts_alert_text">${text}</color>
  <color name="ts_alert_action">${action}</color>
</resources>
`;
const button = (name, parent) => `  <style name="${name}" parent="${parent}">
    <item name="android:textAllCaps">false</item>
    <item name="textAllCaps">false</item>
    <item name="android:textSize">15sp</item>
    <item name="android:letterSpacing">0</item>
    <item name="android:textColor">@color/ts_alert_action</item>
  </style>
`;
const FILES = {
  // the same card, text and lime as src/ui/theme.tsx
  'values/ts_alert_colors.xml': colors('#ffffff', '#12171a', '#4e6b00'),
  'values-night/ts_alert_colors.xml': colors('#161c1e', '#f2f4f1', '#ddf85c'),
  'drawable/ts_alert_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<inset xmlns:android="http://schemas.android.com/apk/res/android" android:insetLeft="16dp" android:insetTop="16dp" android:insetRight="16dp" android:insetBottom="16dp">
  <shape android:shape="rectangle">
    <corners android:radius="24dp" />
    <solid android:color="@color/ts_alert_bg" />
    <padding android:left="4dp" android:top="6dp" android:right="4dp" android:bottom="6dp" />
  </shape>
</inset>
`,
  'values/ts_alert.xml': `<?xml version="1.0" encoding="utf-8"?>
<resources>
${button('TsAlertButton', 'Widget.AppCompat.Button.ButtonBar.AlertDialog')}  <style name="TsAlert" parent="Theme.AppCompat.DayNight.Dialog.Alert">
    <item name="android:windowBackground">@drawable/ts_alert_bg</item>
    <item name="colorAccent">@color/ts_alert_action</item>
    <item name="android:textColorPrimary">@color/ts_alert_text</item>
    <item name="textColorAlertDialogListItem">@color/ts_alert_text</item>
    <item name="buttonBarPositiveButtonStyle">@style/TsAlertButton</item>
    <item name="buttonBarNegativeButtonStyle">@style/TsAlertButton</item>
    <item name="buttonBarNeutralButtonStyle">@style/TsAlertButton</item>
  </style>
</resources>
`,
};

const TURN = `
    // Tablets turn any way up; phones stay upright.
    if (resources.configuration.smallestScreenWidthDp >= 600) {
      requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_FULL_USER
    }`;

module.exports = function withAndroidLook(config) {
  config = withDangerousMod(config, [
    'android',
    (c) => {
      const res = path.join(c.modRequest.platformProjectRoot, 'app/src/main/res');
      for (const [file, text] of Object.entries(FILES)) {
        fs.mkdirSync(path.dirname(path.join(res, file)), { recursive: true });
        fs.writeFileSync(path.join(res, file), text);
      }
      return c;
    },
  ]);
  config = withAndroidStyles(config, (c) => {
    c.modResults = AndroidConfig.Styles.assignStylesValue(c.modResults, {
      add: true,
      parent: AndroidConfig.Styles.getAppThemeGroup(),
      name: 'alertDialogTheme',
      value: '@style/TsAlert',
    });
    return c;
  });
  return withMainActivity(config, (c) => {
    const src = c.modResults.contents;
    if (src.includes('SCREEN_ORIENTATION_FULL_USER')) return c;
    const out = src.replace(/super\.onCreate\([^)]*\)/, (m) => m + TURN);
    if (out === src) throw new Error('with-android-look: onCreate not found in MainActivity');
    c.modResults.contents = out;
    return c;
  });
};
