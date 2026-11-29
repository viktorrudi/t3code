import SwiftUI
import WidgetKit

struct ShortcutEntry: TimelineEntry { let date: Date }
struct ShortcutTimeline: TimelineProvider {
    func placeholder(in context: Context) -> ShortcutEntry { ShortcutEntry(date: .now) }
    func getSnapshot(in context: Context, completion: @escaping (ShortcutEntry) -> Void) { completion(ShortcutEntry(date: .now)) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<ShortcutEntry>) -> Void) { completion(Timeline(entries: [ShortcutEntry(date: .now)], policy: .never)) }
}
struct ShortcutFace: View {
    let symbol, title: String
    @Environment(\.widgetFamily) private var family
    var body: some View {
        switch family {
        case .accessoryRectangular:
            HStack { Image(systemName: symbol).font(.title2); Text(title).font(.headline); Spacer(minLength: 0) }
        case .accessoryInline:
            Label(title, systemImage: symbol)
        case .accessoryCorner:
            Image(systemName: symbol).font(.title2).widgetLabel(title)
        default:
            ZStack { AccessoryWidgetBackground(); Image(systemName: symbol).font(.title2) }
        }
    }
}
func shortcut(kind: String, symbol: String, title: String, summary: String, url: String) -> some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: ShortcutTimeline()) { _ in
        ShortcutFace(symbol: symbol, title: title).containerBackground(.clear, for: .widget).widgetURL(URL(string: url))
    }
    .configurationDisplayName(title)
    .description(summary)
    .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryRectangular, .accessoryInline])
}
struct OpenWidget: Widget {
    var body: some WidgetConfiguration { shortcut(kind: "open", symbol: "bubble.left.and.bubble.right.fill", title: "T3 Code", summary: "Open your chats.", url: "t3watch://chats") }
}
struct NewChatWidget: Widget {
    var body: some WidgetConfiguration { shortcut(kind: "new-chat", symbol: "plus.bubble.fill", title: "New chat", summary: "Pick a project and start a chat.", url: "t3watch://new-chat") }
}
struct QuickChatWidget: Widget {
    var body: some WidgetConfiguration { shortcut(kind: "quick-chat", symbol: "mic.fill", title: "Quick chat", summary: "Dictate, then start a chat with your Quick chat defaults.", url: "t3watch://quick-chat") }
}
@main struct T3WatchWidgets: WidgetBundle {
    var body: some Widget {
        // Bundles cannot branch on an older OS, so these two need watchOS 26 for reload pushes.
        if #available(watchOS 26.0, *) { PushedGlanceWidget(); PushedUsageWidget() }
        OpenWidget(); NewChatWidget(); QuickChatWidget()
    }
}
