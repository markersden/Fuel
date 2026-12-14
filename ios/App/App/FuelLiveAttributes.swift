import Foundation
#if canImport(ActivityKit)
import ActivityKit

/// Shared by the app (which starts and updates the activities) and the FuelWidgets
/// extension (which draws them on the Dynamic Island and the Lock Screen).

/// Today's calorie budget.
@available(iOS 16.1, *)
struct FuelBudgetAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        var left: Int          // kcal left today; negative when over
        var eaten: Int
        var budget: Int
        var protein: Double    // share of today's target, 0...1 (can go above 1)
        var carbs: Double
        var fat: Double
        var proteinLeft: Int   // grams of protein still to go
    }
    var title: String
}

/// A running fast. The system draws the timer, so it keeps counting with Fuel closed.
@available(iOS 16.1, *)
struct FuelFastAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        var start: Date
        var end: Date          // when the fasting goal is reached
    }
    var goalHours: Int
}
#endif
