import SwiftUI

/// The project's own icon from the Mac: emoji, monogram or a mapped symbol, in its color.
struct ProjectBadge: View {
    let icon: ProjectIcon?
    let title: String
    var size: CGFloat = 22
    @ObservedObject private var favicons = FaviconLoader.shared
    var body: some View {
        if let path = icon?.favicon, let image = favicons.images[path] {
            Image(uiImage: image).resizable().scaledToFit().frame(width: size, height: size)
                .clipShape(RoundedRectangle(cornerRadius: size * 0.22)).accessibilityHidden(true)
        } else {
            fallback.task(id: icon?.favicon) { if let path = icon?.favicon { await favicons.load(path) } }
        }
    }
    private var fallback: some View {
        let color = Self.color(icon?.color, fallback: title)
        return ZStack {
            RoundedRectangle(cornerRadius: size * 0.28).fill(icon?.text?.isEmoji == true ? Color.gray.opacity(0.25) : color)
            if let symbol = icon?.symbol { Image(systemName: symbol).font(.system(size: size * 0.5, weight: .semibold)) }
            else { Text(icon?.text ?? String(title.prefix(1)).uppercased()).font(.system(size: size * (icon?.text?.isEmoji == true ? 0.62 : 0.5), weight: .bold)).minimumScaleFactor(0.5) }
        }
        .foregroundStyle(.white)
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
    static func color(_ name: String?, fallback: String) -> Color {
        switch name {
        case "gray": return .gray
        case "red", "rose": return .red
        case "orange", "amber": return .orange
        case "yellow", "lime": return .yellow
        case "green", "emerald": return .green
        case "teal": return .teal
        case "cyan", "sky": return .cyan
        case "blue": return .blue
        case "indigo": return .indigo
        case "violet", "purple": return .purple
        case "fuchsia", "pink": return .pink
        default:
            // A stable color per project keeps rows tellable apart when it has no icon color.
            let palette: [Color] = [.indigo, .teal, .orange, .pink, .blue, .green, .purple, .cyan]
            return palette[Int(fallback.unicodeScalars.reduce(0) { ($0 &* 31 &+ $1.value) % 9973 }) % palette.count]
        }
    }
}

/// Repository favicons from the gateway, fetched once per launch; a project without one keeps its monogram.
@MainActor final class FaviconLoader: ObservableObject {
    static let shared = FaviconLoader()
    @Published private(set) var images: [String: UIImage] = [:]
    private var tried = Set<String>()
    var api: WatchAPI?
    func load(_ path: String) async {
        guard let api, tried.insert(path).inserted else { return }
        do {
            if let image = UIImage(data: try await api.data(path)) { images[path] = image }
        } catch {
            // A project without a favicon stays a monogram; anything else may work on a later view.
            if (error as? WatchFailure)?.status != 404 { tried.remove(path) }
        }
    }
}

/// A small mark per provider driver; the Watch has no brand assets, so these are symbols.
struct ProviderBadge: View {
    let driver: String?
    var size: CGFloat = 18
    var body: some View {
        let (symbol, color) = Self.style(driver)
        Image(systemName: symbol)
            .font(.system(size: size * 0.55, weight: .bold))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(color, in: Circle())
            .accessibilityHidden(true)
    }
    static func style(_ driver: String?) -> (String, Color) {
        switch driver {
        case "claudeAgent", "claude", "claudeCode": return ("asterisk", .orange)
        case "codex": return ("circle.hexagongrid.fill", .teal)
        case "cursor": return ("cursorarrow", .gray)
        case "grok": return ("xmark", .black)
        case "opencode": return ("chevron.left.forwardslash.chevron.right", .indigo)
        case "antigravity": return ("sparkles", .blue)
        case "kiro": return ("bolt.fill", .purple)
        case "pi": return ("p.circle.fill", .pink)
        default: return ("cpu", .gray)
        }
    }
}

struct StatusIcon: View {
    let status: String
    var live = true
    var body: some View {
        Image(systemName: ChatStatus.symbol(status))
            .foregroundStyle(ChatStatus.needsYou(status) ? .orange : status == "failed" ? .red : status == "working" ? .blue : .green)
            .overlay(alignment: .bottomTrailing) { if !live { Image(systemName: "clock.fill").font(.system(size: 8)).background(.black, in: Circle()) } }
            .accessibilityHidden(true)
    }
}

private extension String {
    var isEmoji: Bool { unicodeScalars.first.map { $0.properties.isEmojiPresentation || ($0.properties.isEmoji && $0.value > 0x238C) } ?? false }
}
