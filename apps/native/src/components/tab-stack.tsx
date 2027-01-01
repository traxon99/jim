import { useColors } from "@/lib/theme";
import { Stack, useRouter } from "expo-router";
import type { ReactNode } from "react";

/** A tab's own stack: a large title over the grouped background, with Settings beside it. */
export function TabStack({
  title,
  showIndex = true,
  children,
}: {
  title: string;
  /** False while one of `children` stands in for the tab's first screen. */
  showIndex?: boolean;
  children?: ReactNode;
}) {
  const colors = useColors();
  const router = useRouter();
  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: colors.background },
        headerLargeTitle: true,
        headerLargeTitleShadowVisible: false,
        headerTintColor: colors.foreground,
        headerTransparent: true,
      }}
    >
      <Stack.Protected guard={showIndex}>
        <Stack.Screen
          name="index"
          options={{
            title,
            unstable_headerRightItems: () => [
              {
                type: "button",
                label: "Settings",
                icon: { type: "sfSymbol", name: "gearshape" },
                onPress: () => router.push("/settings"),
              },
            ],
          }}
        />
      </Stack.Protected>
      {children}
    </Stack>
  );
}
