import Foundation
import AppIntents

/// Shortcuts action: "Send Health Data to Fuel".
/// Runs in the background without opening Fuel. It leaves the numbers in an inbox
/// (the same storage the Preferences plugin uses), and Fuel picks them up the next
/// time it is open or comes to the front.
@available(iOS 16.0, *)
struct SendHealthToFuel: AppIntent {
    static let title: LocalizedStringResource = "Send Health Data to Fuel"
    static let description = IntentDescription("Passes today's steps, active calories and latest weight to Fuel without opening it.")
    static let openAppWhenRun: Bool = false

    @Parameter(title: "Steps")
    var steps: Double?

    @Parameter(title: "Active Calories")
    var active: Double?

    @Parameter(title: "Weight (kg)")
    var weight: Double?

    static var parameterSummary: some ParameterSummary {
        Summary("Send \(\.$steps) steps, \(\.$active) kcal and \(\.$weight) kg to Fuel")
    }

    func perform() async throws -> some IntentResult {
        var payload: [String: Any] = ["ts": Date().timeIntervalSince1970 * 1000]
        if let steps = steps { payload["steps"] = steps }
        if let active = active { payload["active"] = active }
        if let weight = weight { payload["weight"] = weight }
        let data = try JSONSerialization.data(withJSONObject: payload, options: [])
        if let text = String(data: data, encoding: .utf8) {
            UserDefaults.standard.set(text, forKey: "CapacitorStorage.fuel.inbox")
        }
        return .result()
    }
}
