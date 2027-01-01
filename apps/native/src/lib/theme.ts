import { useColorScheme } from "react-native";

/** The web's tokens (apps/web/app/globals.css), light and dark. */
const COLORS = {
  light: {
    background: "#f2f2f7",
    surface: "#ffffff",
    foreground: "#171717",
    muted: "#52525b",
    separator: "#e4e4e7",
    accent: "#171717",
    accentForeground: "#f2f2f7",
    danger: "#dc2626",
    fill: "rgba(24, 24, 27, 0.06)",
    done: "#1f9d48",
    doneForeground: "#ffffff",
    doneWash: "rgba(31, 157, 72, 0.12)",
    warmup: "#b45309",
    note: "#fffbeb",
    noteForeground: "#78350f",
  },
  dark: {
    background: "#0a0a0a",
    surface: "#18181b",
    foreground: "#ededed",
    muted: "#a1a1aa",
    separator: "#27272a",
    accent: "#ededed",
    accentForeground: "#0a0a0a",
    danger: "#f87171",
    fill: "rgba(255, 255, 255, 0.1)",
    done: "#30d158",
    doneForeground: "#000000",
    doneWash: "rgba(48, 209, 88, 0.16)",
    warmup: "#fbbf24",
    note: "rgba(69, 26, 3, 0.6)",
    noteForeground: "#fde68a",
  },
};

export type Colors = (typeof COLORS)["light"];

/** Concentric radii (docs/DESIGN.md §2): a card is its control plus its 16pt padding. */
export const RADIUS = { control: 12, card: 28, tile: 24, row: 22 };

export function useColors(): Colors {
  return COLORS[useColorScheme() === "dark" ? "dark" : "light"];
}
