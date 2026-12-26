// APK and OTA builds must select the same variant. Other profiles keep app.json unchanged.
module.exports = ({ config }) => {
  if (process.env.CEDISMART_VARIANT !== 'beta') return config;
  return {
    ...config,
    name: 'CediSmart Beta',
    android: {
      ...config.android,
      package: 'com.cedismart.app.beta',
      blockedPermissions: ['android.permission.RECEIVE_SMS', 'android.permission.REQUEST_INSTALL_PACKAGES'],
    },
    updates: {
      ...config.updates,
      requestHeaders: { 'expo-channel-name': 'ai-beta' },
    },
    // The regular app remains the only receiver for wallet transactions on this phone.
    plugins: config.plugins.filter(plugin => plugin !== './plugins/withAndroidSmsReceiver'),
  };
};
