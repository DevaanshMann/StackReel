const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

module.exports = function withLegacyLibrarySave(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = AndroidConfig.Manifest.ensureToolsAvailable(mod.modResults);
    const write = "android.permission.WRITE_EXTERNAL_STORAGE";
    AndroidConfig.Permissions.removePermissions(manifest, [write]);
    // Expo copies to public storage through Android 10 and inserts into MediaStore on Android 11+.
    manifest.manifest["uses-permission"].push({
      $: { "android:name": write, "android:maxSdkVersion": "29", "tools:node": "replace" },
    });
    return mod;
  });
};
