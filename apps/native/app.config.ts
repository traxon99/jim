import type { ExpoConfig } from "expo/config";

/**
 * What an EAS build bakes in, checked before it spends half an hour building
 * an app that can't open. Local builds point at the dev stack.
 */
if (process.env.EAS_BUILD === "true") {
  for (const name of ["EXPO_PUBLIC_JIM_URL", "EXPO_PUBLIC_SUPABASE_URL"]) {
    if (!process.env[name]?.startsWith("https://"))
      throw new Error(`${name} must be an https address in the EAS environment (docs/NATIVE.md)`);
  }
  if (!process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY)
    throw new Error("EXPO_PUBLIC_SUPABASE_ANON_KEY isn't set in the EAS environment");
}

/** Sent to Jim's server for the app to work, tied to the account, never used for tracking. */
const collected = (type: string) => ({
  NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`,
  NSPrivacyCollectedDataTypeLinked: true,
  NSPrivacyCollectedDataTypeTracking: false,
  NSPrivacyCollectedDataTypePurposes: ["NSPrivacyCollectedDataTypePurposeAppFunctionality"],
});

const config: ExpoConfig = {
  name: "Jim",
  slug: "jim",
  scheme: "jim",
  version: "0.1.0",
  platforms: ["ios"],
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  icon: "./assets/icon.png",
  ios: {
    bundleIdentifier: "com.jacksonyanek.jim",
    buildNumber: "1",
    supportsTablet: false,
    // Only iOS's own HTTPS and Keychain, so Apple's export questions don't apply.
    config: { usesNonExemptEncryption: false },
    // Must match the App Store's privacy answers and the web app's /privacy page.
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyCollectedDataTypes: [
        collected("EmailAddress"),
        collected("UserID"),
        collected("Health"),
        collected("Fitness"),
        collected("OtherUserContent"),
      ],
    },
    entitlements: {
      // Shared with the widgets, Live Activity and Watch app; also in SharedFiles.swift.
      "com.apple.security.application-groups": ["group.com.jacksonyanek.jim"],
    },
  },
  plugins: [
    // Alerts are scheduled on the phone, so no push entitlement.
    ["expo-notifications", { enableRemoteNotifications: false }],
    "expo-router",
    // No Face ID prompt anywhere, so no permission text for it.
    ["expo-secure-store", { faceIDPermission: false }],
    "expo-sqlite",
    [
      "expo-splash-screen",
      {
        image: "./assets/splash.png",
        imageWidth: 96,
        backgroundColor: "#f2f2f7",
        dark: { image: "./assets/splash.png", backgroundColor: "#0a0a0a" },
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
};

export default config;
