import { SessionProvider, useSession } from "@/lib/auth/session";
import { startExtensions } from "@/lib/extensions";
import { useColors } from "@/lib/theme";
import { type NativeStackNavigationOptions, Stack, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect } from "react";

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  useEffect(startExtensions, []);
  return (
    <SessionProvider>
      <Screens />
    </SessionProvider>
  );
}

/** Launch goes straight to the right one: no slide from a blank page, nothing behind to swipe to. */
const ROOT = { animation: "none", gestureEnabled: false } as const;

function Screens() {
  const { account } = useSession();
  const colors = useColors();
  const router = useRouter();
  const ready = account !== undefined;
  const sheet: NativeStackNavigationOptions = {
    presentation: "modal",
    headerShown: true,
    headerTintColor: colors.foreground,
    unstable_headerLeftItems: () => [
      {
        type: "button",
        label: "Close",
        icon: { type: "sfSymbol", name: "xmark" },
        onPress: () => router.back(),
      },
    ],
  };

  useEffect(() => {
    if (ready) SplashScreen.hide();
  }, [ready]);

  if (!ready) return null;
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Protected guard={account !== null}>
        <Stack.Screen name="(tabs)" options={ROOT} />
        <Stack.Screen name="settings" options={{ ...sheet, title: "Settings" }} />
        <Stack.Screen name="pick-exercise" options={{ ...sheet, title: "Exercises" }} />
        <Stack.Screen
          name="focus/[id]"
          options={{ ...sheet, presentation: "fullScreenModal", title: "" }}
        />
        <Stack.Screen name="summary/[id]" options={{ ...sheet, title: "" }} />
        <Stack.Screen name="sign-in-again" options={{ ...sheet, title: "" }} />
      </Stack.Protected>
      <Stack.Protected guard={account === null}>
        <Stack.Screen name="sign-in" options={ROOT} />
      </Stack.Protected>
    </Stack>
  );
}
