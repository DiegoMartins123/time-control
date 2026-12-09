import type { CapacitorConfig } from '@capacitor/cli';

// Empacotamento Android nativo (notificações locais confiáveis via AlarmManager).
const config: CapacitorConfig = {
  appId: 'app.timecontrol.personal',
  appName: 'TIME CONTROL',
  webDir: 'dist',
  backgroundColor: '#080B12',
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_icon_config_sample',
      iconColor: '#147DFF',
    },
  },
};

export default config;
