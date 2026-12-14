const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Declares the camera as an *optional* hardware feature.
 *
 * Android treats `android.permission.CAMERA` as an implicit requirement for
 * `android.hardware.camera`, which makes Play hide the app from devices without
 * a camera. The Flutter manifest declares both features with
 * `android:required="false"`; Expo has no config field for that, so this plugin
 * adds the same two entries at prebuild time.
 */
module.exports = function withCameraOptional(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    manifest['uses-feature'] = manifest['uses-feature'] ?? [];

    const wanted = [
      { name: 'android.hardware.camera', required: 'false' },
      { name: 'android.hardware.camera.autofocus', required: 'false' },
    ];

    for (const feature of wanted) {
      const exists = manifest['uses-feature'].some(
        (entry) => entry?.$?.['android:name'] === feature.name,
      );
      if (!exists) {
        manifest['uses-feature'].push({
          $: { 'android:name': feature.name, 'android:required': feature.required },
        });
      }
    }

    return config;
  });
};
