import Security
import SwiftUI
import WidgetKit

// The gateway's /watch/v1/glance summary: personal usage rings and the chats that want attention.
struct Glance: Codable {
    struct Ring: Codable { let name: String; let account, window: String?; let remaining: Int?; let resetsAt: String? }
    struct Chat: Codable { let environmentId, threadId, title, project, status: String; let startedAt: String? }
    struct Bucket: Codable { let count: Int; let top: [Chat] }
    let claude, codex: Ring?
    let attention, ready, working: Bucket
    let live: Bool
    let asOf: String
}

private enum Palette {
    static let move = Color(red: 250 / 255, green: 17 / 255, blue: 79 / 255)
    static let exercise = Color(red: 166 / 255, green: 255 / 255, blue: 0)
    static let stand = Color(red: 30 / 255, green: 234 / 255, blue: 239 / 255)
}
private let iso: ISO8601DateFormatter = { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f }()
private func date(_ value: String?) -> Date? {
    guard let value else { return nil }
    return iso.date(from: value) ?? ISO8601DateFormatter().date(from: value)
}

struct GlanceEntry: TimelineEntry {
    let date: Date
    let glance: Glance?
    let stale: Bool
}

struct GlanceTimeline: TimelineProvider {
    private static let cacheKey = "glance.cache"
    func placeholder(in context: Context) -> GlanceEntry { GlanceEntry(date: .now, glance: .sample, stale: false) }
    func getSnapshot(in context: Context, completion: @escaping (GlanceEntry) -> Void) {
        if context.isPreview { completion(placeholder(in: context)); return }
        completion(GlanceEntry(date: .now, glance: cached(), stale: true))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<GlanceEntry>) -> Void) {
        Task {
            var entry = GlanceEntry(date: .now, glance: cached(), stale: true)
            if let fresh = await fetch() {
                entry = GlanceEntry(date: .now, glance: fresh, stale: !fresh.live)
                UserDefaults.standard.set(try? JSONEncoder().encode(fresh), forKey: Self.cacheKey)
            }
            // The app and Watch notifications ask for reloads when chats change; this keeps usage moving.
            let next = Date().addingTimeInterval(entry.glance?.working.count ?? 0 > 0 ? 10 * 60 : 15 * 60)
            completion(Timeline(entries: [entry], policy: .after(next)))
        }
    }
    private func cached() -> Glance? {
        UserDefaults.standard.data(forKey: Self.cacheKey).flatMap { try? JSONDecoder().decode(Glance.self, from: $0) }
    }
    private func fetch() async -> Glance? {
        guard let setup = Self.setup(), let url = URL(string: setup.url + "/watch/v1/glance") else { return nil }
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.setValue("Bearer \(setup.token)", forHTTPHeaderField: "Authorization")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(Glance.self, from: data)
    }
    private struct Setup: Decodable { let url, token: String }
    private static func setup() -> Setup? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "T3KeychainGroup") as? String, !group.hasPrefix("."), !group.hasPrefix("$") else { return nil }
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: "watch-gateway", kSecAttrAccessGroup as String: group, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        guard let setup = try? JSONDecoder().decode(Setup.self, from: data), setup.url.hasPrefix("https://") else { return nil }
        return Setup(url: setup.url.hasSuffix("/") ? String(setup.url.dropLast()) : setup.url, token: setup.token)
    }
}

/// Claude outside, Codex inside; a full ring means the whole window is left.
struct UsageRings: View {
    let claude, codex: Glance.Ring?
    var line: CGFloat = 6
    var body: some View {
        ZStack {
            ring(claude, color: Palette.move, inset: 0)
            ring(codex, color: Palette.stand, inset: line + 1.5)
        }
    }
    private func ring(_ ring: Glance.Ring?, color: Color, inset: CGFloat) -> some View {
        let value = Double(ring?.remaining ?? 0) / 100
        return ZStack {
            Circle().stroke(color.opacity(0.25), lineWidth: line)
            Circle().trim(from: 0, to: max(0.001, value)).stroke(color, style: StrokeStyle(lineWidth: line, lineCap: .round)).rotationEffect(.degrees(-90)).widgetAccentable()
        }
        .padding(inset + line / 2)
        .opacity(ring?.remaining == nil ? 0.4 : 1)
    }
}

private struct Headline {
    let symbol: String
    let color: Color
    let title: String
    let detail: String
    let timerFrom: Date?
    let url: String
    let shown: String
}
private func chatURL(_ chat: Glance.Chat) -> String {
    var components = URLComponents(string: "t3watch://chat")!
    components.queryItems = [.init(name: "environmentId", value: chat.environmentId), .init(name: "threadId", value: chat.threadId), .init(name: "title", value: chat.title)]
    return components.url!.absoluteString
}
private func headline(_ g: Glance) -> Headline {
    if let top = g.attention.top.first {
        let verb = ["approval": "Approve", "input": "Answer", "request": "Respond", "limited": "Usage limit"][top.status] ?? "Failed"
        let symbol = ["approval": "hand.raised.fill", "input": "questionmark.bubble.fill", "request": "person.crop.circle.badge.questionmark"][top.status] ?? "exclamationmark.triangle.fill"
        return g.attention.count == 1
            ? Headline(symbol: symbol, color: Palette.move, title: top.title, detail: "\(verb) · \(top.project)", timerFrom: nil, url: chatURL(top), shown: "attention")
            : Headline(symbol: symbol, color: Palette.move, title: "\(g.attention.count) need you", detail: "\(verb): \(top.title)", timerFrom: nil, url: "t3watch://chats", shown: "attention")
    }
    if let top = g.ready.top.first {
        let projects = Array(NSOrderedSet(array: g.ready.top.map(\.project))) as? [String] ?? []
        return g.ready.count == 1
            ? Headline(symbol: "checkmark.circle.fill", color: Palette.exercise, title: top.title, detail: "Ready · \(top.project)", timerFrom: nil, url: chatURL(top), shown: "ready")
            : Headline(symbol: "checkmark.circle.fill", color: Palette.exercise, title: "\(g.ready.count) ready", detail: projects.joined(separator: ", "), timerFrom: nil, url: "t3watch://chats", shown: "ready")
    }
    if let top = g.working.top.first {
        return Headline(symbol: "gearshape.fill", color: Palette.stand, title: g.working.count == 1 ? top.title : "\(g.working.count) working", detail: g.working.count == 1 ? top.project : top.title, timerFrom: date(top.startedAt), url: g.working.count == 1 ? chatURL(top) : "t3watch://chats", shown: "working")
    }
    return Headline(symbol: "moon.zzz.fill", color: .secondary, title: "All quiet", detail: "", timerFrom: nil, url: "t3watch://chats", shown: "quiet")
}

struct GlanceRectangular: View {
    let entry: GlanceEntry
    var body: some View {
        if let g = entry.glance {
            let h = headline(g)
            HStack(spacing: 7) {
                UsageRings(claude: g.claude, codex: g.codex, line: 5.5).frame(width: 46, height: 46)
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 3) {
                        Image(systemName: h.symbol).foregroundStyle(h.color).widgetAccentable()
                        Text(h.title).lineLimit(1)
                    }.font(.system(size: 15, weight: .semibold, design: .rounded))
                    Group {
                        if h.shown == "quiet" { usageLine(g.claude, color: Palette.move) }
                        else if let start = h.timerFrom { HStack(spacing: 3) { Text(start, style: .timer).monospacedDigit().foregroundStyle(Palette.stand); Text(h.detail).lineLimit(1) } }
                        else { Text(h.detail).lineLimit(1) }
                    }.font(.system(size: 13, design: .rounded)).foregroundStyle(.secondary)
                    footer(g, shown: h.shown).font(.system(size: 12, weight: .medium, design: .rounded))
                }
                Spacer(minLength: 0)
            }
            .widgetURL(URL(string: h.url))
        } else {
            HStack { Image(systemName: "applewatch.radiowaves.left.and.right"); Text("Open T3 Code to connect").font(.footnote) }
                .widgetURL(URL(string: "t3watch://chats"))
        }
    }
    private func percent(_ ring: Glance.Ring?) -> String { ring?.remaining.map { "\($0)%" } ?? "–" }
    /// "62% Claude · 5h": the quiet state spells out both rings, one per line.
    private func usageLine(_ ring: Glance.Ring?, color: Color) -> some View {
        HStack(spacing: 3) {
            Text(percent(ring)).foregroundStyle(color)
            Text([ring?.account ?? ring?.name, ring?.window == "Weekly" ? "week" : ring?.window].compactMap { $0 }.joined(separator: " · ")).lineLimit(1)
        }
    }
    @ViewBuilder private func footer(_ g: Glance, shown: String) -> some View {
        HStack(spacing: 6) {
            if shown != "attention" && g.attention.count > 0 { Label("\(g.attention.count)", systemImage: "hand.raised.fill").foregroundStyle(Palette.move) }
            if shown != "working" && g.working.count > 0 { Label("\(g.working.count)", systemImage: "gearshape.fill").foregroundStyle(Palette.stand) }
            if shown != "ready" && g.ready.count > 0 { Label("\(g.ready.count)", systemImage: "checkmark.circle.fill").foregroundStyle(Palette.exercise) }
            if shown == "quiet" {
                usageLine(g.codex, color: Palette.stand).foregroundStyle(.secondary).font(.system(size: 13, design: .rounded))
            } else {
                Text(percent(g.claude)).foregroundStyle(Palette.move)
                Text(percent(g.codex)).foregroundStyle(Palette.stand)
            }
            if entry.stale { Image(systemName: "wifi.slash").foregroundStyle(.secondary) }
        }
        .labelStyle(CompactLabel())
        .lineLimit(1)
    }
}
private struct CompactLabel: LabelStyle {
    func makeBody(configuration: Configuration) -> some View { HStack(spacing: 1) { configuration.icon.imageScale(.small); configuration.title } }
}

struct GlanceFace: View {
    let entry: GlanceEntry
    @Environment(\.widgetFamily) private var family
    var body: some View {
        switch family {
        case .accessoryRectangular: GlanceRectangular(entry: entry)
        case .accessoryInline:
            if let g = entry.glance {
                let h = headline(g)
                Label(h.shown == "quiet" ? "Claude \(g.claude?.remaining ?? 0)% · Codex \(g.codex?.remaining ?? 0)%" : h.title, systemImage: h.symbol).widgetURL(URL(string: h.url))
            } else { Label("T3 Code", systemImage: "bubble.left.and.bubble.right.fill") }
        default:
            ZStack {
                UsageRings(claude: entry.glance?.claude, codex: entry.glance?.codex, line: 5)
                if let g = entry.glance, g.attention.count + g.ready.count > 0 {
                    Text("\(g.attention.count > 0 ? g.attention.count : g.ready.count)").font(.system(size: 15, weight: .bold, design: .rounded))
                        .foregroundStyle(g.attention.count > 0 ? Palette.move : Palette.exercise)
                }
            }
            .widgetURL(URL(string: entry.glance.map { headline($0).url } ?? "t3watch://chats"))
        }
    }
}

struct GlanceWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "glance", provider: GlanceTimeline()) { entry in
            GlanceFace(entry: entry).containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("Agents & usage")
        .description("Claude and Codex usage rings, chats that need you, and what is ready.")
        .supportedFamilies([.accessoryRectangular, .accessoryCircular, .accessoryInline])
    }
}

extension Glance {
    static let sample = Glance(
        claude: Ring(name: "Claude", account: nil, window: "5h", remaining: 62, resetsAt: nil),
        codex: Ring(name: "Codex", account: "mejkyss", window: "Weekly", remaining: 80, resetsAt: nil),
        attention: Bucket(count: 0, top: []),
        ready: Bucket(count: 1, top: [Chat(environmentId: "e", threadId: "t", title: "Fix watch transcription", project: "T3 Code", status: "ready", startedAt: nil)]),
        working: Bucket(count: 2, top: []),
        live: true, asOf: "")
}
