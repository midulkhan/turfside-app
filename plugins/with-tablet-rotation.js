// Android only, written into the generated android/ project: tablets turn any way up, like the iPad.
// Phones stay upright. (Android 16 does this by itself; older versions would hold a tablet upright
// because of "orientation": "portrait".)
const { withMainActivity } = require('expo/config-plugins');

const TURN = `
    // Tablets turn any way up; phones stay upright.
    if (resources.configuration.smallestScreenWidthDp >= 600) {
      requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_FULL_USER
    }`;

module.exports = function withTabletRotation(config) {
  return withMainActivity(config, (c) => {
    const src = c.modResults.contents;
    if (src.includes('SCREEN_ORIENTATION_FULL_USER')) return c;
    const out = src.replace(/super\.onCreate\([^)]*\)/, (m) => m + TURN);
    if (out === src) throw new Error('with-tablet-rotation: onCreate not found in MainActivity');
    c.modResults.contents = out;
    return c;
  });
};
