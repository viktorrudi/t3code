import SwiftUI
import WatchKit

/// Answers an approval or question in place. A single single-choice question sends on tap; anything
/// longer collects every answer first, so one stray tap never sends half an answer.
struct PendingRequestCard: View {
    let request: PendingRequest
    let route: ChatRoute
    let canWrite: Bool
    let onSent: () async -> Void
    @EnvironmentObject var store: WatchStore
    @State private var picks: [String: [String]] = [:]
    @State private var custom: [String: String] = [:]
    @State private var commandId = UUID().uuidString
    @State private var busy = false
    @State private var failure: String?
    @State private var expanded = false

    private var instant: Bool {
        request.questions.count == 1 && !request.questions[0].multiSelect && !request.questions[0].options.isEmpty
    }
    private var enabled: Bool { canWrite && request.canAnswer && !busy }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let from = request.from {
                NavigationLink(value: route) { Label("Subagent · \(from)", systemImage: "arrow.turn.down.right").font(.caption2).lineLimit(2) }
                    .buttonStyle(.plain).foregroundStyle(.secondary)
            }
            Label(request.title, systemImage: request.kind == "approval" ? "hand.raised.fill" : "questionmark.bubble.fill")
                .font(.headline).foregroundStyle(WatchPalette.move)
            if let detail = request.detail {
                Text(detail).font(.system(.footnote, design: .monospaced)).lineLimit(expanded ? nil : 6)
                    .onTapGesture { expanded.toggle() }
            }
            if request.kind == "approval" {
                ForEach(request.options, id: \.decision) { option in
                    Button { Task { await send(["decision": option.decision]) } } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(option.label).frame(maxWidth: .infinity, alignment: .leading)
                            if let warning = option.warning { Text(warning).font(.caption2).foregroundStyle(.orange) }
                        }
                    }
                    .tint(option.decision == "decline" || option.decision == "cancel" ? WatchPalette.move : option.decision == "accept" ? WatchPalette.exercise : WatchPalette.stand)
                    .disabled(!enabled)
                }
            } else {
                ForEach(request.questions) { question in questionView(question) }
                if !instant {
                    Button { Task { await send(["answers": answers]) } } label: { Label("Send answer", systemImage: "paperplane.fill").frame(maxWidth: .infinity) }
                        .tint(WatchPalette.exercise).disabled(!enabled || !complete)
                }
            }
            if request.dismissible {
                Button("Dismiss") { Task { await send(["dismiss": true]) } }.disabled(!enabled)
            }
            if busy { ProgressView() }
            if let failure { Text(failure).font(.footnote).foregroundStyle(.orange) }
            if !request.canAnswer { Text("The agent can no longer take an answer here.").font(.footnote).foregroundStyle(.secondary) }
            else if !canWrite { Text("Answering needs a Watch with write access.").font(.footnote).foregroundStyle(.secondary) }
        }
        .padding(8)
        .background(WatchPalette.move.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
        .onAppear { for q in request.questions where custom[q.id] == nil { if let initial = q.initialAnswer { custom[q.id] = initial } } }
    }

    @ViewBuilder private func questionView(_ q: PendingRequest.Question) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if request.questions.count > 1 || q.header != request.title { Text(q.header).font(.caption).foregroundStyle(.secondary) }
            Text(q.question).fixedSize(horizontal: false, vertical: true)
            ForEach(q.options, id: \.value) { choice in
                let selected = picks[q.id]?.contains(choice.value) == true
                Button {
                    if instant { Task { await send(["answers": [q.id: choice.value]]) }; return }
                    var current = picks[q.id] ?? []
                    if q.multiSelect { if selected { current.removeAll { $0 == choice.value } } else { current.append(choice.value) } }
                    else { current = [choice.value] }
                    picks[q.id] = current
                    custom[q.id] = nil
                } label: {
                    HStack(alignment: .top) {
                        if !instant { Image(systemName: q.multiSelect ? (selected ? "checkmark.square.fill" : "square") : (selected ? "largecircle.fill.circle" : "circle")).foregroundStyle(selected ? WatchPalette.exercise : .secondary) }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(choice.label)
                            if choice.description != choice.label { Text(choice.description).font(.caption2).foregroundStyle(.secondary).lineLimit(3) }
                        }
                        Spacer(minLength: 0)
                    }
                }
                .disabled(!enabled)
            }
            if q.allowCustomAnswer {
                TextField(q.options.isEmpty ? "Answer" : "Other answer", text: Binding(get: { custom[q.id] ?? "" }, set: { custom[q.id] = $0; if !$0.trimmingCharacters(in: .whitespaces).isEmpty { picks[q.id] = nil } }))
                    .disabled(!enabled)
                if instant, let text = custom[q.id], !text.trimmingCharacters(in: .whitespaces).isEmpty {
                    Button { Task { await send(["answers": answers]) } } label: { Label("Send", systemImage: "paperplane.fill").frame(maxWidth: .infinity) }
                        .tint(WatchPalette.exercise).disabled(!enabled)
                }
            }
        }
    }

    private var answers: [String: Any] {
        var result: [String: Any] = [:]
        for q in request.questions {
            if let text = custom[q.id]?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty { result[q.id] = text }
            else if let values = picks[q.id], !values.isEmpty { result[q.id] = q.multiSelect ? values : values[0] }
        }
        return result
    }
    private var complete: Bool { request.questions.allSatisfy { !$0.required || answers[$0.id] != nil } }

    private func send(_ fields: [String: Any]) async {
        guard enabled else { return }
        busy = true; failure = nil
        defer { busy = false }
        var body = fields
        body["commandId"] = commandId
        body["requestId"] = request.requestId
        do {
            let _: Sent = try await store.api.post(route.endpoint + "/respond", body)
            WKInterfaceDevice.current().play(.success)
            commandId = UUID().uuidString
            store.reloadGlance()
            await onSent()
        } catch {
            WKInterfaceDevice.current().play(.failure)
            failure = error.localizedDescription
            // A rejected answer was never applied, so the next attempt is a new command.
            if let status = (error as? WatchFailure)?.status, (400..<500).contains(status) { commandId = UUID().uuidString }
        }
    }
}

/// Apple's Activity ring colors, shared by the app and its complications.
enum WatchPalette {
    static let move = Color(red: 250 / 255, green: 17 / 255, blue: 79 / 255)
    static let exercise = Color(red: 166 / 255, green: 255 / 255, blue: 0)
    static let stand = Color(red: 30 / 255, green: 234 / 255, blue: 239 / 255)
}
