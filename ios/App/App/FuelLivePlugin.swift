import Foundation
import Capacitor
#if canImport(ActivityKit)
import ActivityKit
#endif

/// Starts, updates and ends Fuel's Live Activities (Dynamic Island + Lock Screen).
/// Local only: everything is updated from the app, no push server is needed.
@objc(FuelLivePlugin)
public class FuelLivePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FuelLivePlugin"
    public let jsName = "FuelLive"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "budget", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "budgetEnd", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fastStart", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fastEnd", returnType: CAPPluginReturnPromise)
    ]

    @objc func status(_ call: CAPPluginCall) {
        #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
            call.resolve(["supported": true, "enabled": ActivityAuthorizationInfo().areActivitiesEnabled])
            return
        }
        #endif
        call.resolve(["supported": false, "enabled": false])
    }

    @objc func budget(_ call: CAPPluginCall) {
        #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
            guard ActivityAuthorizationInfo().areActivitiesEnabled else {
                call.reject("Live Activities are turned off for Fuel in Settings.")
                return
            }
            let state = FuelBudgetAttributes.ContentState(
                left: call.getInt("left") ?? 0,
                eaten: call.getInt("eaten") ?? 0,
                budget: call.getInt("budget") ?? 0,
                protein: call.getDouble("protein") ?? 0,
                carbs: call.getDouble("carbs") ?? 0,
                fat: call.getDouble("fat") ?? 0,
                proteinLeft: call.getInt("proteinLeft") ?? 0
            )
            let staleMs = call.getDouble("staleAt") ?? 0
            let stale = staleMs > 0 ? Date(timeIntervalSince1970: staleMs / 1000) : nil
            let content = ActivityContent(state: state, staleDate: (stale ?? .distantPast) > Date() ? stale : nil)
            Task {
                let live = Activity<FuelBudgetAttributes>.activities.filter {
                    $0.activityState == .active || $0.activityState == .stale
                }
                if let current = live.first {
                    await current.update(content)
                    call.resolve(["started": false])
                    return
                }
                for old in Activity<FuelBudgetAttributes>.activities {
                    await old.end(nil, dismissalPolicy: .immediate)
                }
                do {
                    _ = try Activity.request(attributes: FuelBudgetAttributes(title: "Fuel"), content: content, pushType: nil)
                    call.resolve(["started": true])
                } catch {
                    call.reject(error.localizedDescription)
                }
            }
            return
        }
        #endif
        call.reject("Live Activities need iOS 16.2 or later.")
    }

    @objc func budgetEnd(_ call: CAPPluginCall) {
        #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
            Task {
                for a in Activity<FuelBudgetAttributes>.activities {
                    await a.end(nil, dismissalPolicy: .immediate)
                }
                call.resolve()
            }
            return
        }
        #endif
        call.resolve()
    }

    @objc func fastStart(_ call: CAPPluginCall) {
        #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
            guard ActivityAuthorizationInfo().areActivitiesEnabled else {
                call.reject("Live Activities are turned off for Fuel in Settings.")
                return
            }
            let start = Date(timeIntervalSince1970: (call.getDouble("start") ?? Date().timeIntervalSince1970 * 1000) / 1000)
            let end = Date(timeIntervalSince1970: (call.getDouble("end") ?? 0) / 1000)
            let goal = call.getInt("goalH") ?? 16
            let state = FuelFastAttributes.ContentState(start: start, end: max(end, start.addingTimeInterval(60)))
            Task {
                for old in Activity<FuelFastAttributes>.activities {
                    await old.end(nil, dismissalPolicy: .immediate)
                }
                do {
                    _ = try Activity.request(
                        attributes: FuelFastAttributes(goalHours: goal),
                        content: ActivityContent(state: state, staleDate: nil),
                        pushType: nil
                    )
                    call.resolve(["started": true])
                } catch {
                    call.reject(error.localizedDescription)
                }
            }
            return
        }
        #endif
        call.reject("Live Activities need iOS 16.2 or later.")
    }

    @objc func fastEnd(_ call: CAPPluginCall) {
        #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
            Task {
                for a in Activity<FuelFastAttributes>.activities {
                    await a.end(nil, dismissalPolicy: .immediate)
                }
                call.resolve()
            }
            return
        }
        #endif
        call.resolve()
    }
}
