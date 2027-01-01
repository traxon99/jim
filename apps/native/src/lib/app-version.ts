import Constants from "expo-constants";

/** "0.1.0 (12)". The build number is the installed app's own: EAS counts it up, not app.config.ts. */
export const APP_VERSION = `${Constants.expoConfig?.version ?? "0"} (${
  Constants.platform?.ios?.buildNumber ?? "0"
})`;
