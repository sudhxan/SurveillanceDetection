# WiFi-Sense

Senses people two ways and shows both live in a 3D model of your home:

- **WiFi channel:** presence, motion and walking cadence from your Mac's WiFi signal (or ESP32 CSI).
- **Camera channel:** per-body-part motion. For 14 joints plus all ten fingers it reports the exact angle, how fast it is moving, in which direction, and the full range of each movement ("Right elbow bent 12° → 118° in 0.6 s"). Gestures such as waving, squats and thumbs-up are recognized on top.

```
npm install
npm start          # macOS: real WiFi sampling
npm run simulate   # any OS: labelled synthetic WiFi channel
```

Then open http://localhost:8777 and press **Camera** (or **Demo** to see it without a camera).

---

## Body-part motion

The camera runs MediaPipe Pose (and optionally MediaPipe Hands) locally in the browser. No video leaves the page. Every frame goes through this pipeline (`web/js/motion/`):

1. **Filtering.** Each of the 33 body landmarks (and 21 per hand) passes through a [1-Euro filter](https://gery.casiez.net/1euro/): heavy smoothing when still, almost no lag when moving.
2. **Kinematics.** Anatomical joint angles, each measured in the parent body part's own frame. The arm is measured relative to the chest and the thigh relative to the pelvis, so turning or walking around does not register as limb motion.
3. **Angular speed.** Net rotation over a 0.25 s window. Real motion adds up across the window while landmark jitter cancels out, which cuts noise 4 to 5 times compared with frame-to-frame differences.
4. **Adaptive noise floor.** Each joint learns its own jitter level while still and sets its dead zone at 4× that level, so it works with different cameras, lighting and distances.
5. **Movements and gestures.** A debounced moving flag per joint. When a joint stops, it reports the movement's direction, range of motion, duration and peak speed. The start is backdated to when the motion actually began, so the range is exact.

| Joint | Angles reported |
|---|---|
| Head (neck) | turn (yaw), nod (pitch), tilt (roll), relative to the chest |
| Torso | forward lean, side lean, twist (shoulders vs hips) |
| Shoulders, hips | elevation, forward (flexion) and sideways (abduction) components |
| Elbows, knees, wrists | flexion |
| Ankles | dorsiflexion (toes up +, pointed down -) |
| Fingers (Hands on) | flexion at all three joints of each finger, curl, pinch distance |

**Gestures:** hand raised, both hands up, waving, clap, squat, knee lift, T-pose, head turn, nodding, head shake, leaning, plus hand shapes (fist, open palm, pointing, victory, thumbs up/down, pinch, horns).

**Accuracy (from the test suite):** a synthetic body with known joint angles round-trips through the engine to within 0.5°. Movement ranges come back exact ("bent 10° → 120°" for a scripted 10° → 120°). With 6 to 10 mm of simulated landmark jitter, a still body produces no false movements or gestures. Real-world accuracy is bounded by MediaPipe's landmark quality. Depth (toward/away from the camera) is its weakest axis, so motion across the camera's view is measured best.

## The 3D view

- **Articulated figure** with pelvis, chest, neck, head (a visor shows where the face points), arms, hands with five articulated fingers, legs and feet. It is fitted to the person's measured bone lengths and kept grounded, so squats and knee lifts look right.
- **Heat glow:** each body part lights up amber to red with its own speed. Joints grow as they move.
- **Motion trails** behind the hands, feet and head, and **3D velocity arrows** on the fastest parts.
- **Live angle labels** at the joints (Body view).
- **Landmarks overlay:** the raw measured skeleton drawn over the figure, so you can compare the measurement with the rig.
- **Body view** follows the selected person up close and fades the walls. Up to 4 people are tracked, each with their own color.

Keyboard: `C` camera · `H` hands · `D` demo · `V` body view · `S` landmarks · `T` trails · `A` angles · `R` RF coverage · `M` sound · `I` info.

URL options: `?demo=1` starts the demo, `?view=body` starts close up, `?model=lite|full|heavy` picks the pose model (default `full`).

---

## How the WiFi channel works

Your Mac's WiFi radio picks up tiny changes in signal strength whenever someone moves through the room. The app samples that signal 20 times per second, runs a frequency analysis and classifies what it sees: quiet, motion burst, or a walking rhythm.

- **Swift sampler** reads RSSI, noise floor and link rate from CoreWLAN at ~20 Hz
- **Gateway ping** measures round-trip jitter at 5 Hz (motion causes it)
- **ESP32 CSI frames** over UDP port 5566 (optional, much more sensitive)

The signal processor builds a quiet baseline, then watches for variance spikes (motion) and periodic fluctuations in the 0.8 to 2.6 Hz band (walking). The peak must be narrow, stable and sustained before it commits to a walking call.

## What is real vs reconstructed

| What you see | What it actually is |
|---|---|
| RSSI, noise floor, link rate, RTT jitter | **Measured** from this Mac's radio |
| Presence, motion, walking, step cadence | **Derived** by DSP on the measured signal |
| Where the translucent RF figure walks | **Inferred**: a reconstruction consistent with the RF state |
| Joint angles, speeds, gestures, finger shapes | **Measured** from camera landmarks, computed in the browser |
| Anything while Demo or `npm run simulate` is on | **Simulated**, and labelled so in the UI |

A single WiFi link cannot locate or image a body, so body-part motion needs the camera. Pairing camera landmarks with ESP32 CSI frames is how a model can later learn pose from radio alone (the approach research systems such as RuView take).

## Upgrade path

**Right now (Mac only):** presence, motion and gait cadence across the sensing field, plus camera body tracking.

**Add one ESP32 (~$9):** flash it with [esp32-csi-tool](https://github.com/StevenMHernandez/ESP32-CSI-Tool) and send frames to UDP port 5566. The app switches to CSI mode automatically:

```json
{"t": 1234567890.0, "node": "living-room", "csi": [21.4, 19.8, 23.1]}
```

Frames are validated: at most 512 finite subcarrier values, a `node` id of up to 32 letters, digits, `.`, `_` or `-`, and timestamps more than 30 s away from the server clock are replaced.

**Add more ESP32s:** one per room gives full-home coverage. Give each a `node` id and the HUD tracks each one separately.

## Customize your floor plan

Edit `web/house.json`. Units are meters, origin at the south-west corner.

- `innerWalls` with optional `door` gaps
- `furniture` boxes and `rooms` labels
- `router.at` and `laptop.at`: place them where your devices actually are (tracked people appear in front of `laptop`)
- `walkPath`: the loop the RF figure follows when walking is detected

## Development

```
npm test        # 37 tests: kinematics, filters, motion engine, gestures, 3D rig, DSP, CSI parsing
npm run lint    # ESLint
npm run check   # both
```

Server settings: `PORT` (8777), `HOST` (`127.0.0.1`; set `0.0.0.0` to serve your LAN), `CSI_PORT` (5566), `SIMULATE=1`.

| Path | What it does |
|---|---|
| `server/server.js` | Runs the WiFi pipelines, serves the app and its libraries, broadcasts over WebSocket |
| `server/dsp.js` | WiFi signal processing and state detection |
| `server/csi.js` | Validation of ESP32 CSI frames |
| `server/simulator.js` | Synthetic WiFi channel for `npm run simulate` |
| `sampler/wifisampler.swift` | Reads WiFi signal from CoreWLAN. Rebuild: `swiftc -O sampler/wifisampler.swift -o sampler/wifisampler` |
| `web/js/motion/` | Body-part motion engine: landmarks, kinematics, motion engine, gestures, hand analysis, synthetic body and demo choreography |
| `web/js/sources/` | Pose sources: camera (MediaPipe) and the simulated demo |
| `web/js/scene/` | Three.js stage, articulated figure, motion effects, floor plan |
| `web/js/ui/` | Panels, charts, activity log, camera overlay |
| `test/` | Test suite (`node --test`) |

Three.js and MediaPipe are served from `node_modules`, so the page needs no CDN. MediaPipe's model weights download once from Google's model storage and are then cached by the browser.

---

Only use this on networks and in spaces where you have permission, and with the consent of the people being sensed.
