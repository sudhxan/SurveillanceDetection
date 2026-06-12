// wifisampler — high-rate CoreWLAN signal sampler
// Polls the active Wi-Fi interface and emits NDJSON to stdout.
// RSSI granularity is 1 dB, but the *timing* of transitions plus noise-floor
// movement carries motion information once windowed upstream.

import CoreWLAN
import Foundation

let intervalMs = CommandLine.arguments.count > 1 ? Double(CommandLine.arguments[1]) ?? 33.0 : 33.0

let client = CWWiFiClient.shared()
guard let iface = client.interface() else {
    FileHandle.standardError.write("ERROR: no Wi-Fi interface\n".data(using: .utf8)!)
    exit(1)
}

// One-time channel/link metadata so the server knows the sensing context.
func emitMeta() {
    var channel = -1
    var band = "unknown"
    var width = -1
    if let ch = iface.wlanChannel() {
        channel = ch.channelNumber
        switch ch.channelBand {
        case .band2GHz: band = "2.4GHz"
        case .band5GHz: band = "5GHz"
        case .band6GHz: band = "6GHz"
        default: band = "unknown"
        }
        switch ch.channelWidth {
        case .width20MHz: width = 20
        case .width40MHz: width = 40
        case .width80MHz: width = 80
        case .width160MHz: width = 160
        default: width = -1
        }
    }
    let meta: [String: Any] = [
        "type": "meta",
        "iface": iface.interfaceName ?? "en0",
        "channel": channel,
        "band": band,
        "widthMHz": width,
        "ssid": iface.ssid() ?? "(hidden)",
    ]
    if let d = try? JSONSerialization.data(withJSONObject: meta) {
        print(String(data: d, encoding: .utf8)!)
    }
}

emitMeta()
var tick = 0
setbuf(stdout, nil) // unbuffered: the server consumes this live

while true {
    let t = Date().timeIntervalSince1970
    let rssi = iface.rssiValue()
    let noise = iface.noiseMeasurement()
    let rate = iface.transmitRate()
    print("{\"type\":\"sample\",\"t\":\(t),\"rssi\":\(rssi),\"noise\":\(noise),\"rate\":\(rate)}")
    tick += 1
    if tick % 900 == 0 { emitMeta() } // refresh meta ~every 30s (roaming, width changes)
    Thread.sleep(forTimeInterval: intervalMs / 1000.0)
}
