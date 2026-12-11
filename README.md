# WiFi-Sense

**Device-free human sensing from ordinary WiFi.** WiFi-Sense watches how your Mac's WiFi signal fluctuates and uses signal processing to detect whether someone is present, moving, or walking, and at what step cadence. Results stream live into a 3D model of your home with an animated figure, signal charts, and an RF coverage map.

No wearables, no cameras required. An optional ESP32 board adds Channel State Information (CSI) for much higher sensitivity, and an optional in-browser pose camera provides measured skeleton data for calibration.

> Only use this on networks and in spaces where you have permission to do so.

---

## Table of contents

- [Quick start](#quick-start)
- [How it works](#how-it-works)
- [Technology stack](#technology-stack)
- [Architecture](#architecture)
- [Signal processing in detail](#signal-processing-in-detail)
- [Frontend and visualization](#frontend-and-visualization)
- [Data formats and APIs](#data-formats-and-apis)
- [Configuration](#configuration)
- [Customize your floor plan](#customize-your-floor-plan)
- [Testing](#testing)
- [Project structure](#project-structure)
- [What is real vs reconstructed](#what-is-real-vs-reconstructed)
- [Upgrade path](#upgrade-path)
- [Limitations and privacy](#limitations-and-privacy)

---

## Quick start

### Requirements

| Requirement | Why |
|---|---|
| macOS with a WiFi connection | The sampler reads the radio through Apple's CoreWLAN framework, and the gateway lookup uses the macOS `route` command |
| Xcode Command Line Tools (`swiftc`) | To compile the Swift sampler |
| Node.js 18 or newer | Runs the backend (ES modules) |
| A modern browser with WebGL | Renders the 3D scene |
| Internet access in the browser | Three.js, GSAP, and MediaPipe are loaded from the jsDelivr CDN |

### Run it

1. Install dependencies:

   ```bash
   npm install
   ```

2. Compile the WiFi sampler (the binary is git-ignored, so this is needed once per checkout):

   ```bash
   swiftc -O sampler/wifisampler.swift -o sampler/wifisampler
   ```

3. Start the server:

   ```bash
   npm start
   ```

4. Open [http://localhost:8777](http://localhost:8777).

The HUD shows **CALIBRATING** for the first 10 seconds while the engine learns a quiet baseline. Stay still during that window for the best results.

---

## How it works

When a person moves between your router and your laptop, their body changes how radio waves bounce around the room (multipath fading). That shows up in the received signal in two ways:

1. **Bursts of variance** when someone moves (fidgeting, standing up, waving).
2. **Periodic fluctuation** at the rhythm of their steps when they walk, typically 0.8 to 2.6 steps per second.

WiFi-Sense samples the signal about 20 times per second, measures short-term variance against a learned quiet baseline, and runs a frequency analysis (FFT) to look for a walking rhythm. It then classifies the scene as **idle**, **motion**, or **walking**.

Three independent data channels feed the engine:

| Channel | Source | Rate | Role |
|---|---|---|---|
| **RSSI, noise floor, link rate** | Swift sampler via CoreWLAN | ~20 Hz | Primary motion and gait signal |
| **Round-trip time (RTT) jitter** | `ping` to the default gateway | 5 Hz | Secondary motion evidence (capped so it can never trigger a detection alone) |
| **ESP32 CSI frames** (optional) | UDP port 5566 | Device dependent | Per-subcarrier amplitudes; dominates the motion score when present |

---

## Technology stack

### Sensing layer (native)

| Technology | Used for |
|---|---|
| **Swift** | The `wifisampler` command-line tool |
| **CoreWLAN** (Apple framework) | Reading RSSI, noise measurement, transmit rate, channel, band, and channel width from the active WiFi interface |
| **NDJSON over stdout** | Streaming samples from the Swift process to Node.js, one JSON object per line |

### Backend (Node.js)

| Technology | Used for |
|---|---|
| **Node.js** (ES modules) | Runtime for the server and DSP engine |
| **Express 4** | Serving the static frontend and the `/api/house` endpoint |
| **ws 8** | WebSocket server that pushes feature frames to the browser at 8 Hz |
| **`child_process`** (built in) | Spawning the Swift sampler and `ping`, reading the gateway from `route` |
| **`dgram`** (built in) | UDP listener for ESP32 CSI frames |
| **Custom DSP in plain JavaScript** | Radix-2 FFT, Hampel filter, linear detrending, Hann windowing, adaptive baselines, and a state machine with hysteresis. No external math libraries. |

### Frontend (browser)

| Technology | Used for |
|---|---|
| **Three.js** (r170, via CDN import map) | 3D floor plan, walls, furniture, rigged human figure, Fresnel zone, RF coverage map, orbit camera |
| **OrbitControls** (Three.js addon) | Mouse and touch camera navigation |
| **GSAP 3.12** | Badge animations and motion ripples on the floor |
| **MediaPipe Tasks Vision 0.10.14** (`PoseLandmarker` lite, WASM with GPU delegate) | Optional multi-person (up to 4) 33-point pose tracking from the webcam, fully in the browser |
| **Canvas 2D API** | Live RSSI strip chart, fluctuation spectrum chart, and coverage heatmap texture |
| **Web Audio API** | Optional alert beeps on motion and walking |
| **WebSocket API** | Receiving live frames from the server, with auto-reconnect |
| **Vanilla HTML, CSS, and JS** | No build step and no framework |

### Optional hardware

| Technology | Used for |
|---|---|
| **ESP32** microcontroller | A dedicated CSI sensor node (one per room for full-home coverage) |
| [**ESP32-CSI-Tool**](https://github.com/StevenMHernandez/ESP32-CSI-Tool) | Firmware that exposes per-subcarrier CSI amplitudes |

### Testing

| Technology | Used for |
|---|---|
| **Plain Node.js scripts** | Synthetic-signal tests for the DSP and geometric tests for pose retargeting (no test framework) |
| **`three` npm package** | Lets the retargeting test run the real browser rig code under Node |

---

## Architecture

```mermaid
flowchart LR
    subgraph Mac["macOS host"]
        S["wifisampler (Swift + CoreWLAN)<br/>RSSI, noise, rate ~20 Hz"]
        P["ping default gateway<br/>RTT 5 Hz"]
    end
    E["ESP32 nodes (optional)<br/>CSI over UDP :5566"]

    subgraph Server["Node.js server (server/server.js)"]
        D["SensingEngine (server/dsp.js)<br/>baseline, variance, FFT, gait, state machine"]
        H["Express static + /api/house"]
        W["WebSocket /ws<br/>8 Hz frames"]
    end

    subgraph Browser["Browser (web/)"]
        M["main.js<br/>HUD + scene orchestration"]
        T["Three.js scene<br/>house.js, human.js"]
        C["charts.js<br/>RSSI + spectrum"]
        PC["posecam.js (optional)<br/>MediaPipe in-browser"]
    end

    S -- NDJSON stdout --> D
    P -- stdout --> D
    E -- JSON datagrams --> D
    D --> W
    H --> M
    W --> M
    M --> T
    M --> C
    PC --> T
```

**Data flow:** the server spawns the sampler and `ping`, listens on UDP for CSI, and feeds everything into one `SensingEngine`. Every 125 ms (only while at least one browser is connected) it calls `engine.tick()` and broadcasts the resulting features plus the latest raw samples over the WebSocket. The browser renders the HUD, charts, and 3D scene from those frames.

The server is resilient: if the sampler exits it restarts after 2 seconds, `ping` restarts after 3 seconds, and the browser reconnects the WebSocket automatically.

---

## Signal processing in detail

All of this lives in `server/dsp.js` in the `SensingEngine` class.

### 1. Buffering and resampling
- Raw samples are kept for 30 seconds.
- Because sample timing is not perfectly regular, RSSI is linearly interpolated onto a uniform **16 Hz** grid (the FFT needs even spacing).
- The FFT window is **256 points = 16 seconds**, giving a frequency resolution of 0.0625 Hz.

### 2. Cleaning the signal (for the spectrum only)
- **Hampel filter:** a 7-sample rolling median with a 3 x MAD gate removes single-sample glitches (rate shifts, scan blips) so they cannot masquerade as gait energy.
- **Linear detrend:** removes slow fading and position drift that would otherwise smear the low-frequency bins.
- **Hann window**, then an iterative **radix-2 FFT**.

### 3. Motion score
- **RSSI score** = variance of the last 2 seconds of RSSI divided by the adaptive quiet baseline.
- **RTT jitter** (standard deviation of the last 3 seconds of ping times) adds up to +0.8, never more, so a lone network hiccup cannot cause a detection.
- **CSI motion**, when an ESP32 has sent a frame in the last 2 seconds, takes over if it is larger (`max(score, csiMotion x 25)`).
- The result is smoothed with an exponential moving average.

### 4. Adaptive baseline
- The quiet baseline only adapts while the motion score is low, so a person's own movement never poisons the reference.
- It drifts up very slowly otherwise, which lets it recover from a too-low starting value.

### 5. Gait (walking) detection
Walking is declared only when **all** of these hold for **5 consecutive ticks** (about 0.6 seconds):

| Check | Threshold | Why |
|---|---|---|
| Smoothed RSSI score | > 1.8 | The RSSI channel itself must show elevated activity |
| Peak prominence (vs band median) | > 5.5 | The rhythm must stand out clearly from the background |
| Peak concentration (peak power / band power) | > 0.3 | Real gait is narrowband; random bursts are broadband |
| Peak frequency | 0.8 to 2.6 Hz | Physiological step cadence range |
| Frequency stability | < 0.25 Hz change per tick | A real rhythm does not jump around |

Once triggered, walking is held for 3 seconds (hysteresis) and the reported cadence is smoothed.

### 6. State machine

| State | Condition |
|---|---|
| `calibrating` | First 10 seconds after the first sample |
| `walking` | Within the 3 second gait hold window |
| `motion` | Smoothed motion score > 2.2 |
| `idle` | Smoothed motion score < 1.4 |
| *(unchanged)* | Between 1.4 and 2.2, the previous state is kept to avoid flicker |

Each tick also reports a **confidence** value (0 to 1) describing how unambiguous the evidence is for the current state.

---

## Frontend and visualization

The frontend in `web/` is plain ES modules with no build step.

- **3D floor plan** (`house.js`): walls with door gaps and lintels, furniture, room labels, and markers for the router (transmitter) and the Mac (receiver), all built from `web/house.json`.
- **Fresnel zone ellipsoid:** a glowing volume between router and laptop that brightens and shifts color with motion energy. This is the region where the link is most sensitive.
- **RF coverage heatmap:** a physics-based estimate (not a measurement) of where this link can plausibly sense motion. It uses bistatic radar falloff `1 / (d_tx x d_rx)`, extra weight near the direct path, and attenuation per wall crossed. Toggle it with **RF COVERAGE**.
- **Animated figure** (`human.js`): a procedurally rigged mannequin.
  - Hidden when idle or calibrating (no presence evidence to show).
  - Fidgets in place on **motion**.
  - Walks along `walkPath` at the **measured cadence** on **walking**.
  - Renders semi-transparent to signal that it is a reconstruction.
- **Motion ripples:** expanding rings on the floor, emitted in proportion to motion energy.
- **Charts** (`charts.js`): a 20 second RSSI strip chart and a 0 to 5 Hz fluctuation spectrum with the gait band highlighted and the detected cadence marked.
- **POSE CAM** (`posecam.js`): turns on the webcam and runs MediaPipe PoseLandmarker locally. Up to 4 people are tracked and each drives its own colored figure. Measured landmarks are retargeted onto the rig with quaternion math, including lean, twist, crouch, and arm and leg angles. While the camera sees people, the WiFi-driven figure steps aside.
- **SOUND:** Web Audio beeps when the scene changes from quiet to motion (one beep) or walking (two beeps), rate limited to avoid noise from flapping states.

---

## Data formats and APIs

### Sampler output (stdout, NDJSON)

```json
{"type":"meta","iface":"en0","channel":149,"band":"5GHz","widthMHz":80,"ssid":"MyNetwork"}
{"type":"sample","t":1733900000.123,"rssi":-58,"noise":-92,"rate":866}
```

`meta` is sent at startup and refreshed roughly every 30 seconds to catch roaming or width changes.

### ESP32 CSI input (UDP port 5566)

One JSON object per datagram:

```json
{"t": 1234567890.0, "node": "living-room", "csi": [21.4, 19.8, 23.1]}
```

| Field | Required | Notes |
|---|---|---|
| `csi` | Yes | Array of subcarrier amplitudes |
| `t` | No | Unix time in seconds; defaults to the server's clock |
| `node` | No | Node id for multi-room setups; defaults to `node-1` |

Per node, motion is measured as the mean absolute change between consecutive frames relative to the previous frame's amplitude. A node counts as live if it has sent a frame in the last 2 seconds.

### HTTP

| Route | Returns |
|---|---|
| `GET /` | The frontend (static files from `web/`) |
| `GET /api/house` | The contents of `web/house.json` |

### WebSocket (`/ws`)

On connect the server sends:

```json
{"type":"hello","meta":{...},"csiPort":5566}
```

Then, every 125 ms:

```json
{
  "type": "frame",
  "meta": {...},
  "samplerAlive": true,
  "samples": [{"t": 0, "rssi": -58, "noise": -92}],
  "features": {
    "state": "walking",
    "stateSince": 0,
    "motionScore": 3.4,
    "shortVar": 1.9,
    "baselineVar": 0.3,
    "rttJitter": 1.2,
    "cadenceHz": 1.75,
    "gaitProminence": 7.8,
    "gaitFreq": 1.75,
    "confidence": 0.86,
    "csiActive": false,
    "csiMotion": 0,
    "csiNodes": [{"id": "living-room", "motion": 0.012, "live": true}],
    "spectrum": {"df": 0.0625, "mag": [0.01, 0.02]}
  }
}
```

---

## Configuration

| Setting | Where | Default |
|---|---|---|
| HTTP and WebSocket port | `PORT` environment variable | `8777` |
| CSI UDP port | `CSI_PORT` constant in `server/server.js` | `5566` |
| Sampler interval | Argument passed to the sampler in `server/server.js` (`spawn(bin, ['40'])`) | 40 ms (about 20 Hz effective) |
| Calibration time | `calibrationSecs` in `server/dsp.js` | 10 s |
| Floor plan, device positions, walk path | `web/house.json` | Sample apartment |

Example with a different port:

```bash
PORT=9000 npm start
```

---

## Customize your floor plan

Edit `web/house.json`. Units are meters, with the origin at the south-west corner.

| Key | Format | Meaning |
|---|---|---|
| `width`, `depth` | number | Overall footprint |
| `wallHeight`, `wallThickness` | number | Wall dimensions |
| `outerWalls` | boolean | Draw the outer walls |
| `innerWalls` | `[{ "from": [x, z], "to": [x, z], "door": { "at": m, "width": m } }]` | Interior walls; `door` is optional and `at` is measured along the wall |
| `rooms` | `[{ "label": "...", "at": [x, z] }]` | Floating room labels |
| `furniture` | `[{ "kind": "...", "at": [x, z], "size": [w, h, d], "rotY": rad }]` | Furniture boxes |
| `router.at`, `laptop.at` | `[x, height, z]` | Where your router and Mac physically are. This positions the Fresnel zone and coverage map, so accuracy matters. |
| `walkPath` | `[[x, z], ...]` | The closed loop the figure follows while walking |

Reload the browser after editing; the server reads the file on every request.

---

## Testing

Both test suites run with plain Node.js and exit non-zero on failure.

```bash
node server/test_dsp.js
```

Feeds synthetic, 1 dB quantized RSSI into the `SensingEngine` and checks:
- A quiet channel is classified as `idle`.
- Walking at 1.8 and 1.0 steps per second is classified as `walking` with the correct cadence (within 0.3 Hz).
- Random, aperiodic bursts are classified as `motion`, not `walking`.

```bash
node server/test_retarget.js
```

Builds known poses (T-pose, squat, wave) as MediaPipe landmarks and checks that the rig in `web/js/human.js` ends up with the right limb directions and body height. Requires `npm install` first because it imports `three`.

---

## Project structure

```
.
├── package.json              # Node project: scripts and dependencies
├── sampler/
│   └── wifisampler.swift     # CoreWLAN sampler, emits NDJSON on stdout
├── server/
│   ├── server.js             # Spawns sampler + ping, UDP CSI listener, Express + WebSocket
│   ├── dsp.js                # SensingEngine: FFT, filters, baseline, gait detection, state machine
│   ├── test_dsp.js           # Synthetic-signal tests for the DSP
│   └── test_retarget.js      # Pose retargeting tests for the 3D rig
└── web/
    ├── index.html            # HUD layout, styles, import map for CDN modules
    ├── house.json            # Your floor plan and device positions
    └── js/
        ├── main.js           # Renderer, WebSocket client, HUD updates, animation loop
        ├── house.js          # Builds walls, furniture, Fresnel zone, RF coverage map
        ├── human.js          # Procedural rigged figure: walk cycle, motion, pose retargeting
        ├── charts.js         # RSSI strip chart and spectrum chart (Canvas 2D)
        └── posecam.js        # Optional MediaPipe webcam pose tracking
```

---

## What is real vs reconstructed

The HUD labels every output honestly:

| What you see | Label | What it actually is |
|---|---|---|
| RSSI, noise floor, link rate, RTT jitter | **Measured** | Read directly from this Mac's radio and network |
| Presence, motion, walking, step cadence | **Derived** | Computed by DSP from the measured signal |
| 3D body position and pose (WiFi mode) | **Inferred** | A reconstruction consistent with the detected state, not a measurement |
| 3D body pose (POSE CAM on) | **Measured** | Joint positions from the camera, processed locally |
| RF coverage heatmap | Model | A physics-based estimate of link sensitivity, not a measurement |

A single WiFi link cannot locate or image a body. That requires CSI hardware and, for pose, a trained model.

---

## Upgrade path

**Today (Mac only):** presence, motion, and gait cadence anywhere within the link's sensing field.

**Add one ESP32 (around $9):** flash it with [ESP32-CSI-Tool](https://github.com/StevenMHernandez/ESP32-CSI-Tool) and send frames to UDP port 5566 in the format above. The app switches the HUD to **CSI (ESP32)** mode automatically. CSI gives per-subcarrier amplitudes instead of one RSSI number, so it is far more sensitive.

**Add more ESP32s:** one per room gives whole-home coverage. Give each one a distinct `node` value and the HUD tracks each separately.

**Limb-level pose:** turn on **POSE CAM**. This is also how research systems learn to infer pose from radio alone: record CSI alongside camera ground truth, then train a model to predict the skeleton from CSI.

---

## Limitations and privacy

- **macOS only for the WiFi sampler.** CoreWLAN and `route -n get default` are macOS specific. On other systems the server still runs and accepts ESP32 CSI over UDP, but the RSSI and RTT channels are unavailable.
- **RSSI is coarse.** The radio reports whole decibels, and one link sees only part of a home. Detection is best for movement through the router to laptop path (the Fresnel zone).
- **The browser needs internet** to fetch Three.js, GSAP, and MediaPipe from the CDN, and the MediaPipe model from Google's model storage.
- **Camera frames never leave the browser.** MediaPipe runs locally; only the library and model files are downloaded.
- **No data is stored.** The server keeps a rolling 30 second buffer in memory and writes nothing to disk.
- **Use responsibly.** Sensing people through walls has obvious privacy implications. Only run this on your own network, in spaces where you have permission, and with the knowledge of the people being sensed.
