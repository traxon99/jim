import { ActionSheetIOS } from "react-native";

export interface MenuItem {
  label: string;
  onSelect: () => void;
  destructive?: boolean;
}

/** iOS's own action sheet. */
export function showMenu(title: string | undefined, items: readonly MenuItem[]): void {
  ActionSheetIOS.showActionSheetWithOptions(
    {
      title,
      options: [...items.map((item) => item.label), "Cancel"],
      cancelButtonIndex: items.length,
      destructiveButtonIndex: items.flatMap((item, i) => (item.destructive ? [i] : [])),
    },
    (index) => items[index]?.onSelect(),
  );
}
