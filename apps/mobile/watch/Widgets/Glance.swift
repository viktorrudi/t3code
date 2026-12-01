import Security
import SwiftUI
import WidgetKit

// The gateway's /watch/v1/glance summary: personal usage rings and the chats that want attention.
struct Glance: Codable {
    struct Ring: Codable { let name: String; let account, window: String?; let remaining: Int?; let resetsAt: String? }
    struct Chat: Codable { let environmentId, threadId, title, project, status: String; let startedAt: String? }
    struct Bucket: Codable { let count: Int; let top: [Chat] }
    let claude, codex: Ring?
    /// Codex weekly, Claude 5h and Claude weekly, outside in, for the nested usage complication.
    let rings: [Ring]?
    let attention, ready, working: Bucket
    let live: Bool
    let asOf: String
}

private enum Palette {
    /// The usage page's bar colors: Codex white, Claude orange.
    static let codex = Color(red: 230 / 255, green: 230 / 255, blue: 230 / 255)
    static let claude = Color(red: 217 / 255, green: 119 / 255, blue: 87 / 255)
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
            if #available(watchOS 26.0, *) { await GlancePushHandler.registerIfNeeded() }
            var entry = GlanceEntry(date: .now, glance: cached(), stale: true)
            if let fresh = await fetch() {
                entry = GlanceEntry(date: .now, glance: fresh, stale: !fresh.live)
                UserDefaults.standard.set(try? JSONEncoder().encode(fresh), forKey: Self.cacheKey)
            }
            // The app and Watch notifications ask for reloads when chats change; this keeps usage moving.
            // Pushes from the gateway drive most reloads on watchOS 26; this is the fallback.
            let busy = (entry.glance?.working.count ?? 0) + (entry.glance?.attention.count ?? 0) > 0
            let next = Date().addingTimeInterval(busy ? 5 * 60 : 15 * 60)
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
    struct Setup: Decodable { let url, token: String }
    static func setup() -> Setup? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "T3KeychainGroup") as? String, !group.hasPrefix("."), !group.hasPrefix("$") else { return nil }
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: "watch-gateway", kSecAttrAccessGroup as String: group, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        guard let setup = try? JSONDecoder().decode(Setup.self, from: data), setup.url.hasPrefix("https://") else { return nil }
        return Setup(url: setup.url.hasSuffix("/") ? String(setup.url.dropLast()) : setup.url, token: setup.token)
    }
}

/// Codex outside, Claude inside; a full ring means the whole window is left.
struct UsageRings: View {
    let claude, codex: Glance.Ring?
    var line: CGFloat = 6
    var body: some View {
        ZStack {
            Self.ring(codex, color: Palette.codex, inset: 0, line: line)
            Self.ring(claude, color: Palette.claude, inset: line + 1.5, line: line)
        }
    }
    static func ring(_ ring: Glance.Ring?, color: Color, inset: CGFloat, line: CGFloat) -> some View {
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
/// The icon carries the state, so the text is only the chat and its project. With several chats in
/// one state, the earliest one leads and the rest show as "+N".
private func headline(_ g: Glance) -> Headline {
    func lead(_ bucket: Glance.Bucket, symbol: String, color: Color, shown: String, timer: Bool = false) -> Headline {
        let top = bucket.top[0]
        let more = bucket.count > 1 ? " +\(bucket.count - 1)" : ""
        return Headline(symbol: symbol, color: color, title: top.title, detail: top.project + more, timerFrom: timer ? date(top.startedAt) : nil, url: bucket.count == 1 ? chatURL(top) : "t3watch://chats", shown: shown)
    }
    if let top = g.attention.top.first {
        let symbol = ["approval": "hand.raised.fill", "input": "questionmark.bubble.fill", "request": "person.crop.circle.badge.questionmark", "limited": "gauge.with.dots.needle.100percent"][top.status] ?? "exclamationmark.triangle.fill"
        return lead(g.attention, symbol: symbol, color: Palette.move, shown: "attention")
    }
    if !g.ready.top.isEmpty { return lead(g.ready, symbol: "checkmark.circle.fill", color: Palette.exercise, shown: "ready") }
    if !g.working.top.isEmpty { return lead(g.working, symbol: "gearshape.fill", color: Palette.stand, shown: "working", timer: true) }
    return Headline(symbol: "moon.zzz.fill", color: .secondary, title: "All quiet", detail: "", timerFrom: nil, url: "t3watch://chats", shown: "quiet")
}

struct GlanceRectangular: View {
    let entry: GlanceEntry
    var body: some View {
        if let g = entry.glance {
            let h = headline(g)
            HStack(alignment: .center, spacing: 6) {
                UsageRings(claude: g.claude, codex: g.codex, line: 5).frame(width: 40, height: 40)
                VStack(alignment: .leading, spacing: 0) {
                    // The icon flows with the title, so a wrapped second line uses the full width.
                    (Text(Image(systemName: h.symbol)).font(.system(size: 12, weight: .semibold)).foregroundColor(h.color) + Text(" " + h.title))
                        .font(.system(size: 14, weight: .semibold, design: .rounded))
                        .lineLimit(h.shown == "quiet" ? 1 : 2).minimumScaleFactor(0.85)
                    Group {
                        if h.shown == "quiet" {
                            usageLine(g.codex, color: Palette.codex)
                            usageLine(g.claude, color: Palette.claude)
                        } else if let start = h.timerFrom {
                            HStack(spacing: 3) { Text(start, style: .timer).monospacedDigit().foregroundStyle(Palette.stand).frame(maxWidth: 44, alignment: .leading); Text(h.detail).lineLimit(1) }
                        } else { Text(h.detail).lineLimit(1) }
                    }.font(.system(size: 12, design: .rounded)).foregroundStyle(.secondary)
                    if h.shown != "quiet" { footer(g, shown: h.shown).font(.system(size: 12, weight: .medium, design: .rounded)) }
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
    /// "53% Claude · 5h": the quiet state spells out both rings, one per line.
    private func usageLine(_ ring: Glance.Ring?, color: Color) -> some View {
        HStack(spacing: 3) {
            Text(percent(ring)).foregroundStyle(color)
            Text([ring?.account ?? ring?.name, ring?.window == "Weekly" ? "week" : ring?.window].compactMap { $0 }.joined(separator: " · ")).lineLimit(1)
        }
    }
    @ViewBuilder private func footer(_ g: Glance, shown: String) -> some View {
        HStack(spacing: 6) {
            Text(percent(g.codex)).foregroundStyle(Palette.codex)
            Text(percent(g.claude)).foregroundStyle(Palette.claude)
            if shown != "attention" && g.attention.count > 0 { Label("\(g.attention.count)", systemImage: "hand.raised.fill").foregroundStyle(Palette.move) }
            if shown != "working" && g.working.count > 0 { Label("\(g.working.count)", systemImage: "gearshape.fill").foregroundStyle(Palette.stand) }
            if shown != "ready" && g.ready.count > 0 { Label("\(g.ready.count)", systemImage: "checkmark.circle.fill").foregroundStyle(Palette.exercise) }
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
                Label(h.shown == "quiet" ? "Codex \(g.codex?.remaining ?? 0)% · Claude \(g.claude?.remaining ?? 0)%" : h.title, systemImage: h.symbol).widgetURL(URL(string: h.url))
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

/// Activity-style nesting, colored as the usage page's bars: Codex white, Claude orange.
struct NestedUsageRings: View {
    let rings: [Glance.Ring]
    var line: CGFloat = 4.5
    var body: some View {
        ZStack {
            ForEach(Array(rings.prefix(3).enumerated()), id: \.offset) { index, ring in
                UsageRings.ring(ring, color: ring.name == "Claude" ? Palette.claude : Palette.codex, inset: CGFloat(index) * (line + 1.5), line: line)
            }
        }
    }
}
struct UsageFace: View {
    let entry: GlanceEntry
    @Environment(\.widgetFamily) private var family
    private var rings: [Glance.Ring] { entry.glance?.rings ?? [entry.glance?.codex, entry.glance?.claude].compactMap { $0 } }
    var body: some View {
        switch family {
        case .accessoryInline:
            Text(rings.map { "\($0.name == "Claude" ? "C" : "X")\($0.window == "5h" ? "5h" : "w") \($0.remaining.map { "\($0)%" } ?? "–")" }.joined(separator: " · "))
        case .accessoryCorner:
            let color = rings.first?.name == "Claude" ? Palette.claude : Palette.codex
            Text("\(rings.first?.remaining ?? 0)%").font(.system(size: 14, weight: .bold, design: .rounded)).foregroundStyle(color)
                .widgetLabel { Gauge(value: Double(rings.first?.remaining ?? 0), in: 0...100) { Text(rings.first?.name ?? "Usage") }.tint(color) }
        default:
            NestedUsageRings(rings: rings).padding(1).opacity(entry.stale ? 0.6 : 1)
        }
    }
}
/// Hands the complications' push token to the gateway, which pushes a reload when they change.
@available(watchOS 26.0, *)
struct GlancePushHandler: WidgetPushHandler {
    private static let sentKey = "glance.pushToken"
    func pushTokenDidChange(_ pushInfo: WidgetPushInfo, widgets: [WidgetInfo]) {
        Task { await Self.register(pushInfo.token) }
    }
    /// The token can arrive before the gateway is reachable, so each reload offers it again until
    /// the gateway confirms it, and then every few hours in case the gateway lost it.
    static func registerIfNeeded() async {
        guard let token = await WidgetCenter.shared.currentPushInfo?.token else { return }
        let sent = UserDefaults.standard.dictionary(forKey: sentKey)
        if sent?["token"] as? String == hex(token), let at = sent?["at"] as? Date, Date().timeIntervalSince(at) < 6 * 3600 { return }
        await register(token)
    }
    static func register(_ token: Data) async {
        guard let setup = GlanceTimeline.setup(), let url = URL(string: setup.url + "/watch/v1/widget-push") else { return }
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue("Bearer \(setup.token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["token": hex(token)])
        guard let (data, response) = try? await URLSession.shared.data(for: request), (response as? HTTPURLResponse)?.statusCode == 200,
              (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["registered"] as? Bool == true else { return }
        UserDefaults.standard.set(["token": hex(token), "at": Date()], forKey: sentKey)
    }
    private static func hex(_ token: Data) -> String { token.map { String(format: "%02x", $0) }.joined() }
}
@available(watchOS 26.0, *)
struct PushedUsageWidget: Widget { var body: some WidgetConfiguration { usageConfiguration().pushHandler(GlancePushHandler.self) } }
@available(watchOS 26.0, *)
struct PushedGlanceWidget: Widget { var body: some WidgetConfiguration { glanceConfiguration().pushHandler(GlancePushHandler.self) } }

func usageConfiguration() -> some WidgetConfiguration {
        StaticConfiguration(kind: "usage", provider: GlanceTimeline()) { entry in
            UsageFace(entry: entry).containerBackground(.clear, for: .widget).widgetURL(URL(string: "t3watch://usage"))
        }
        .configurationDisplayName("Usage")
        .description("Codex weekly in white, then Claude 5h and weekly in orange. Opens the usage page.")
        .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryInline])
}

func glanceConfiguration() -> some WidgetConfiguration {
        StaticConfiguration(kind: "glance", provider: GlanceTimeline()) { entry in
            GlanceFace(entry: entry).containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("Agents & usage")
        .description("Claude and Codex usage rings, chats that need you, and what is ready.")
        .supportedFamilies([.accessoryRectangular, .accessoryCircular, .accessoryInline])
}

extension Glance {
    static let sample = Glance(
        claude: Ring(name: "Claude", account: nil, window: "5h", remaining: 53, resetsAt: nil),
        codex: Ring(name: "Codex", account: "mejkyss", window: "Weekly", remaining: 80, resetsAt: nil),
        rings: [
            Ring(name: "Codex", account: "mejkyss", window: "Weekly", remaining: 40, resetsAt: nil),
            Ring(name: "Claude", account: nil, window: "5h", remaining: 82, resetsAt: nil),
            Ring(name: "Claude", account: nil, window: "Weekly", remaining: 51, resetsAt: nil),
        ],
        attention: Bucket(count: 0, top: []),
        ready: Bucket(count: 2, top: [Chat(environmentId: "e", threadId: "t", title: "Two-Mac Sync for the Watch gateway and hub", project: "T3 Code", status: "ready", startedAt: nil)]),
        working: Bucket(count: 2, top: []),
        live: true, asOf: "")
}
