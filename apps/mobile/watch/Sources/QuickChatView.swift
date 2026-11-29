import SwiftUI

/// Opened by the Quick chat complication: dictation starts at once, then Start chat leads,
/// with the project and model from Quick chat defaults still changeable.
struct QuickChatView: View {
    @EnvironmentObject var store: WatchStore
    @State private var projectId: String?
    @State private var modelId: String?
    @State private var choosingProject = false
    private var projects: [WatchProject] { store.overview?.projects ?? [] }
    private var project: WatchProject? { projects.first { $0.id == projectId } }
    var body: some View {
        Group {
            if let project {
                DraftView(route: nil, project: project, row: nil, startWithVoice: true, modelId: $modelId, draftKey: "quick") { choosingProject = true }
            } else if store.overview == nil {
                ProgressView("Connecting")
            } else {
                Text("No project is available on your Macs.").foregroundStyle(.secondary)
            }
        }
        .onAppear(perform: resolve)
        .onChange(of: projects.count) { resolve() }
        .sheet(isPresented: $choosingProject) {
            NavigationStack {
                List { ProjectList(projects: projects, selected: projectId) { projectId = $0.id; modelId = nil; choosingProject = false } }.navigationTitle("Project")
            }
        }
        .task { await store.refresh() }
    }
    private func resolve() {
        guard projectId == nil else { return }
        projectId = [store.quickProject, store.lastProject].compactMap { $0 }.first { id in projects.contains { $0.id == id } } ?? projects.first?.id
        guard let project, let quickModel = store.quickModel else { return }
        if store.overview?.models(environmentId: project.environmentId, projectId: project.projectId).contains(where: { $0.id == quickModel }) == true { modelId = quickModel }
    }
}

struct QuickChatSettingsRows: View {
    @EnvironmentObject var store: WatchStore
    @Binding var choosingProject: Bool
    @Binding var choosingModel: Bool
    let project: WatchProject?
    let models: [WatchModel]
    var body: some View {
        Section("Project") {
            Button { choosingProject = true } label: {
                if let project { ProjectRow(project: project, subtitle: project.environment) }
                else { Label { VStack(alignment: .leading) { Text("Last used"); Text("Where your last Watch chat started").font(.footnote).foregroundStyle(.secondary) } } icon: { Image(systemName: "clock.arrow.circlepath") } }
            }
        }
        Section("Model") {
            if project != nil {
                ModelButton(model: models.first { $0.id == (store.quickModel ?? project?.defaultModelId) }, fallback: "Project's last model") { choosingModel = true }
                if store.quickModel != nil { Button("Use project's last model", systemImage: "arrow.uturn.backward") { store.quickModel = nil } }
            } else {
                Text("Uses the model of the project's last chat.").font(.footnote).foregroundStyle(.secondary)
            }
        }
    }
}

struct QuickSettingsView: View {
    @EnvironmentObject var store: WatchStore
    @State private var choosingProject = false
    @State private var choosingModel = false
    private var projects: [WatchProject] { store.overview?.projects ?? [] }
    private var project: WatchProject? { projects.first { $0.id == store.quickProject } }
    private var models: [WatchModel] { project.map { store.overview?.models(environmentId: $0.environmentId, projectId: $0.projectId) ?? [] } ?? [] }
    var body: some View {
        NavigationStack {
            List {
                QuickChatSettingsRows(choosingProject: $choosingProject, choosingModel: $choosingModel, project: project, models: models)
                Text("Add the Quick chat complication to your watch face. It starts dictation right away; when you stop, tap Start chat. You can still change these before starting.").font(.footnote).foregroundStyle(.secondary)
            }
            .navigationTitle("Quick chat")
            .sheet(isPresented: $choosingProject) {
                NavigationStack {
                    List {
                        Button { store.quickProject = nil; store.quickModel = nil; choosingProject = false } label: { Label("Last used", systemImage: store.quickProject == nil ? "checkmark" : "clock.arrow.circlepath") }
                        ProjectList(projects: projects, selected: store.quickProject) { store.quickProject = $0.id; store.quickModel = nil; choosingProject = false }
                    }.navigationTitle("Project")
                }
            }
            .sheet(isPresented: $choosingModel) { ModelPickerView(models: models, selected: store.quickModel ?? project?.defaultModelId) { store.quickModel = $0.id; choosingModel = false } }
        }
    }
}
