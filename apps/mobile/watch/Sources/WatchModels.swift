import Foundation
import Security

struct ChatRow: Codable, Identifiable, Hashable {
    let id, environmentId, threadId, environment, projectId, project, title, status, phase, model, shelf, asOf: String
    let wake: String?
    let modelId: String?
    var live, canWrite, canSnooze: Bool
    var children: [ChildChat]?
    let parent: ParentChat?
    let parentTitle: String?
    var route: ChatRoute { ChatRoute(environmentId: environmentId, threadId: threadId, title: title) }
    var symbol: String { ChatStatus.symbol(status) }
    var stateLabel: String {
        switch status {
        case "approval": return "Needs approval"
        case "input": return "Needs your answer"
        case "request": return "Needs your response"
        case "working": return phase.capitalized
        case "waiting": return "Waiting"
        case "failed": return "Failed"
        case "limited": return "Usage limit"
        default: return phase == "cancelled" ? "Cancelled" : phase == "interrupted" ? "Interrupted" : "Ready / Done"
        }
    }
}
/// Status icons and colors shared by chat rows, nested chats and details.
enum ChatStatus {
    static func symbol(_ status: String) -> String {
        switch status {
        case "approval": return "hand.raised.fill"
        case "input": return "questionmark.bubble.fill"
        case "request": return "person.crop.circle.badge.questionmark"
        case "working": return "gearshape.fill"
        case "waiting": return "pause.circle"
        case "failed": return "exclamationmark.triangle.fill"
        case "limited": return "hourglass"
        default: return "checkmark.circle"
        }
    }
    static func needsYou(_ status: String) -> Bool { ["approval", "input", "request"].contains(status) }
}
/// A subagent, side chat or delegated task shown inside its parent chat.
struct ChildChat: Codable, Identifiable, Hashable {
    let id, environmentId, threadId, environment, title, status, kind, shelf: String
    var route: ChatRoute { ChatRoute(environmentId: environmentId, threadId: threadId, title: title) }
}
struct ParentChat: Codable, Hashable { let environmentId, threadId, kind: String }
struct ChatRoute: Codable, Hashable, Sendable {
    let environmentId, threadId, title: String
    var key: String { "\(environmentId):\(threadId)" }
    var endpoint: String { "/watch/v1/threads/\(environmentId.urlComponent)/\(threadId.urlComponent)" }
}
struct WatchProject: Codable, Identifiable, Hashable {
    let id, environmentId, projectId, title, environment, model: String
    let defaultModelId: String?
    let disabledProviders: [String]?
    let icon: ProjectIcon?
    let canCreate: Bool
}
extension Overview {
    func project(_ environmentId: String, _ projectId: String) -> WatchProject? { projects.first { $0.environmentId == environmentId && $0.projectId == projectId } }
    /// Models the project may use; projects can turn providers off.
    func models(environmentId: String?, projectId: String?) -> [WatchModel] {
        let disabled = projects.first { $0.environmentId == environmentId && $0.projectId == projectId }?.disabledProviders ?? []
        return (models ?? []).filter { $0.environmentId == environmentId && !disabled.contains($0.instanceId) }
    }
}
struct ProjectIcon: Codable, Hashable {
    let symbol, text, color: String?
    /// Gateway path of the repository favicon, for projects without their own icon.
    let favicon: String?
}
struct WatchModel: Codable, Identifiable, Hashable {
    let id, environmentId, instanceId, model, label: String
    let name, provider, driver: String?
    let favorite: Bool?
    var title: String { name ?? label }
    var providerName: String { provider ?? "Models" }
}
struct WatchMessage: Codable, Identifiable, Hashable {
    let id: String
    let position: Int
    let role, text: String
    /// "answer" or "commentary" for the agent: the notes between tool calls are commentary.
    var kind: String?
    var images: [MessageImage]?
    var isCommentary: Bool { role == "Agent" && kind == "commentary" }
}
extension [WatchMessage] {
    /// Where the jump buttons stop: your messages, requests, and the start of each agent answer.
    /// A run still working has no answer yet, so its first note stands in.
    var anchors: [String] {
        var result: [String] = []
        for (index, message) in enumerated() {
            let previous = index > 0 ? self[index - 1] : nil
            if message.role != "Agent" { result.append(message.id) }
            else if !message.isCommentary {
                // An answer in several blocks is one stop.
                if previous?.role != "Agent" || previous?.isCommentary == true { result.append(message.id) }
            } else if previous?.role != "Agent", !self[index...].prefix(while: { $0.role == "Agent" }).contains(where: { !$0.isCommentary }) {
                result.append(message.id)
            }
        }
        return result
    }
    /// Where a chat opens: the start of the latest agent answer, or your message if you wrote since.
    var landing: String? {
        let written = lastIndex { $0.role != "Agent" }
        guard var index = lastIndex(where: { $0.role == "Agent" && !$0.isCommentary }), index > (written ?? -1) else { return written.map { self[$0].id } ?? anchors.last }
        while index > 0, self[index - 1].role == "Agent", !self[index - 1].isCommentary { index -= 1 }
        return self[index].id
    }
}
/// Every account's limits from /watch/v1/usage.
struct UsageReport: Codable {
    struct Window: Codable, Hashable { let label: String; let remaining: Int; let pace: Int?; let resetsAt: String? }
    struct Account: Codable, Identifiable, Hashable { let key, driver, name, account, color, checkedAt: String; let windows: [Window]; var id: String { key } }
    /// The complication's rings, outside in.
    struct Ring: Codable, Hashable { let name: String; let account, window: String?; let remaining: Int? }
    let accounts: [Account]
    var rings: [Ring]?
    let live: Bool
    let asOf: String
}
struct MessageImage: Codable, Hashable { let id: String }
struct Freshness: Codable { let name, asOf: String; var live: Bool }
struct Counts: Codable { let snoozed, settled: Int }
struct Overview: Codable { var items: [ChatRow]; let nextCursor: String?; let projects: [WatchProject]; var models: [WatchModel]?; let counts: Counts; var environments: [Freshness] }
struct Conversation: Codable { var row: ChatRow; var messages: [WatchMessage]; var nextCursor: String?; var requests: [PendingRequest]? }
/// An approval or question the agent is waiting on; answered from the chat view.
struct PendingRequest: Codable, Identifiable, Hashable {
    struct Option: Codable, Hashable { let decision, label: String; let warning: String? }
    struct Choice: Codable, Hashable { let label, description, value: String }
    struct Question: Codable, Hashable, Identifiable {
        let id, header, question: String
        let multiSelect, allowCustomAnswer, required: Bool
        let initialAnswer: String?
        let options: [Choice]
    }
    let kind, requestId, title: String
    let detail: String?
    let canAnswer, dismissible: Bool
    let options: [Option]
    let questions: [Question]
    /// Set when a subagent below this chat asks, so the answer goes to that chat.
    var environmentId, threadId, from: String?
    var id: String { requestId }
    func route(in chat: ChatRoute) -> ChatRoute {
        guard let environmentId, let threadId else { return chat }
        return ChatRoute(environmentId: environmentId, threadId: threadId, title: from ?? "Subagent")
    }
}
struct WatchSetup: Codable, Equatable {
    let url, token: String
    var pushToken: String? = nil
    func validated() throws -> WatchSetup {
        guard let origin = URL(string: url), origin.scheme == "https", origin.host != nil, origin.user == nil, origin.password == nil, origin.query == nil, origin.fragment == nil, origin.path.isEmpty || origin.path == "/", token.count == 43, token.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" }) else { throw WatchFailure("Paste the private HTTPS Watch setup from your Mac.") }
        return WatchSetup(url: url.hasSuffix("/") ? String(url.dropLast()) : url, token: token, pushToken: pushToken)
    }
}
extension Error {
    var isCancellation: Bool { self is CancellationError || (self as? URLError)?.code == .cancelled }
}
struct WatchFailure: LocalizedError {
    let message: String
    let status: Int?
    init(_ message: String, status: Int? = nil) { self.message = message; self.status = status }
    var errorDescription: String? { message }
}
struct Draft: Codable {
    var text: String = ""
    var commandId: String = UUID().uuidString
    var transcriptDestination: String?
    var original: String?
    var audioURL: String?
    var audioCreatedAt: Date?
    var modelId: String?
}
extension ChatRow {
    var cached: ChatRow { var row = self; row.live = false; row.canWrite = false; row.canSnooze = false; return row }
}
extension String {
    var urlComponent: String { addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "" }
}

@MainActor final class WatchAPI {
    var setup: WatchSetup?
    private let session = makeSession(requestTimeout: 30, resourceTimeout: 190)
    private let voiceSession = makeSession(requestTimeout: 240, resourceTimeout: 270)

    private static func makeSession(requestTimeout: TimeInterval, resourceTimeout: TimeInterval) -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = requestTimeout
        config.timeoutIntervalForResource = resourceTimeout
        config.httpMaximumConnectionsPerHost = 2
        config.urlCache = nil
        return URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
    }
    func request<T: Decodable>(_ endpoint: String, method: String = "GET", body: Data? = nil, type: String = "application/json", credential: String? = nil, using candidate: WatchSetup? = nil) async throws -> T {
        try JSONDecoder().decode(T.self, from: await data(endpoint, method: method, body: body, type: type, credential: credential, using: candidate))
    }
    func data(_ endpoint: String, method: String = "GET", body: Data? = nil, type: String = "application/json", credential: String? = nil, using candidate: WatchSetup? = nil) async throws -> Data {
        guard let setup = candidate ?? setup, let url = URL(string: setup.url + endpoint) else { throw WatchFailure("Set up this Watch first.") }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("Bearer \(credential ?? setup.token)", forHTTPHeaderField: "Authorization")
        req.setValue(type, forHTTPHeaderField: "Content-Type")
        req.httpBody = body
        let transport = type == "audio/mp4" ? voiceSession : session
        let (data, response) = try await transport.data(for: req)
        guard let http = response as? HTTPURLResponse else { throw WatchFailure("Gateway is unavailable.") }
        guard (200...299).contains(http.statusCode) else {
            let error = try? JSONDecoder().decode(ErrorBody.self, from: data)
            throw WatchFailure(error?.error ?? (http.statusCode == 401 ? "Pair your Watch again. Access has expired or was revoked." : "Gateway unavailable. Your draft is kept."), status: http.statusCode)
        }
        return data
    }
    private struct ErrorBody: Codable { let error: String }
    func post<T: Decodable>(_ endpoint: String, _ body: [String: Any]) async throws -> T {
        try await request(endpoint, method: "POST", body: JSONSerialization.data(withJSONObject: body))
    }
}
final class NoRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) { completionHandler(nil) }
}

enum WatchKeychain {
    static let account = "watch-gateway"
    /// Shared with the complication; absent in unsigned simulator builds.
    static let sharedGroup: String? = (Bundle.main.object(forInfoDictionaryKey: "T3KeychainGroup") as? String).flatMap { $0.hasPrefix(".") || $0.hasPrefix("$") ? nil : $0 }
    static func load() -> WatchSetup? {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: account, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        guard let setup = try? JSONDecoder().decode(WatchSetup.self, from: data).validated() else { return nil }
        share(data)
        return setup
    }
    /// Copies the credential into the group the complication reads; older builds saved it privately.
    private static func share(_ data: Data) {
        guard let group = sharedGroup else { return }
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: account, kSecAttrAccessGroup as String: group]
        if SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary) == errSecItemNotFound {
            var item = query
            item[kSecValueData as String] = data
            item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(item as CFDictionary, nil)
        }
    }
    static func save(_ setup: WatchSetup) throws {
        let value = try setup.validated()
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: account]
        let data = try JSONEncoder().encode(value)
        defer { share(data) }
        let update = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if update == errSecSuccess { return }
        guard update == errSecItemNotFound else { throw WatchFailure("Could not update Watch access securely.") }
        var item = query
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw WatchFailure("Could not save Watch access securely.") }
    }
    static func forget() { SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: account] as CFDictionary) }
}
