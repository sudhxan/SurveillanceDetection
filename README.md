# WiFi-Sense

Detects human presence, motion, and walking gait from your Mac's WiFi signal. Results show up live in a 3D view of your home with an animated figure, signal charts, and an RF coverage map.

```
npm start
```

Then open http://localhost:8777

---

## How it works

Your Mac's WiFi radio picks up tiny changes in signal strength whenever someone moves through the room. This app samples that signal 20 times per second, runs it through a frequency analysis, and classifies what it sees: quiet, motion burst, or a walking rhythm.

There are three data pipelines feeding in:

- **Swift sampler** reads RSSI, noise floor, and link rate from CoreWLAN at ~20 Hz
- **Gateway ping** measures round-trip jitter at 5 Hz (motion causes it)
- **ESP32 CSI frames** over UDP port 5566 (optional, but much more sensitive)

The signal processor builds a quiet baseline, then watches for variance spikes (motion) and periodic fluctuations in the 0.8 to 2.6 Hz band (walking). It needs the peak to be narrow, stable, and sustained before it commits to a walking call. Run `node server/test_dsp.js` to see it tested against synthetic signals.

---

## What is real vs reconstructed

| What you see | What it actually is |
|---|---|
| RSSI, noise floor, link rate, RTT jitter | Measured directly from this Mac's radio |
| Presence, motion, walking, step cadence | Derived by DSP on the measured signal |
| 3D body position and pose | Reconstructed to match the detected state, not measured |

A single WiFi link cannot locate or image a body. That requires CSI hardware. The 3D figure is an honest visualization of what the signal implies, not a direct reading.

---

## Upgrade path

**Right now (Mac only):** presence, motion, and gait cadence across the sensing field.

**Add one ESP32 (~$9):** flash it with [esp32-csi-tool](https://github.com/StevenMHernandez/ESP32-CSI-Tool) and send frames to UDP port 5566. The app switches to CSI mode automatically, which is far more sensitive:

```json
{"t": 1234567890.0, "node": "living-room", "csi": [21.4, 19.8, 23.1, ...]}
```

**Add more ESP32s:** one per room gives full-home coverage. Include a `node` field in each frame and the HUD tracks each one separately.

**Limb-level pose:** click "POSE CAM" to enable the camera-based tracking. It runs MediaPipe locally in your browser (nothing is uploaded) and drives the 3D figures with real joint measurements. This is also how research models like RuView were trained: pair CSI data with camera ground truth, then the model learns to infer pose from radio signals alone.

---

## Customize your floor plan

Edit `web/house.json`. Units are meters, origin at the south-west corner.

- `innerWalls` with optional `door` gaps
- `furniture` boxes and `rooms` labels
- `router.at` and `laptop.at`: place them where your devices actually are
- `walkPath`: the loop the figure follows when walking is detected

---

## Files

| File | What it does |
|---|---|
| `sampler/wifisampler.swift` | Reads WiFi signal from CoreWLAN. Rebuild: `swiftc -O sampler/wifisampler.swift -o sampler/wifisampler` |
| `server/dsp.js` | Signal processing and state detection |
| `server/server.js` | Runs the sampler, ping, and CSI pipelines, broadcasts over WebSocket |
| `server/test_dsp.js` | Synthetic signal tests |
| `web/` | Three.js scene, rigged human figure, charts |

---

Only use this on networks and in spaces where you have permission to do so.
