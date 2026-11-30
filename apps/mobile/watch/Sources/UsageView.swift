import SwiftUI

/// Every provider account's limits, one bar per window, colored as on the iPhone Usage screen.
struct UsageView: View {
    @EnvironmentObject var store: WatchStore
    @Environment(\.scenePhase) private var phase
    @State private var report: UsageReport?
    @State private var failure: String?
    var body: some View {
        List {
            if let failure { Text(failure).font(.footnote).foregroundStyle(.orange) }
            if report == nil && failure == nil { ProgressView() }
            if let report {
                if report.accounts.isEmpty { Text("No provider reports usage limits.").foregroundStyle(.secondary) }
                if let rings = report.rings, !rings.isEmpty {
                    Section("Rings, outside in") { ForEach(Array(rings.enumerated()), id: \.offset) { _, ring in RingLegend(ring: ring, color: Color(hex: report.accounts.first { $0.name == ring.name }?.color ?? "#8b8b8b")) } }
                }
                ForEach(report.accounts) { account in
                    Section { ForEach(account.windows, id: \.label) { UsageBar(window: $0, color: Color(hex: account.color)) } } header: {
                        HStack(spacing: 6) {
                            ProviderBadge(driver: account.driver, size: 18)
                            VStack(alignment: .leading, spacing: 0) {
                                Text(account.name).font(.headline).foregroundStyle(.primary)
                                if !account.account.isEmpty { Text(account.account).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
                            }
                        }.textCase(nil)
                    }
                }
                Text(report.live ? "Updated \(Self.time(report.asOf))" : "Offline · as of \(Self.time(report.asOf))").font(.footnote).foregroundStyle(.secondary)
            }
        }
        .navigationTitle("Usage")
        .task(id: phase == .active) {
            guard phase == .active else { return }
            repeat {
                do { report = try await store.api.request("/watch/v1/usage"); failure = nil; store.reloadGlance() }
                catch { if !error.isCancellation { failure = error.localizedDescription } }
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
            } while !Task.isCancelled
        }
    }
    static func time(_ value: String) -> String { date(value).map { $0.formatted(date: .omitted, time: .shortened) } ?? value }
    static func date(_ value: String?) -> Date? {
        guard let value else { return nil }
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: value) ?? ISO8601DateFormatter().date(from: value)
    }
}

/// One complication ring: its provider color, which window, and what is left.
struct RingLegend: View {
    let ring: UsageReport.Ring
    let color: Color
    var body: some View {
        HStack(spacing: 6) {
            Circle().stroke(color, lineWidth: 3).frame(width: 12, height: 12)
            // The Claude ring is always the personal account.
            Text([ring.name, ring.account ?? (ring.name == "Claude" ? "Personal" : nil), ring.window == "Weekly" ? "week" : ring.window].compactMap { $0 }.joined(separator: " · ")).font(.footnote).lineLimit(1)
            Spacer(minLength: 2)
            Text(ring.remaining.map { "\($0)%" } ?? "–").font(.footnote.weight(.semibold)).monospacedDigit().foregroundStyle(color)
        }
    }
}

/// "Weekly · 51% left", a bar with the even-pace tick, and when it resets.
struct UsageBar: View {
    let window: UsageReport.Window
    let color: Color
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(window.label).font(.footnote)
                Spacer()
                Text("\(window.remaining)%").font(.footnote.weight(.semibold)).monospacedDigit().foregroundStyle(warning ?? color)
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(.gray.opacity(0.3))
                    Capsule().fill(color).frame(width: max(window.remaining > 0 ? 4 : 0, geo.size.width * CGFloat(window.remaining) / 100))
                    if let pace = window.pace {
                        Rectangle().fill(.white).frame(width: 2, height: 10).offset(x: min(max(geo.size.width * CGFloat(pace) / 100 - 1, 0), geo.size.width - 2))
                    }
                }
            }.frame(height: 6)
            if let reset = UsageView.date(window.resetsAt) {
                Text(reset > .now ? "Resets \(reset, style: .relative)" : "Reset due").font(.caption2).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(window.label), \(window.remaining) percent left")
    }
    /// The bar keeps the provider's color so it matches the complication rings; low limits tint the number.
    private var warning: Color? { window.remaining <= 10 ? .red : window.remaining <= 30 ? .yellow : nil }
}

extension Color {
    init(hex: String) {
        let value = UInt64(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x8b8b8b
        self.init(red: Double((value >> 16) & 0xff) / 255, green: Double((value >> 8) & 0xff) / 255, blue: Double(value & 0xff) / 255)
    }
}
