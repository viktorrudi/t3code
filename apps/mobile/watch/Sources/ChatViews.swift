import SwiftUI
import WatchKit

struct OverviewView: View {
    @EnvironmentObject var store: WatchStore
    @Environment(\.scenePhase) private var phase
    @State private var scopeSheet = false
    @State private var snooze: ChatRow?
    @State private var details: ChatRow?
    @State private var quickSettings = false
    var body: some View {
        List {
            if let error = store.error { Text(error).font(.footnote).foregroundStyle(.orange); Button("Retry") { Task { await store.refresh() } } }
            ForEach(store.overview?.environments.filter { !$0.live } ?? [], id: \.name) { env in Text("\(env.name) offline · updated \(env.asOf)").font(.footnote).foregroundStyle(.orange) }
            if store.loading && store.overview == nil { ProgressView("Loading chats") }
            if let overview = store.overview, overview.items.isEmpty { Text("No \(store.shelf == "active" ? "active" : store.shelf) chats in this scope.").foregroundStyle(.secondary) }
            ForEach(store.overview?.items ?? []) { row in
                NavigationLink(value: row.route) { ChatRowView(row: row, icon: store.overview?.project(row.environmentId, row.projectId)?.icon) }
                    .swipeActions(edge: .leading, allowsFullSwipe: false) {
                        if row.canWrite && row.shelf == "snoozed" { Button("Wake", systemImage: "sun.max") { Task { await store.changeShelf(row, action: "wake") } }.tint(.orange) }
                        else if row.canSnooze && row.shelf == "active" { Button("Snooze", systemImage: "moon") { snooze = row }.tint(.orange) }
                    }
                    .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                        if row.canWrite { Button(row.shelf == "settled" ? "Reopen" : "Settle", systemImage: row.shelf == "settled" ? "arrow.uturn.backward" : "checkmark") { Task { await store.changeShelf(row, action: row.shelf == "settled" ? "reopen" : "settle") } }.tint(.green) }
                    }
                    .accessibilityAction(named: "Details") { details = row }
                    .accessibilityAction(named: row.shelf == "settled" ? "Reopen" : "Settle") { if row.canWrite { Task { await store.changeShelf(row, action: row.shelf == "settled" ? "reopen" : "settle") } } }
                    .accessibilityAction(named: row.shelf == "snoozed" ? "Wake" : "Snooze") { if row.canWrite && row.shelf == "snoozed" { Task { await store.changeShelf(row, action: "wake") } } else if row.canSnooze { snooze = row } }
            }
            if store.overview?.nextCursor != nil { Button("More chats") { Task { await store.refresh(more: true) } } }
            if store.shelf == "active" {
                Button("Snoozed \(store.overview?.counts.snoozed ?? 0)", systemImage: "moon") { selectShelf("snoozed") }
                Button("Settled \(store.overview?.counts.settled ?? 0)", systemImage: "checkmark.circle") { selectShelf("settled") }
                Button("Usage", systemImage: "gauge.with.dots.needle.67percent") { store.showUsage = true }
            } else { Button("Back to active chats") { selectShelf("active") } }
            Button("Quick chat defaults", systemImage: "bolt.fill") { quickSettings = true }
            Button("Refresh", systemImage: "arrow.clockwise") { Task { await store.refresh() } }
            Button("Enable notifications", systemImage: "bell") { Task { await store.enableNotifications() } }
            Button("Disconnect Watch", role: .destructive) { store.forget() }
        }
        .navigationTitle(store.shelf == "active" ? (store.overview?.projects.first { $0.id == store.scope }?.title ?? "Chats") : store.shelf.capitalized)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { Button("Scope", systemImage: "square.grid.2x2") { scopeSheet = true } }
            ToolbarItem(placement: .topBarTrailing) { Button("New chat", systemImage: "plus") { store.newChatPicksProject = false; store.showNewChat = true } }
        }
        .navigationDestination(isPresented: $store.showUsage) { UsageView() }
        .sheet(isPresented: $scopeSheet) { ScopeView() }
        .sheet(isPresented: $store.showNewChat) { NewChatView(pickProject: store.newChatPicksProject) }
        .sheet(isPresented: $store.showQuickChat) { QuickChatView() }
        .sheet(isPresented: $quickSettings) { QuickSettingsView() }
        #if DEBUG && targetEnvironment(simulator)
        // Simulator checks open screens through SIMCTL_CHILD_T3_WATCH_SIMULATOR_{NEW_CHAT,URL,CHAT}.
        .onAppear {
            let env = ProcessInfo.processInfo.environment
            if env["T3_WATCH_SIMULATOR_NEW_CHAT"] != nil { store.showNewChat = true }
            if let url = env["T3_WATCH_SIMULATOR_URL"].flatMap(URL.init(string:)) { store.open(url) }
            if let chat = env["T3_WATCH_SIMULATOR_CHAT"]?.split(separator: "/"), chat.count == 2 { store.path = [ChatRoute(environmentId: String(chat[0]), threadId: String(chat[1]), title: "Chat")] }
        }
        #endif
        .sheet(item: $snooze) { row in SnoozeView(row: row) }
        .sheet(item: $details) { row in DetailsView(row: row) }
        .overlay(alignment: .bottom) {
            if let undo = store.undo {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    if context.date < undo.until { Button("Undo") { Task { await store.changeShelf(undo.row, action: "undo", undoCommandId: undo.commandId) } }.buttonStyle(.borderedProminent).tint(.green) }
                }
            }
        }
        .task(id: "\(phase == .active && store.path.isEmpty)-\(store.scope ?? "all")-\(store.shelf)") {
            guard phase == .active && store.path.isEmpty else { return }
            repeat {
                await store.refresh()
                do { try await Task.sleep(for: .seconds(20)) } catch { return }
            } while !Task.isCancelled
        }
    }
    private func selectShelf(_ shelf: String) { store.shelf = shelf; store.overview = nil }
}
struct ChatRowView: View {
    let row: ChatRow
    var icon: ProjectIcon?
    @ScaledMetric(relativeTo: .body) private var titleSize = 16.0
    private var children: [ChildChat] { row.children ?? [] }
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(spacing: 8) {
                ProjectBadge(icon: icon, title: row.project)
                StatusIcon(status: row.status, live: row.live)
            }.frame(width: 22)
            VStack(alignment: .leading, spacing: 5) {
                Text(row.title).font(.system(size: titleSize, weight: .medium)).fixedSize(horizontal: false, vertical: true)
                if row.shelf == "snoozed", let wake = row.wake { Text("Wakes \(wake)").font(.footnote).foregroundStyle(.secondary) }
                if children.contains(where: { $0.shelf != "settled" }) { ChildSummary(children: children.filter { $0.shelf != "settled" }) }
            }
        }.padding(.vertical, 10).frame(minHeight: 64, alignment: .top)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(row.title). \(row.stateLabel). \(row.project) on \(row.environment). \(children.isEmpty ? "" : "\(children.count) nested chats. ")\(row.live ? "" : "Offline, updated \(row.asOf)")")
    }
}
/// One line under a parent: how many nested chats, and how many are working or need you.
struct ChildSummary: View {
    let children: [ChildChat]
    var body: some View {
        let working = children.filter { $0.status == "working" }.count
        let attention = children.filter { ChatStatus.needsYou($0.status) || $0.status == "failed" }.count
        HStack(spacing: 4) {
            Image(systemName: "arrow.turn.down.right")
            Text("\(children.count)")
            if working > 0 { Image(systemName: "gearshape.fill").foregroundStyle(.blue); Text("\(working)") }
            if attention > 0 { Image(systemName: "exclamationmark.circle.fill").foregroundStyle(.orange); Text("\(attention)") }
        }.font(.footnote).foregroundStyle(.secondary)
    }
}
struct ScopeView: View {
    @EnvironmentObject var store: WatchStore
    @Environment(\.dismiss) var dismiss
    var body: some View {
        NavigationStack {
            List {
                Button { store.choose(nil); dismiss() } label: { Label("All projects", systemImage: store.scope == nil ? "checkmark" : "square.grid.2x2") }
                ForEach(store.overview?.projects ?? []) { project in
                    Button { store.choose(project.id); dismiss() } label: { ProjectRow(project: project, subtitle: project.environment, selected: store.scope == project.id) }
                }
            }.navigationTitle("Projects")
        }
    }
}
struct SnoozeView: View {
    let row: ChatRow
    @EnvironmentObject var store: WatchStore
    @Environment(\.dismiss) var dismiss
    var body: some View {
        NavigationStack { List { ForEach([30, 60, 180], id: \.self) { minutes in Button("\(minutes) minutes") { Task { await store.changeShelf(row, action: "snooze", minutes: minutes); dismiss() } } } }.navigationTitle("Snooze") }
    }
}
struct DetailsView: View {
    let row: ChatRow
    @EnvironmentObject var store: WatchStore
    @Environment(\.dismiss) private var dismiss
    @State private var snooze = false
    private var model: WatchModel? { store.overview?.models?.first { $0.id == row.modelId } }
    var body: some View {
        NavigationStack {
            List {
                Text(row.title).font(.headline).fixedSize(horizontal: false, vertical: true)
                if let children = row.children, !children.isEmpty {
                    let open = children.filter { $0.shelf != "settled" }, settled = children.filter { $0.shelf == "settled" }
                    Section("Subagents and side chats") {
                        ForEach(open) { child in ChildChatLink(child: child) { openChild(child) } }
                        if !settled.isEmpty {
                            NavigationLink { List { ForEach(settled) { child in ChildChatLink(child: child) { openChild(child) } } }.navigationTitle("Settled") } label: { Label("Settled \(settled.count)", systemImage: "checkmark.circle").font(.footnote) }
                        }
                    }
                }
                if row.canWrite {
                    Button(row.shelf == "settled" ? "Reopen" : "Settle", systemImage: row.shelf == "settled" ? "arrow.uturn.backward" : "checkmark") { Task { await store.changeShelf(row, action: row.shelf == "settled" ? "reopen" : "settle") } }
                    if row.shelf == "snoozed" { Button("Wake now", systemImage: "sun.max") { Task { await store.changeShelf(row, action: "wake") } } }
                    else if row.canSnooze { Button("Snooze…", systemImage: "moon") { snooze = true } }
                }
                Label { Text(row.stateLabel) } icon: { StatusIcon(status: row.status, live: row.live) }
                Label { Text("\(row.project)\n\(row.environment)") } icon: { ProjectBadge(icon: store.overview?.project(row.environmentId, row.projectId)?.icon, title: row.project) }
                Label { Text(model?.title ?? row.model) } icon: { ProviderBadge(driver: model?.driver) }
                Text("\(row.shelf.capitalized) · updated \(row.asOf)").font(.footnote)
                if row.canWrite { if row.shelf != "snoozed" && !row.canSnooze { Text("Snooze is unavailable while this chat needs attention or is starting.").font(.footnote) } }
                else { Text(row.live ? "Read-only access" : "Offline. Writes are unavailable.") }
            }.navigationTitle("Details")
        }.sheet(isPresented: $snooze) { SnoozeView(row: row) }
    }
    private func openChild(_ child: ChildChat) {
        dismiss()
        store.path.append(child.route)
    }
}

struct ConversationView: View {
    let route: ChatRoute
    @EnvironmentObject var store: WatchStore
    @Environment(\.scenePhase) var phase
    @State private var conversation: Conversation?
    @State private var failure: String?
    @State private var compose = false
    @State private var speak = false
    @State private var details = false
    @State private var busy = false
    @State private var historyLoaded = false
    @State private var replyModelId: String?
    @State private var position: String?
    @State private var landed: String?
    /// Where the chat opens: a question waiting on you, else the latest answer.
    private var landing: String? { conversation.flatMap { $0.requests?.first?.requestId ?? $0.messages.landing } }
    var body: some View {
        ScrollViewReader { proxy in
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Color.clear.frame(height: 0).id("top")
                Text(conversation?.row.title ?? route.title).font(.headline).fixedSize(horizontal: false, vertical: true)
                if let failure { Text(failure).foregroundStyle(.orange); Button("Retry") { Task { await load() } } }
                if let c = conversation {
                    Text(c.row.live && failure == nil ? "Updated \(c.row.asOf)" : "Cached · as of \(c.row.asOf)").font(.footnote).foregroundStyle(.secondary)
                    if let parent = c.row.parent {
                        NavigationLink(value: ChatRoute(environmentId: parent.environmentId, threadId: parent.threadId, title: c.row.parentTitle ?? "Parent chat")) {
                            Label("\(parent.kind == "delegated" ? "Delegated by" : parent.kind == "side chat" ? "Side chat of" : "Subagent of") \(c.row.parentTitle ?? "parent chat")", systemImage: "arrow.turn.left.up").font(.footnote)
                        }
                    }
                    if c.nextCursor != nil { Button("Earlier messages") { Task { await load(earlier: true) } }.disabled(busy) }
                    ForEach(Array(c.messages.enumerated()), id: \.element.id) { index, message in
                        MessageRow(route: route, message: message, continues: index > 0 && c.messages[index - 1].role == message.role).equatable()
                    }
                    if c.messages.isEmpty { Text("No messages yet.").foregroundStyle(.secondary) }
                    // Below the latest answer, where the chat opens, so a question is never above the fold.
                    if let requests = c.requests, !requests.isEmpty {
                        ForEach(requests) { request in
                            PendingRequestCard(request: request, route: request.route(in: route), canWrite: c.row.canWrite) { await load() }.id(request.requestId)
                        }
                    } else if ["approval", "input"].contains(c.row.status), c.row.children?.contains(where: { ChatStatus.needsYou($0.status) }) == true {
                        Button { details = true } label: { Label("A subagent is waiting on you", systemImage: "ellipsis.circle").font(.footnote) }
                            .tint(WatchPalette.move)
                    } else if ["approval", "input", "request", "failed", "limited"].contains(c.row.status) { Label { Text(c.row.stateLabel) } icon: { StatusIcon(status: c.row.status) }.padding(8).background(.orange.opacity(0.15), in: RoundedRectangle(cornerRadius: 10)) }
                    Label { Text(c.row.stateLabel) } icon: { StatusIcon(status: c.row.status, live: c.row.live) }.font(.footnote).foregroundStyle(.secondary)
                    if let children = c.row.children?.filter({ $0.shelf != "settled" }), !children.isEmpty {
                        Button { details = true } label: { Label("\(children.count) side \(children.count == 1 ? "chat" : "chats") in ⋯", systemImage: "arrow.turn.down.right").font(.footnote).foregroundStyle(.secondary) }
                            .buttonStyle(.plain)
                    }
                    if c.row.live && !c.row.canWrite { Text("This chat is read-only from this Watch.").font(.footnote) }
                } else if failure == nil { ProgressView("Opening on \(route.environmentId)") }
                Color.clear.frame(height: 1).id("bottom")
            }
            .padding(.horizontal, 8)
            .scrollTargetLayout()
        }
        .scrollPosition(id: $position, anchor: .top)
        .onChange(of: landing, initial: true) { previous, landing in
            // Open on the latest answer, and follow new ones while you are reading the latest.
            guard let landing, previous == nil || position == previous || position == "bottom" || position == nil else { return }
            position = landing; landed = landing
            // The position alone is lost when it is set before the new rows are laid out.
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(150))
                if position == landing || position == nil { proxy.scrollTo(landing, anchor: .top); position = landing }
            }
        }
        }
        .navigationTitle(conversation?.row.title ?? route.title)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button("Details", systemImage: "ellipsis") { details = true }.disabled(conversation == nil) }
            ToolbarItemGroup(placement: .bottomBar) {
                Button("Type", systemImage: "keyboard") { speak = false; compose = true }
                MessageJumpButtons(up: { jump(-1) }, down: { jump(1) })
                Button("Speak", systemImage: "mic.fill") { speak = true; compose = true }.tint(.green)
            }
        }
        .sheet(isPresented: $compose) { DraftView(route: route, project: nil, row: conversation?.row, startWithVoice: speak, modelId: $replyModelId) }
        .sheet(isPresented: $details) { if let c = conversation { DetailsView(row: c.row) } }
        .task(id: phase == .active) {
            guard phase == .active else { return }
            if let data = UserDefaults.standard.data(forKey: "watch.chat.\(route.key)") { conversation = try? JSONDecoder().decode(Conversation.self, from: data); conversation?.row = conversation!.row.cached }
            repeat { await load(); do { try await Task.sleep(for: .seconds(10)) } catch { return } } while !Task.isCancelled
        }
    }
    /// Steps between your messages and the start of each agent answer, skipping the notes between
    /// tool calls. Up first returns to the start of the answer being read; down ends at the bottom.
    private func jump(_ step: Int) {
        let messages = conversation?.messages ?? []
        let requests = conversation?.requests?.map(\.requestId) ?? []
        let all = ["top"] + messages.map(\.id) + requests + ["bottom"]
        let stops = ["top"] + messages.anchors + requests + ["bottom"]
        let current = all.firstIndex(of: position ?? "") ?? (step > 0 ? 0 : all.count - 1)
        let order = stops.compactMap { all.firstIndex(of: $0) }
        let target: Int
        if step > 0 { target = order.first { $0 > current } ?? all.count - 1 }
        else if all[current] == "bottom" { target = order.dropLast().last ?? 0 }
        else {
            let start = order.last { $0 <= current } ?? 0
            target = start == current && landed == all[current] ? (order.last { $0 < current } ?? 0) : start
        }
        withAnimation(.easeOut(duration: 0.18)) { position = all[target] }
        landed = all[target]
        WKInterfaceDevice.current().play(.click)
    }
    private func load(earlier: Bool = false) async {
        guard !busy, let setup = store.api.setup else { return }; busy = true; defer { busy = false }
        do {
            let endpoint = route.endpoint + (earlier ? "?before=\((conversation?.nextCursor ?? "").urlComponent)" : "")
            var result: Conversation = try await store.api.request(endpoint, using: setup)
            guard store.api.setup == setup, !Task.isCancelled else { return }
            if let previous = conversation {
                if !earlier && historyLoaded { result.nextCursor = previous.nextCursor }
                let all = earlier ? result.messages + previous.messages : previous.messages + result.messages
                var seen = Set<String>(); result.messages = all.reversed().filter { seen.insert($0.id).inserted }.reversed().sorted { $0.position < $1.position }
            }
            if earlier { historyLoaded = true }
            conversation = result; failure = nil; store.gatewayAvailable = true
            if let data = try? JSONEncoder().encode(result) { UserDefaults.standard.set(data, forKey: "watch.chat.\(route.key)") }
            UserDefaults.standard.removeObject(forKey: "watch.pendingRoute")
        } catch {
            guard store.api.setup == setup, !Task.isCancelled, !error.isCancellation else { return }
            failure = error.localizedDescription
            if let status = (error as? WatchFailure)?.status, [401, 403, 404].contains(status) {
                conversation = nil
                UserDefaults.standard.removeObject(forKey: "watch.chat.\(route.key)")
                UserDefaults.standard.removeObject(forKey: "watch.pendingRoute")
            } else {
                conversation?.row = conversation!.row.cached
                store.gatewayAvailable = false
            }
        }
    }
}
struct ChildChatLink: View {
    let child: ChildChat
    let open: () -> Void
    var body: some View {
        Button(action: open) {
            HStack(alignment: .top, spacing: 6) {
                StatusIcon(status: child.status)
                VStack(alignment: .leading, spacing: 2) {
                    Text(child.title).font(.footnote).lineLimit(3)
                    Text(child.kind == "delegated" ? "Delegated · \(child.environment)" : child.kind.capitalized).font(.caption2).foregroundStyle(.secondary)
                }
            }
        }
    }
}
/// One message; equatable so scrolling, which moves the scroll position, never re-renders it.
struct MessageRow: View, Equatable {
    let route: ChatRoute
    let message: WatchMessage
    let continues: Bool
    static func == (a: Self, b: Self) -> Bool { a.message == b.message && a.continues == b.continues && a.route == b.route }
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            if !continues { Text(message.role).font(.caption).foregroundStyle(message.role == "You" ? WatchPalette.stand : .secondary) }
            ForEach(message.images ?? [], id: \.id) { MessageImageView(route: route, image: $0) }
            if !message.text.isEmpty {
                // Notes between tool calls read quieter than the answer.
                if message.isCommentary { LongMessageText(text: message.text).font(.footnote).foregroundStyle(.secondary) }
                else { LongMessageText(text: message.text) }
            }
        }
    }
}
struct LongMessageText: View {
    let text: String
    @State private var length = 4000
    var body: some View {
        MarkdownText(text: String(text.prefix(length)))
        if text.count > length { Button("Continue reading") { length += 4000 } }
    }
}
/// Renders the block markdown agents write (headings, lists, quotes, code) with inline styling.
struct MarkdownText: View {
    let blocks: [MarkdownBlock]
    init(text: String) { blocks = MarkdownBlock.cached(text) }
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                switch block {
                case .heading(let value): inline(value).font(.headline)
                case .paragraph(let value): inline(value)
                case .item(let marker, let value, let depth):
                    HStack(alignment: .firstTextBaseline, spacing: 4) { Text(marker).foregroundStyle(.secondary); inline(value) }.padding(.leading, CGFloat(depth) * 8)
                case .quote(let value): inline(value).foregroundStyle(.secondary).padding(.leading, 6).overlay(alignment: .leading) { Rectangle().fill(.secondary).frame(width: 2) }
                case .code(let value): Text(value).font(.system(.footnote, design: .monospaced)).padding(4).frame(maxWidth: .infinity, alignment: .leading).background(.gray.opacity(0.2), in: RoundedRectangle(cornerRadius: 6))
                case .rule: Divider()
                }
            }
        }.fixedSize(horizontal: false, vertical: true)
    }
    private func inline(_ value: String) -> Text {
        Text((try? AttributedString(markdown: value, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(value))
    }
}
enum MarkdownBlock: Equatable {
    case heading(String), paragraph(String), item(String, String, Int), quote(String), code(String), rule
    @MainActor private static var cache: [String: [MarkdownBlock]] = [:]
    @MainActor static func cached(_ text: String) -> [MarkdownBlock] {
        if let hit = cache[text] { return hit }
        if cache.count > 300 { cache.removeAll() }
        let blocks = parse(text)
        cache[text] = blocks
        return blocks
    }
    static func parse(_ text: String) -> [MarkdownBlock] {
        var blocks: [MarkdownBlock] = [], paragraph: [String] = [], code: [String]?
        func flush() { if !paragraph.isEmpty { blocks.append(.paragraph(paragraph.joined(separator: "\n"))); paragraph = [] } }
        for raw in text.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("```") {
                if let lines = code { blocks.append(.code(lines.joined(separator: "\n"))); code = nil } else { flush(); code = [] }
                continue
            }
            if code != nil { code?.append(raw); continue }
            let depth = raw.prefix { $0 == " " }.count / 2
            if line.isEmpty { flush() }
            else if line.count >= 3, line.allSatisfy({ $0 == "-" || $0 == "*" || $0 == "_" }) { flush(); blocks.append(.rule) }
            else if line.hasPrefix("#") { flush(); blocks.append(.heading(line.drop { $0 == "#" }.trimmingCharacters(in: .whitespaces))) }
            else if ["- ", "* ", "+ "].contains(where: line.hasPrefix) {
                flush()
                var value = String(line.dropFirst(2))
                if value.hasPrefix("[ ] ") || value.hasPrefix("[x] ") { blocks.append(.item(value.hasPrefix("[x]") ? "☑" : "☐", String(value.dropFirst(4)), depth)); continue }
                value = value.trimmingCharacters(in: .whitespaces)
                blocks.append(.item("•", value, depth))
            }
            else if let marker = line.range(of: #"^\d+[.)] "#, options: .regularExpression) { flush(); blocks.append(.item(line[marker].trimmingCharacters(in: .whitespaces), String(line[marker.upperBound...]), depth)) }
            else if line.hasPrefix(">") { flush(); blocks.append(.quote(line.drop { $0 == ">" || $0 == " " }.description)) }
            else if line.hasPrefix("|") {
                // Tables are too wide for the Watch, so each row reads as one line.
                if line.allSatisfy({ "|-: ".contains($0) }) { continue }
                paragraph.append(line.split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: " · "))
            }
            else { paragraph.append(line) }
        }
        if let lines = code { blocks.append(.code(lines.joined(separator: "\n"))) }
        flush()
        return blocks
    }
}
struct ModelButton: View {
    let model: WatchModel?
    let fallback: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack {
                ProviderBadge(driver: model?.driver, size: 22)
                VStack(alignment: .leading) {
                    Text(model?.title ?? fallback).lineLimit(2)
                    Text(model?.providerName ?? "Choose model").font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                }
            }
        }.accessibilityLabel("Model, \(model.map { "\($0.title), \($0.providerName)" } ?? fallback)")
    }
}
/// Providers first, then that provider's favorites, so the long model list stays one tap away.
struct ModelPickerView: View {
    let models: [WatchModel]
    let selected: String?
    let choose: (WatchModel) -> Void
    private var providers: [(name: String, models: [WatchModel])] {
        var order: [String] = []
        for model in models where !order.contains(model.providerName) { order.append(model.providerName) }
        return order.map { name in (name, models.filter { $0.providerName == name }) }
    }
    var body: some View {
        NavigationStack {
            List {
                let favored = providers.filter { $0.models.contains { $0.favorite == true } }
                let others = providers.filter { !$0.models.contains { $0.favorite == true } }
                ForEach(favored, id: \.name) { provider in link(provider) }
                if !others.isEmpty { Section(favored.isEmpty ? "Providers" : "More providers") { ForEach(others, id: \.name) { provider in link(provider) } } }
            }.navigationTitle("Provider")
        }
    }
    private func link(_ provider: (name: String, models: [WatchModel])) -> some View {
        let favorites = provider.models.filter { $0.favorite == true }
        let current = provider.models.first { $0.id == selected }
        return NavigationLink {
            List {
                ForEach(favorites.isEmpty ? provider.models : favorites) { row($0) }
                if !favorites.isEmpty && favorites.count < provider.models.count {
                    NavigationLink("All \(provider.models.count) models") { List { ForEach(provider.models) { row($0) } }.navigationTitle(provider.name) }
                }
            }.navigationTitle(provider.name)
        } label: {
            HStack(spacing: 8) {
            ProviderBadge(driver: provider.models.first?.driver, size: 22)
            VStack(alignment: .leading) {
                Text(provider.name).lineLimit(2)
                Text(current?.title ?? (favorites.isEmpty ? "\(provider.models.count) models" : favorites.map(\.title).joined(separator: ", "))).font(.footnote).foregroundStyle(current == nil ? Color.secondary : Color.green).lineLimit(2)
            }
            }
        }
    }
    private func row(_ model: WatchModel) -> some View {
        Button { choose(model) } label: {
            HStack {
                Text(model.title).fixedSize(horizontal: false, vertical: true)
                Spacer()
                if model.id == selected { Image(systemName: "checkmark").foregroundStyle(.green) }
                else if model.favorite == true { Image(systemName: "star.fill").font(.footnote).foregroundStyle(.yellow) }
            }
        }
    }
}
struct ProjectRow: View {
    let project: WatchProject
    var subtitle: String?
    var selected = false
    var body: some View {
        HStack(spacing: 8) {
            ProjectBadge(icon: project.icon, title: project.title, size: 26)
            VStack(alignment: .leading) {
                Text(project.title).fixedSize(horizontal: false, vertical: true)
                if let subtitle { Text(subtitle).font(.footnote).foregroundStyle(.secondary) }
            }
            Spacer(minLength: 0)
            if selected { Image(systemName: "checkmark").foregroundStyle(.green) }
        }
    }
}
/// Environment choice, then that environment's projects ("No project" first, then most recently used).
struct ProjectList: View {
    let projects: [WatchProject]
    let selected: String?
    let choose: (WatchProject) -> Void
    @State private var environmentId: String?
    private var environments: [(id: String, name: String)] {
        var seen = Set<String>()
        return projects.filter { seen.insert($0.environmentId).inserted }.map { ($0.environmentId, $0.environment) }
    }
    private var current: String? {
        let wanted = environmentId ?? projects.first { $0.id == selected }?.environmentId ?? UserDefaults.standard.string(forKey: "watch.newChatEnvironment")
        return environments.contains { $0.id == wanted } ? wanted : environments.first?.id
    }
    var body: some View {
        if environments.count > 1 {
            Picker(selection: Binding(get: { current ?? "" }, set: { environmentId = $0; UserDefaults.standard.set($0, forKey: "watch.newChatEnvironment") })) {
                ForEach(environments, id: \.id) { Label($0.name, systemImage: "desktopcomputer").tag($0.id) }
            } label: { Label("Environment", systemImage: "desktopcomputer") }.pickerStyle(.navigationLink)
        }
        ForEach(projects.filter { $0.environmentId == current }) { p in
            Button { choose(p) } label: { ProjectRow(project: p, selected: p.id == selected) }
        }
    }
}
struct NewChatView: View {
    var pickProject = false
    @EnvironmentObject var store: WatchStore
    @State private var projectId: String?
    @State private var modelId: String?
    @State private var speak = false
    @State private var draft = false
    @State private var choosingModel = false
    private var projects: [WatchProject] { store.overview?.projects ?? [] }
    private var multipleEnvironments: Bool { Set(projects.map(\.environmentId)).count > 1 }
    // Read through the store so a refreshed overview replaces cached project state.
    private var project: WatchProject? { projects.first { $0.id == projectId } }
    private var models: [WatchModel] { store.overview?.models(environmentId: project?.environmentId, projectId: project?.projectId) ?? [] }
    private var model: WatchModel? { models.first { $0.id == (modelId ?? project?.defaultModelId) } }
    var body: some View {
        NavigationStack {
            List {
                if let project {
                    Button { projectId = nil; modelId = nil } label: {
                        ProjectRow(project: project, subtitle: multipleEnvironments ? project.environment : "Change project")
                    }.accessibilityHint("Change project")
                    if models.isEmpty { Text(project.model).font(.footnote) }
                    else { ModelButton(model: model, fallback: "Choose model") { choosingModel = true } }
                } else {
                    ProjectList(projects: projects, selected: nil) { projectId = $0.id; modelId = nil }
                    if store.overview == nil { ProgressView() }
                }
            }
            .navigationTitle(project == nil ? "Project" : "New chat")
            .toolbar {
                if project != nil {
                    ToolbarItemGroup(placement: .bottomBar) {
                        Button("Type", systemImage: "keyboard") { speak = false; draft = true }
                        Spacer()
                        Button("Speak", systemImage: "mic.fill") { speak = true; draft = true }.tint(.green)
                    }
                }
            }
            .onAppear {
                // The filtered project wins; otherwise start where the last Watch chat started.
                if !pickProject, projectId == nil {
                    projectId = [store.scope, store.lastProject].compactMap { $0 }.first { id in projects.contains { $0.id == id } }
                }
                #if DEBUG && targetEnvironment(simulator)
                if ProcessInfo.processInfo.environment["T3_WATCH_SIMULATOR_NEW_CHAT"] == "draft", projectId != nil { draft = true }
                if ProcessInfo.processInfo.environment["T3_WATCH_SIMULATOR_NEW_CHAT"] == "models", projectId != nil { choosingModel = true }
                #endif
            }
            .task { await store.refresh() }
            .sheet(isPresented: $choosingModel) { ModelPickerView(models: models, selected: model?.id) { modelId = $0.id; choosingModel = false } }
            .sheet(isPresented: $draft) { if let project { DraftView(route: nil, project: project, row: nil, startWithVoice: speak, modelId: $modelId) } }
        }
    }
}

/// Previous and next message start, in one capsule between Type and Speak.
struct MessageJumpButtons: View {
    let up: () -> Void
    let down: () -> Void
    var body: some View {
        HStack(spacing: 0) {
            Button(action: up) { Image(systemName: "chevron.up").frame(width: 38, height: 34) }.accessibilityLabel("Previous message")
            Divider().frame(height: 18)
            Button(action: down) { Image(systemName: "chevron.down").frame(width: 38, height: 34) }.accessibilityLabel("Next message")
        }
        .buttonStyle(.plain)
        .font(.system(size: 15, weight: .semibold))
        .background(.thinMaterial, in: Capsule())
    }
}
/// A chat image, shrunk by the gateway; kept in memory while the app runs.
struct MessageImageView: View {
    let route: ChatRoute
    let image: MessageImage
    @EnvironmentObject var store: WatchStore
    @State private var loaded: UIImage?
    @State private var failed = false
    private static let cache = NSCache<NSString, UIImage>()
    var body: some View {
        Group {
            if let loaded { Image(uiImage: loaded).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 8)) }
            else if failed { Label("Image unavailable", systemImage: "photo").font(.footnote).foregroundStyle(.secondary) }
            else { RoundedRectangle(cornerRadius: 8).fill(.gray.opacity(0.2)).frame(height: 90).overlay(ProgressView()) }
        }
        .accessibilityLabel("Image")
        .task(id: image.id) {
            let key = "\(route.key)/\(image.id)" as NSString
            if let cached = Self.cache.object(forKey: key) { loaded = cached; return }
            do {
                let data = try await store.api.data(route.endpoint + "/image?id=\(image.id.urlComponent)")
                guard let decoded = UIImage(data: data) else { failed = true; return }
                Self.cache.setObject(decoded, forKey: key)
                loaded = decoded
            } catch { if !error.isCancellation { failed = true } }
        }
    }
}
