import Foundation
import Capacitor
import CoreMotion

/// Reads step counts from the iPhone's motion coprocessor (the same sensor Apple Health
/// uses for iPhone steps). Needs only the Motion & Fitness permission, not HealthKit,
/// so it works with apps installed using a free Apple ID.
@objc(FuelMotionPlugin)
public class FuelMotionPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FuelMotionPlugin"
    public let jsName = "FuelMotion"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stepsByDay", returnType: CAPPluginReturnPromise)
    ]
    private let pedometer = CMPedometer()

    static func statusString() -> String {
        switch CMPedometer.authorizationStatus() {
        case .authorized: return "authorized"
        case .denied: return "denied"
        case .restricted: return "restricted"
        case .notDetermined: return "notDetermined"
        @unknown default: return "unknown"
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        call.resolve([
            "available": CMPedometer.isStepCountingAvailable(),
            "distance": CMPedometer.isDistanceAvailable(),
            "status": FuelMotionPlugin.statusString()
        ])
    }

    @objc func stepsByDay(_ call: CAPPluginCall) {
        guard CMPedometer.isStepCountingAvailable() else {
            call.reject("Step counting isn't available on this device.")
            return
        }
        let days = max(1, min(7, call.getInt("days") ?? 7))
        let cal = Calendar.current
        let startToday = cal.startOfDay(for: Date())
        let formatter = DateFormatter()
        formatter.calendar = cal
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"

        var results = [[String: Any]](repeating: [:], count: days)
        var errorText: String?
        let lock = NSLock()
        let group = DispatchGroup()

        for i in 0..<days {
            guard let start = cal.date(byAdding: .day, value: -i, to: startToday),
                  let nextDay = cal.date(byAdding: .day, value: 1, to: start) else { continue }
            let end = (i == 0) ? Date() : nextDay
            let key = formatter.string(from: start)
            group.enter()
            pedometer.queryPedometerData(from: start, to: end) { data, error in
                lock.lock()
                if let error = error, errorText == nil { errorText = error.localizedDescription }
                results[i] = [
                    "date": key,
                    "steps": data?.numberOfSteps.intValue ?? 0,
                    "distance": data?.distance?.doubleValue ?? 0
                ]
                lock.unlock()
                group.leave()
            }
        }

        group.notify(queue: .main) {
            let status = FuelMotionPlugin.statusString()
            let total = results.reduce(0) { $0 + (($1["steps"] as? Int) ?? 0) }
            if let errorText = errorText, total == 0 {
                call.reject(errorText, status)
                return
            }
            call.resolve(["days": results, "status": status])
        }
    }
}
