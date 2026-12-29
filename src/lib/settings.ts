/** Mirrors the backend allowlist; the backend rejects anything else. */
export const SETTINGS_PAGES: Record<string, string> = {
  wifi: 'Wi-Fi', bluetooth: 'Bluetooth', display: 'Display', sound: 'Sound',
  notifications: 'Notifications', power: 'Power & sleep', nightlight: 'Night light',
  apps: 'Installed apps', startup: 'Startup apps', storage: 'Storage',
}
