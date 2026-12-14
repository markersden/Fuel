import WidgetKit
import SwiftUI
import ActivityKit

// Fuel's Live Activities: today's calorie budget and the fasting timer.
// They appear on the Dynamic Island (iPhone 14 Pro and later) and on the Lock Screen.

@main
struct FuelWidgetsBundle: WidgetBundle {
    var body: some Widget {
        FuelBudgetLiveActivity()
        FuelFastLiveActivity()
    }
}

// Same "Instrument" palette as the app's Graphite theme.
private let accent = Color(red: 1.0, green: 0.416, blue: 0.239)   // #ff6a3d
private let ink = Color(red: 0.925, green: 0.922, blue: 0.902)    // #ecebe6
private let dim = Color(red: 0.616, green: 0.612, blue: 0.588)    // #9d9c96
private let track = Color.white.opacity(0.14)
private let bad = Color(red: 1.0, green: 0.333, blue: 0.333)
private let logURL = URL(string: "fuel://log")!
private let fastURL = URL(string: "fuel://fast")!
private let endFastURL = URL(string: "fuel://fast/end")!

private func mono(_ size: CGFloat, _ weight: Font.Weight = .semibold) -> Font {
    .system(size: size, weight: weight, design: .monospaced)
}

private struct Ring: View {
    var value: Double
    var color: Color
    var width: CGFloat
    var body: some View {
        ZStack {
            Circle().stroke(track, lineWidth: width)
            Circle()
                .trim(from: 0, to: CGFloat(min(1, max(0, value))))
                .stroke(color, style: StrokeStyle(lineWidth: width, lineCap: .butt))
                .rotationEffect(.degrees(-90))
        }
    }
}

private struct MacroBar: View {
    var label: String
    var value: Double
    var shade: Double
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 0) {
                Text(label).font(mono(9, .medium)).foregroundColor(dim)
                Spacer(minLength: 2)
                Text("\(Int((value * 100).rounded()))%").font(mono(9, .medium)).foregroundColor(value > 1.1 ? bad : dim)
            }
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(track)
                    Capsule().fill(value > 1.1 ? bad : ink.opacity(shade))
                        .frame(width: g.size.width * CGFloat(min(1, max(0, value))))
                }
            }
            .frame(height: 4)
        }
    }
}

// MARK: - Calorie budget

@available(iOS 16.1, *)
private extension FuelBudgetAttributes.ContentState {
    var over: Bool { left < 0 }
    var used: Double { budget > 0 ? Double(eaten) / Double(budget) : 0 }
    var bigNumber: String { over ? "+\((-left).formatted())" : left.formatted() }
    var caption: String { over ? "KCAL OVER" : "KCAL LEFT" }
    var tone: Color { over ? bad : accent }
}

@available(iOS 16.1, *)
private struct BudgetLockView: View {
    var s: FuelBudgetAttributes.ContentState
    var body: some View {
        VStack(spacing: 12) {
            HStack(spacing: 14) {
                Ring(value: s.used, color: s.tone, width: 6).frame(width: 48, height: 48)
                VStack(alignment: .leading, spacing: 2) {
                    Text(s.bigNumber).font(mono(30)).foregroundColor(s.over ? bad : ink)
                    Text(s.caption + " · \(s.eaten.formatted()) OF \(s.budget.formatted())")
                        .font(mono(10, .medium)).foregroundColor(dim).lineLimit(1).minimumScaleFactor(0.7)
                }
                Spacer(minLength: 0)
                Link(destination: logURL) {
                    Image(systemName: "plus")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundColor(.black)
                        .frame(width: 44, height: 44)
                        .background(accent)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
            }
            HStack(spacing: 12) {
                MacroBar(label: "PROTEIN", value: s.protein, shade: 1.0)
                MacroBar(label: "CARBS", value: s.carbs, shade: 0.62)
                MacroBar(label: "FAT", value: s.fat, shade: 0.4)
            }
        }
        .padding(16)
    }
}

@available(iOS 16.2, *)
struct FuelBudgetLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: FuelBudgetAttributes.self) { context in
            BudgetLockView(s: context.state)
                .activityBackgroundTint(Color(red: 0.07, green: 0.07, blue: 0.075).opacity(0.92))
                .activitySystemActionForegroundColor(ink)
                .widgetURL(logURL)
        } dynamicIsland: { context in
            let s = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Ring(value: s.used, color: s.tone, width: 5)
                        .frame(width: 42, height: 42)
                        .padding(.leading, 6)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(s.bigNumber).font(mono(26)).foregroundColor(s.over ? bad : ink)
                        Text(s.caption).font(mono(9, .medium)).foregroundColor(dim)
                    }
                    .padding(.trailing, 6)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(spacing: 10) {
                        HStack(spacing: 12) {
                            MacroBar(label: "PROTEIN", value: s.protein, shade: 1.0)
                            MacroBar(label: "CARBS", value: s.carbs, shade: 0.62)
                            MacroBar(label: "FAT", value: s.fat, shade: 0.4)
                        }
                        Link(destination: logURL) {
                            HStack(spacing: 6) {
                                Image(systemName: "plus").font(.system(size: 13, weight: .bold))
                                Text("Log food").font(.system(size: 14, weight: .semibold))
                            }
                            .foregroundColor(.black)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 9)
                            .background(accent)
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                    }
                    .padding(.horizontal, 6)
                    .padding(.top, 4)
                }
            } compactLeading: {
                Ring(value: s.used, color: s.tone, width: 3).frame(width: 17, height: 17)
            } compactTrailing: {
                Text(s.bigNumber).font(mono(14)).foregroundColor(s.over ? bad : ink)
            } minimal: {
                Ring(value: s.used, color: s.tone, width: 3).frame(width: 17, height: 17)
            }
            .widgetURL(logURL)
            .keylineTint(accent)
        }
    }
}

// MARK: - Fasting timer

@available(iOS 16.1, *)
private struct FastLockView: View {
    var s: FuelFastAttributes.ContentState
    var goal: Int
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text(timerInterval: s.start...Date.distantFuture, countsDown: false)
                    .font(mono(34)).foregroundColor(ink).monospacedDigit()
                Spacer(minLength: 8)
                Text("\(goal) H FAST").font(mono(10, .medium)).foregroundColor(dim)
            }
            ProgressView(timerInterval: s.start...s.end, countsDown: false) {
                EmptyView()
            } currentValueLabel: {
                EmptyView()
            }
            .tint(accent)
            HStack {
                (Text("EAT FROM ") + Text(s.end, style: .time)).font(mono(10, .medium)).foregroundColor(dim)
                Spacer()
                Link(destination: endFastURL) {
                    Text("End fast").font(.system(size: 13, weight: .semibold)).foregroundColor(ink)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(Color.white.opacity(0.12))
                        .clipShape(Capsule())
                }
            }
        }
        .padding(16)
    }
}

@available(iOS 16.2, *)
struct FuelFastLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: FuelFastAttributes.self) { context in
            FastLockView(s: context.state, goal: context.attributes.goalHours)
                .activityBackgroundTint(Color(red: 0.07, green: 0.07, blue: 0.075).opacity(0.92))
                .activitySystemActionForegroundColor(ink)
                .widgetURL(fastURL)
        } dynamicIsland: { context in
            let s = context.state
            let goal = context.attributes.goalHours
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        Image(systemName: "timer").foregroundColor(accent)
                        Text("FASTING").font(mono(11, .medium)).foregroundColor(dim)
                    }
                    .padding(.leading, 6)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text("\(goal) H GOAL").font(mono(11, .medium)).foregroundColor(dim).padding(.trailing, 6)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(timerInterval: s.start...Date.distantFuture, countsDown: false)
                            .font(mono(32)).foregroundColor(ink).monospacedDigit()
                        ProgressView(timerInterval: s.start...s.end, countsDown: false) {
                            EmptyView()
                        } currentValueLabel: {
                            EmptyView()
                        }
                        .tint(accent)
                        HStack {
                            (Text("EAT FROM ") + Text(s.end, style: .time)).font(mono(10, .medium)).foregroundColor(dim)
                            Spacer()
                            Link(destination: endFastURL) {
                                Text("End fast").font(.system(size: 13, weight: .semibold)).foregroundColor(ink)
                                    .padding(.horizontal, 12).padding(.vertical, 6)
                                    .background(Color.white.opacity(0.14))
                                    .clipShape(Capsule())
                            }
                        }
                    }
                    .padding(.horizontal, 6)
                }
            } compactLeading: {
                Image(systemName: "timer").foregroundColor(accent)
            } compactTrailing: {
                Text(timerInterval: s.start...Date.distantFuture, countsDown: false)
                    .font(mono(14)).foregroundColor(ink).monospacedDigit()
                    .multilineTextAlignment(.trailing)
                    .frame(maxWidth: 64)
            } minimal: {
                ProgressView(timerInterval: s.start...s.end, countsDown: false) {
                    EmptyView()
                } currentValueLabel: {
                    Image(systemName: "timer").font(.system(size: 9))
                }
                .progressViewStyle(.circular)
                .tint(accent)
            }
            .widgetURL(fastURL)
            .keylineTint(accent)
        }
    }
}
