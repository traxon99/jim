import * as Haptics from "expo-haptics";

/** A set went in; a record feels different from an ordinary one. */
export function hapticLogged(record = false): void {
  void (record
    ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
}
