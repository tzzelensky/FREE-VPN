export const OPENFLUX_NODE_VERSION =
  String(process.env.OPENFLUX_NODE_VERSION ?? "").trim() || "node-v1.3.1";

export const OPENFLUX_SCRIPT_URL =
  String(process.env.OPENFLUX_SCRIPT_URL ?? "").trim() ||
  "https://raw.githubusercontent.com/p1neappleXpress/OpenFlux/main/deploy/node-install.sh";

export const OPENFLUX_PATHS = {
  BIN_DIR: "/opt/openflux-node/bin",
  CONF_ROOT: "/etc/openflux-node",
  STATE_ROOT: "/var/lib/openflux-node",
  UNIT_FILE: "/etc/systemd/system/openflux-node@.service",
  INSTALL_SCRIPT: "/opt/openflux-node/node-install.sh",
} as const;

export const OPENFLUX_APP_LINKS = {
  androidApk:
    String(process.env.OPENFLUX_ANDROID_APK_URL ?? "").trim() ||
    "https://github.com/damnurmum/OpenFlux-Android/releases/latest",
  androidMain:
    String(process.env.OPENFLUX_ANDROID_MAIN_URL ?? "").trim() ||
    "https://github.com/p1neappleXpress/OpenFluxAndroid/releases/latest",
  iosTestFlight:
    String(process.env.OPENFLUX_IOS_TESTFLIGHT_URL ?? "").trim() ||
    "https://testflight.apple.com/join/BwnAcdus",
  desktop:
    String(process.env.OPENFLUX_DESKTOP_URL ?? "").trim() ||
    "https://github.com/p1neappleXpress/OpenFluxDesktop/releases/latest",
} as const;

export const OPENFLUX_DEFAULT_DIRECT_PORT = 4490;
export const OPENFLUX_DEFAULT_CARRIER = "cupsonline" as const;
export const OPENFLUX_LINK_PREFIX = "openflux://v1/";
