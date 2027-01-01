import ExpoModulesCore
import WidgetKit

private let onInboxChanged = "onInboxChanged"

/// The app's side of the files it shares with its extensions.
public final class JimSharedModule: Module {
  public func definition() -> ModuleDefinition {
    Name("JimShared")

    Events(onInboxChanged)

    AsyncFunction("writeSnapshot") { (json: String) in
      try SharedFiles.writeSnapshot(json)
      WidgetCenter.shared.reloadAllTimelines()
    }

    AsyncFunction("takeInbox") { () -> String? in
      try SharedFiles.takeInbox()
    }

    AsyncFunction("finishInbox") {
      try SharedFiles.finishInbox()
    }

    OnStartObserving {
      CFNotificationCenterAddObserver(
        CFNotificationCenterGetDarwinNotifyCenter(),
        Unmanaged.passUnretained(self).toOpaque(),
        { _, observer, _, _, _ in
          guard let observer else { return }
          Unmanaged<JimSharedModule>.fromOpaque(observer).takeUnretainedValue()
            .sendEvent(onInboxChanged)
        },
        SharedFiles.inboxChanged as CFString, nil, .deliverImmediately)
    }

    OnStopObserving { self.stopObserving() }
    OnDestroy { self.stopObserving() }
  }

  private func stopObserving() {
    CFNotificationCenterRemoveEveryObserver(
      CFNotificationCenterGetDarwinNotifyCenter(),
      Unmanaged.passUnretained(self).toOpaque())
  }
}
