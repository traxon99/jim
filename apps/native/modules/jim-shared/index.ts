import { NativeModule, requireNativeModule } from "expo";

/** The App Group files Jim shares with its iOS extensions (docs/NATIVE.md). */
declare class JimSharedModule extends NativeModule<{ onInboxChanged: () => void }> {
  /** Replaces `snapshot.json` and has WidgetKit draw every widget again. */
  writeSnapshot(json: string): Promise<void>;
  /** The inbox's entries not applied yet, kept safe until `finishInbox`; null when it's empty. */
  takeInbox(): Promise<string | null>;
  finishInbox(): Promise<void>;
}

export default requireNativeModule<JimSharedModule>("JimShared");
