import UIKit
import Capacitor

/// Registers Fuel's own native plugins with the Capacitor bridge.
class FuelViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(FuelMotionPlugin())
        bridge?.registerPluginInstance(FuelLivePlugin())
    }
}
