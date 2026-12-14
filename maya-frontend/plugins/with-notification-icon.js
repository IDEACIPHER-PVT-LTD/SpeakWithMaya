// Android notification small icon: Maya's silhouette (long hair, face showing, shoulders).
// Android draws this icon from its alpha channel only, so it is a single white shape.
// Writes @drawable/notification_icon and @color/notification_icon_color; the
// @react-native-firebase/messaging plugin points the FCM manifest meta-data at both
// (see its android.notificationIcon / notificationColor props in app.json).
const fs = require('fs');
const path = require('path');
const { withAndroidColors, withDangerousMod, AndroidConfig } = require('@expo/config-plugins');

// 24x24 viewport. Hair (with the face and neck cut out), then shoulders.
const MAYA_PATH =
  'M12,2 C7.9,2 5.8,5 5.8,8.8 L5.8,12.4 C5.8,13.6 5.1,14.4 4.8,15.4 C4.6,16.2 5.1,16.8 5.9,16.8 L9.4,16.8 ' +
  'L10.4,14.6 C9.4,13.6 8.7,11.8 8.7,9.8 C8.7,7.4 10.1,5.8 12,5.8 C13.9,5.8 15.3,7.4 15.3,9.8 ' +
  'C15.3,11.8 14.6,13.6 13.6,14.6 L14.6,16.8 L18.1,16.8 C18.9,16.8 19.4,16.2 19.2,15.4 ' +
  'C18.9,14.4 18.2,13.6 18.2,12.4 L18.2,8.8 C18.2,5 16.1,2 12,2 Z ' +
  'M3.8,22 C3.8,19.4 6,17.6 8.6,17.6 L15.4,17.6 C18,17.6 20.2,19.4 20.2,22 Z';

const VECTOR_XML = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#FFFFFFFF"
      android:fillType="evenOdd"
      android:pathData="${MAYA_PATH}" />
</vector>
`;

const withNotificationIcon = (config, { color = '#235EEA' } = {}) => {
  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const dir = path.join(cfg.modRequest.platformProjectRoot, 'app/src/main/res/drawable');
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(path.join(dir, 'notification_icon.xml'), VECTOR_XML);
      return cfg;
    },
  ]);
  return withAndroidColors(config, (cfg) => {
    cfg.modResults = AndroidConfig.Colors.assignColorValue(cfg.modResults, {
      name: 'notification_icon_color',
      value: color,
    });
    return cfg;
  });
};

module.exports = withNotificationIcon;
module.exports.MAYA_PATH = MAYA_PATH;
