import { SymbolView, type SymbolViewProps } from "expo-symbols";

export function Icon({
  name,
  color,
  size = 18,
}: {
  name: Extract<SymbolViewProps["name"], string>;
  color: string;
  size?: number;
}) {
  return (
    <SymbolView
      name={name}
      size={size}
      tintColor={color}
      type="monochrome"
      weight="semibold"
      resizeMode="scaleAspectFit"
    />
  );
}
