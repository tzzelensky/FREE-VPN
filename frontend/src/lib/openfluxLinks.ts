export const OPENFLUX_CLIENT_VERSION =
  String(import.meta.env.VITE_OPENFLUX_VERSION ?? "").trim() || "v1.3.1";

export const OPENFLUX_APP_LINKS = {
  androidApk:
    String(import.meta.env.VITE_OPENFLUX_ANDROID_APK_URL ?? "").trim() ||
    "https://github.com/damnurmum/OpenFlux-Android/releases/latest",
  androidMain:
    String(import.meta.env.VITE_OPENFLUX_ANDROID_MAIN_URL ?? "").trim() ||
    "https://github.com/p1neappleXpress/OpenFluxAndroid/releases/latest",
  iosTestFlight:
    String(import.meta.env.VITE_OPENFLUX_IOS_TESTFLIGHT_URL ?? "").trim() ||
    "https://testflight.apple.com/join/BwnAcdus",
  desktop:
    String(import.meta.env.VITE_OPENFLUX_DESKTOP_URL ?? "").trim() ||
    "https://github.com/p1neappleXpress/OpenFluxDesktop/releases/latest",
} as const;
