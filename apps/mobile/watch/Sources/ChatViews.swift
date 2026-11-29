import SwiftUI

struct OverviewView: View {
    @EnvironmentObject var store: WatchStore
    @Environment(\.scenePhase) private var phase
    @State private var scopeSheet = false
    @State private var snooze: ChatRow?
    @State private var details: ChatRow?
    var body: some View {
        List {
            if let error = store.error { Text(error).font(.footnote).foregroundStyle(.orange); Button("Retry") { Task { await store.refresh() } } }
            ForEach(store.overview?.environments.filter { !$0.live } ?? [], id: \.name) { env in Text("\(env.name) offline · updated \(env.asOf)").font(.footnote).foregroundStyle(.orange) }
            if store.loading && store.overview == nil { ProgressView("Loading chats") }
            if let overview = store.overview, overview.items.isEmpty { Text("No \(store.shelf == "active" ? "active" : store.shelf) chats in this scope.").foregroundStyle(.secondary) }
            ForEach(store.overview?.items ?? []) { row in
                NavigationLink(value: row.route) { ChatRowView(row: row) }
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
            } else { Button("Back to active chats") { selectShelf("active") } }
            Button("Refresh", systemImage: "arrow.clockwise") { Task { await store.refresh() } }
            Button("Enable notifications", systemImage: "bell") { Task { await store.enableNotifications() } }
            Button("Disconnect Watch", role: .destructive) { store.forget() }
        }
        .navigationTitle(store.shelf == "active" ? (store.overview?.projects.first { $0.id == store.scope }?.title ?? "Chats") : store.shelf.capitalized)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { Button("Scope", systemImage: "square.grid.2x2") { scopeSheet = true } }
            ToolbarItem(placement: .topBarTrailing) { Button("New chat", systemImage: "plus") { store.newChatPicksProject = false; store.showNewChat = true } }
        }
        .sheet(isPresented: $scopeSheet) { ScopeView() }
        .sheet(isPresented: $store.showNewChat) { NewChatView(pickProject: store.newChatPicksProject) }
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
    @ScaledMetric(relativeTo: .body) private var titleSize = 16.0
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(spacing: 8) {
                Text(String(row.project.prefix(1))).font(.caption.bold()).frame(width: 22, height: 22).background(.indigo, in: RoundedRectangle(cornerRadius: 6))
                Image(systemName: row.symbol).foregroundStyle(row.status == "approval" || row.status == "input" ? .orange : row.status == "failed" ? .red : .green)
                    .overlay(alignment: .bottomTrailing) { if !row.live { Image(systemName: "clock.fill").font(.system(size: 8)).background(.black, in: Circle()) } }
            }.frame(width: 22)
            VStack(alignment: .leading, spacing: 5) {
                Text(row.title).font(.system(size: titleSize, weight: .medium)).fixedSize(horizontal: false, vertical: true)
                if row.shelf == "snoozed", let wake = row.wake { Text("Wakes \(wake)").font(.footnote).foregroundStyle(.secondary) }
            }
        }.padding(.vertical, 10).frame(minHeight: 64, alignment: .top)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(row.title). \(row.stateLabel). \(row.project) on \(row.environment). \(row.live ? "" : "Offline, updated \(row.asOf)")")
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
                    Button { store.choose(project.id); dismiss() } label: {
                        VStack(alignment: .leading) { Text(project.title).fixedSize(horizontal: false, vertical: true); Text(project.environment).font(.footnote).foregroundStyle(.secondary); if store.scope == project.id { Image(systemName: "checkmark") } }
                    }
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
    @State private var snooze = false
    var body: some View {
        NavigationStack {
            List {
                Text(row.title).font(.headline).fixedSize(horizontal: false, vertical: true)
                if row.canWrite {
                    Button(row.shelf == "settled" ? "Reopen" : "Settle", systemImage: row.shelf == "settled" ? "arrow.uturn.backward" : "checkmark") { Task { await store.changeShelf(row, action: row.shelf == "settled" ? "reopen" : "settle") } }
                    if row.shelf == "snoozed" { Button("Wake now", systemImage: "sun.max") { Task { await store.changeShelf(row, action: "wake") } } }
                    else if row.canSnooze { Button("Snooze…", systemImage: "moon") { snooze = true } }
                }
                Text(row.stateLabel)
                Text("\(row.project)\n\(row.environment)\n\(row.model)")
                Text("\(row.shelf.capitalized) · updated \(row.asOf)").font(.footnote)
                if row.canWrite { if row.shelf != "snoozed" && !row.canSnooze { Text("Snooze is unavailable while this chat needs attention or is starting.").font(.footnote) } }
                else { Text(row.live ? "Read-only access" : "Offline. Writes are unavailable.") }
            }.navigationTitle("Details")
        }.sheet(isPresented: $snooze) { SnoozeView(row: row) }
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
    var body: some View {
        ScrollViewReader { proxy in
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text(conversation?.row.title ?? route.title).font(.headline).fixedSize(horizontal: false, vertical: true)
                if let failure { Text(failure).foregroundStyle(.orange); Button("Retry") { Task { await load() } } }
                if let c = conversation {
                    Text(c.row.live && failure == nil ? "Updated \(c.row.asOf)" : "Cached · as of \(c.row.asOf)").font(.footnote).foregroundStyle(.secondary)
                    if ["approval", "input", "request", "failed", "limited"].contains(c.row.status) { Label(c.row.stateLabel, systemImage: c.row.symbol).padding(8).background(.orange.opacity(0.15), in: RoundedRectangle(cornerRadius: 10)) }
                    if c.nextCursor != nil { Button("Earlier messages") { Task { await load(earlier: true) } }.disabled(busy) }
                    ForEach(c.messages) { message in
                        VStack(alignment: .leading, spacing: 5) {
                            Text(message.role).font(.caption).foregroundStyle(.secondary)
                            LongMessageText(text: message.text)
                        }
                    }
                    if c.messages.isEmpty { Text("No messages yet.").foregroundStyle(.secondary) }
                    Text(c.row.stateLabel).font(.footnote).foregroundStyle(.secondary)
                    if c.row.live && !c.row.canWrite { Text("This chat is read-only from this Watch.").font(.footnote) }
                } else if failure == nil { ProgressView("Opening on \(route.environmentId)") }
                Color.clear.frame(height: 1).id("bottom")
            }.padding(.horizontal, 8)
        }
        .onChange(of: conversation?.messages.last?.id, initial: true) { _, last in if last != nil { proxy.scrollTo("bottom", anchor: .bottom) } }
        }
        .navigationTitle("Chat")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button("Details", systemImage: "ellipsis") { details = true }.disabled(conversation == nil) }
            ToolbarItemGroup(placement: .bottomBar) {
                Button("Type", systemImage: "keyboard") { speak = false; compose = true }
                Spacer()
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
    init(text: String) { blocks = MarkdownBlock.parse(text) }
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
                Image(systemName: "cpu").foregroundStyle(.secondary)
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
            VStack(alignment: .leading) {
                Text(provider.name).lineLimit(2)
                Text(current?.title ?? (favorites.isEmpty ? "\(provider.models.count) models" : favorites.map(\.title).joined(separator: ", "))).font(.footnote).foregroundStyle(current == nil ? Color.secondary : Color.green).lineLimit(2)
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
struct NewChatView: View {
    var pickProject = false
    @EnvironmentObject var store: WatchStore
    @State private var projectId: String?
    @State private var modelId: String?
    @State private var environmentId = UserDefaults.standard.string(forKey: "watch.newChatEnvironment")
    @State private var speak = false
    @State private var draft = false
    @State private var choosingModel = false
    private var projects: [WatchProject] { store.overview?.projects ?? [] }
    private var environments: [(id: String, name: String)] {
        var seen = Set<String>()
        return projects.filter { seen.insert($0.environmentId).inserted }.map { ($0.environmentId, $0.environment) }
    }
    private var currentEnvironment: String? { environments.contains { $0.id == environmentId } ? environmentId : environments.first?.id }
    // Read through the store so a refreshed overview replaces cached project state.
    private var project: WatchProject? { projects.first { $0.id == projectId } }
    private var models: [WatchModel] { store.overview?.models(environmentId: project?.environmentId, projectId: project?.projectId) ?? [] }
    private var model: WatchModel? { models.first { $0.id == (modelId ?? project?.defaultModelId) } }
    var body: some View {
        NavigationStack {
            List {
                if let project {
                    Button { projectId = nil; modelId = nil } label: {
                        VStack(alignment: .leading) {
                            Text(project.title).font(.headline).fixedSize(horizontal: false, vertical: true)
                            Text(environments.count > 1 ? project.environment : "Change project").font(.footnote).foregroundStyle(.secondary)
                        }
                    }.accessibilityHint("Change project")
                    if models.isEmpty { Text(project.model).font(.footnote) }
                    else { ModelButton(model: model, fallback: "Choose model") { choosingModel = true } }
                } else {
                    if environments.count > 1 {
                        Picker("Environment", selection: Binding(get: { currentEnvironment ?? "" }, set: { environmentId = $0; UserDefaults.standard.set($0, forKey: "watch.newChatEnvironment") })) {
                            ForEach(environments, id: \.id) { Text($0.name).tag($0.id) }
                        }.pickerStyle(.navigationLink)
                    }
                    ForEach(projects.filter { $0.environmentId == currentEnvironment }) { p in
                        Button { projectId = p.id; modelId = nil } label: { Text(p.title).fixedSize(horizontal: false, vertical: true) }
                    }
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
                if !pickProject, projectId == nil, let scope = store.scope, projects.contains(where: { $0.id == scope }) { projectId = scope }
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
