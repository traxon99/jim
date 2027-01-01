import Foundation

/// The App Group files Jim and its extensions share (docs/NATIVE.md).
/// The app writes `snapshot.json` and extensions read it; extensions append to
/// `inbox.jsonl` and the app applies it. Foundation only, so an extension
/// target can compile this file as it is.
public enum SharedFiles {
  /// Also in app.config.ts, and in each extension's entitlements.
  public static let appGroup = "group.com.jacksonyanek.jim"

  /// Posted to the Darwin notification center after an append, for an app that's open.
  public static let inboxChanged = "com.jacksonyanek.jim.inbox"

  public enum Failure: LocalizedError {
    case noContainer
    case locked(Int32)

    public var errorDescription: String? {
      switch self {
      case .noContainer: return "No App Group container for \(SharedFiles.appGroup)"
      case .locked(let code): return "Couldn't lock the inbox: \(String(cString: strerror(code)))"
      }
    }
  }

  static func url(_ name: String) throws -> URL {
    guard let container = FileManager.default
      .containerURL(forSecurityApplicationGroupIdentifier: appGroup)
    else { throw Failure.noContainer }
    return container.appendingPathComponent(name)
  }

  // MARK: - Snapshot

  /// Replaces the file whole, so a reader never sees half of one.
  public static func writeSnapshot(_ json: String) throws {
    try Data(json.utf8).write(to: url("snapshot.json"), options: .atomic)
  }

  public static func readSnapshot() throws -> Data {
    try Data(contentsOf: url("snapshot.json"))
  }

  // MARK: - Inbox

  /// Adds one entry, a JSON object with no line breaks, and tells the app.
  public static func appendToInbox(_ line: String) throws {
    try withInboxLock {
      try append(Data((line + "\n").utf8), to: url("inbox.jsonl"))
    }
    CFNotificationCenterPostNotification(
      CFNotificationCenterGetDarwinNotifyCenter(),
      CFNotificationName(inboxChanged as CFString), nil, nil, true)
  }

  /// Everything not applied yet, or nil. It moves to a file of the app's own,
  /// kept until `finishInbox`, so entries survive the app being killed midway
  /// and an append meanwhile isn't deleted with them.
  static func takeInbox() throws -> String? {
    try withInboxLock {
      let files = FileManager.default
      let inbox = try url("inbox.jsonl")
      let taken = try url("inbox-taken.jsonl")
      if files.fileExists(atPath: inbox.path) {
        if files.fileExists(atPath: taken.path) {
          try append(Data(contentsOf: inbox), to: taken)
          try files.removeItem(at: inbox)
        } else {
          try files.moveItem(at: inbox, to: taken)
        }
      }
      guard files.fileExists(atPath: taken.path) else { return nil }
      return String(decoding: try Data(contentsOf: taken), as: UTF8.self)
    }
  }

  static func finishInbox() throws {
    let taken = try url("inbox-taken.jsonl")
    if FileManager.default.fileExists(atPath: taken.path) {
      try FileManager.default.removeItem(at: taken)
    }
  }

  private static func append(_ data: Data, to url: URL) throws {
    if !FileManager.default.fileExists(atPath: url.path) {
      try data.write(to: url)
      return
    }
    let handle = try FileHandle(forWritingTo: url)
    defer { try? handle.close() }
    try handle.seekToEnd()
    try handle.write(contentsOf: data)
  }

  /// One process at a time. Held only for a few small file operations: iOS
  /// kills a process it suspends holding a lock in a shared container.
  private static func withInboxLock<T>(_ body: () throws -> T) throws -> T {
    let descriptor = open(try url("inbox.lock").path, O_CREAT | O_RDWR, 0o600)
    guard descriptor >= 0 else { throw Failure.locked(errno) }
    defer { close(descriptor) }
    guard flock(descriptor, LOCK_EX) == 0 else { throw Failure.locked(errno) }
    return try body()
  }
}
