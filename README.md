# Worship Lyrics: a scrolling lyrics view driven by ProPresenter 7

Worship Lyrics reads the live slide from ProPresenter and turns the song into a smooth scrolling lyrics view. It sends that view back into ProPresenter as a live video feed (NDI) with a transparent background. The live line is bright and sharp, sung lines fade away, and upcoming lines wait below. It follows the operator forward, backward and back to a repeated chorus.

**[Download the latest release](https://github.com/JoshNassar94/propresenter-lyrics/releases/latest)** · **[Setup guide (PDF)](docs/Worship%20Lyrics%20Setup%20Guide.pdf)**

![Worship Lyrics following a song in its three styles: scrolling column, 3D space and zoom tunnel](docs/media/demo.gif)

| Scrolling column | 3D space | Zoom tunnel |
|---|---|---|
| ![Scrolling column style](docs/media/column.png) | ![3D space style](docs/media/space.png) | ![Zoom tunnel style](docs/media/tunnel.png) |

*Shown over a sample background. In ProPresenter the lyrics sit over your own background or video.*

## What you need

- A Mac with Apple Silicon (M1 or newer), running ProPresenter 7.9.1 or newer
- `Worship-Lyrics-arm64.zip` from the [latest release](https://github.com/JoshNassar94/propresenter-lyrics/releases/latest)

## 1. Install the app (once)

1. Double-click the zip to unzip it. Drag **Worship Lyrics.app** into **Applications**.
2. Open it. macOS blocks it the first time. Go to **System Settings → Privacy & Security**, scroll down, and click **Open Anyway**.
3. Check the menu bar for **NDI ○**. The app has no window and no Dock icon; that menu bar item is the whole app.
4. To start it automatically: **System Settings → General → Login Items**, add Worship Lyrics.

## 2. Set up ProPresenter (once)

1. **Network:** Settings → Network → turn on **Enable Network** and set the port to **57807**.
2. **Video input:** Settings → Inputs → Video Inputs → add an **NDI** input. Pick **<this Mac's name> (Lyrics)** and set **Alpha Type** to **Straight**. Name it "Lyrics NDI".
3. **Prop:** make a prop called "Lyrics View". Add a full-screen **Video Input** object set to Lyrics NDI.
4. **Look:** make a look called "Lyrics View". On the audience screens, turn the **Slide** layer off and **Props** on.
5. **Check:** turn on the Lyrics View prop. The menu bar item changes to **NDI ● 1**, meaning ProPresenter is receiving.

If ProPresenter must use a different port, quit the app and start it from Terminal with that port:

```bash
open -a "Worship Lyrics" --args --url="http://localhost:8080/?port=NNNN"
```

## 3. Prepare songs

Most songs work as they are. The lyrics follow the arrangement selected in ProPresenter.

- **Title and blank slides:** name the group or slide label **Title** or **Blank** and it stays out of the lyrics. Empty and disabled slides are skipped too.
- **A different look for one song (optional):** add the line `look: tunnel`, `look: space` or `look: column` to any slide's notes. A saved preset name works too, for example `look: Christmas`. Songs without the line use the main look. More in [Per-song looks](#per-song-looks-from-slide-notes).

## 4. Each service

1. Open ProPresenter and Worship Lyrics, in either order.
2. Turn on the **Lyrics View** prop and switch to the **Lyrics View** look.
3. Run slides as normal. The lyrics scroll to each new slide, including jumps back to a chorus. Clearing the slide fades them out.

## 5. Change the design

Every design setting is on one settings page, with a live preview. Changes reach the screens as you make them, so there are no files to edit.

**To open it:** click **NDI** in the menu bar → **Open Settings Page**. From another computer on the same network, go to `http://<this Mac's IP>:8080/settings.html`.

| To change… | Use this section |
|---|---|
| Overall style: scrolling column, 3D space or zoom tunnel | **Style** |
| Font, size, weight, ALL CAPS, alignment | **Text** |
| Where the current line sits, side margins, line width | **Spacing & position** |
| Text color, background (transparent or a solid color) | **Colors** |
| Shadow behind the text | **Drop shadow** |
| How sung and upcoming lines look: how many show, fade, blur | **Previous slides**, **Upcoming slides** |
| What the screen does on a blank slide | **Blank slides** |
| How fast it scrolls to the next slide | **Motion** |
| Depth, swing and twist of the 3D styles | **3D space**, **Zoom tunnel**, **Camera** |

Buttons at the top:

- **Undo / Redo** (⌘Z / ⇧⌘Z): step back through changes.
- **Save as…** keeps the current design under a name, and **Load** brings it back. That name also works in a song's notes (`look: <name>`, see step 3).
- **Revert** throws away changes not yet applied. **All defaults** resets everything.
- **Live** is on by default, so changes go straight to the screens. Turn it off to try things in the preview only, then click **Apply to output**.

Hover over any setting, or its **?**, to see what it does. Fonts must be installed on this Mac. Keep the background **Transparent** so the lyrics sit over ProPresenter's own background. The app keeps your design in `~/Library/Application Support/Worship Lyrics/settings.json`.

## If something's wrong

| Problem | Fix |
|---|---|
| No "(Lyrics)" source to pick in ProPresenter | Check that **NDI ○** is in the menu bar. If its menu says the name is in use, close the other app sending NDI as "Lyrics". |
| The feed shows but no lyrics appear | Check Enable Network is on with port 57807. Then menu bar → **Reload Lyrics Page**. |
| Menu bar stays at **NDI ○** | ProPresenter isn't using the feed. Check the video input and that the prop is on. |
| A title slide shows up as lyrics | Name its group or label **Title**. |

## License

Free to use, change and share under the [MIT License](LICENSE).

The app includes the NDI® runtime, which is redistributed under its own license (`libndi_licenses.txt` inside the app) and isn't covered by the MIT License. NDI® is a registered trademark of Vizrt NDI AB.

---

# For developers

Everything below is for running from source, building the app, or changing the code.

## Making a release

1. Build the app (see [Building the app](#building-the-app)): `cd ndi-sender && npm install && npm run build`.
2. Rename `ndi-sender/dist/Worship Lyrics-arm64.zip` to `Worship-Lyrics-arm64.zip` (GitHub turns spaces in file names into dots).
3. Create a release on GitHub and attach the zip and `docs/Worship Lyrics Setup Guide.pdf`.

The build copies the repo's `settings.json`, if there is one, into the app as its starting design. Delete or move it before building to ship the defaults from `config.js` instead.

## Files

| File | What it is |
|---|---|
| `index.html` | The whole app (one page, no build step) |
| `config.js` | Settings: ProPresenter host and port, font, size, colors, fade, motion, which slides to hide |
| `settings.html` | The look editor, with a live preview (served by `serve.mjs`) |
| `settings.json` | The look saved from `settings.html`. It's created on the first save and holds only the values that differ from `config.js` |
| `mock-data.js` | Two sample songs (original test lyrics) for mock mode |
| `serve.mjs` | Optional zero-dependency Node server. It serves the page and proxies ProPresenter's API, which avoids browser CORS blocks |
| `tools/fake-propresenter.mjs` | A fake ProPresenter API for testing the real network path without ProPresenter |
| `ndi-sender/` | Worship Lyrics.app: a menu-bar app that sends the page to ProPresenter as NDI (see [Building the app](#building-the-app)) |

## Quick start

1. In ProPresenter: **Settings → Network → Enable Network**. Note the port.
2. Put that host and port in `config.js`, or pass them in the URL (`?host=192.168.1.20&port=50001`).
3. Run the server (Node 18+):
   ```bash
   node serve.mjs
   ```
4. Open `http://localhost:8080/`. Add `?debug=1` to see a connection badge while you set it up.

Mock mode needs no ProPresenter: open `http://localhost:8080/?mock=1`. It plays through two songs, including a title slide, a backward jump to the first chorus, a disabled slide and a blank. Keys: `←/→` step, `0–9` jump to a slide, `c` chorus, `b` blank, `x` clear, `n` next song, `space` pause or resume.

## Styles

Pick one in the settings page under **Style**, or with `?style=` in the URL. All styles follow ProPresenter live, including jumps back to a chorus and skipped slides.

| Style | What it looks like |
|---|---|
| `column` | The whole song in one scrolling column |
| `space` | Lines float along a path in 3D depth. The camera glides and turns to each new slide, previous lines sweep past the camera, and upcoming ones wait in the distance. Uses the browser's own 3D, so there are no extra libraries |
| `tunnel` | Zoom tunnel: each line starts small in the distance and the camera flies forward to it. The line you just sang flies past the camera |

Each 3D style has its own settings (3D space: depth, swing, drop, turn and tilt; tunnel: distance, drop and twist), and both share the camera lens. The previous and upcoming slide settings apply to every style.

## Per-song looks (from slide notes)

Each song can have its own look. In ProPresenter, add this line to the notes of any slide in the song. The title slide is a good place:

```
look: Tunnel Night
```

When that song goes live, the screens switch to the settings-page preset called **Tunnel Night**. They switch during the crossfade between songs, so nobody sees the change. Songs without a tag use the main look.

- **Preset names:** save a preset on the settings page with **Save as…**, then use its name in the notes. Capital letters don't matter.
- **Style only:** `look: tunnel`, `look: space` or `look: column` keeps the main look and only changes the style. That works with no preset at all. (If a preset has the same name, the preset wins.)
- **Other notes:** the tag can share the notes with anything else. Only the `look:` line is read, and the audience never sees notes.
- **A wrong name** (no preset or style by that name) falls back to the main look and logs a warning in the page's console.
- **URL settings still win.** An output opened with `?style=column` stays in the column style, even for a tagged song.
- **Editing the look while a tagged song is live:** the screens keep showing that song's preset. Changes to the main look appear on the next song without a tag. To change a song's look, load its preset, edit it and save it again under the same name.
- **Turning it off:** set `songLooks: false` in `config.js`, or add `?songLooks=0` to an output's URL.

The second song in mock mode, *Steady Ground*, is tagged `look: tunnel` as an example.

## Changing the look (settings page)

Open `http://localhost:8080/settings.html`. From another computer on the network, use this Mac's address in place of `localhost`. The page has controls for:

- font, weight, size, line height, letter spacing, case and alignment
- gap between slides, side margin, line width, and where the active line sits on screen
- current slide color and background (transparent or solid)
- drop shadow: softness, strength, offset and color
- previous and upcoming slides, each with the same set of settings: how many show, color, brightness, extra fade per slide, minimum brightness, blur and size. **Copy from upcoming** / **Copy from previous** makes one side match the other in a click
- blank slides: hide them (the screen dims while one is live), or leave an empty space of a set height in the scroll, so the sung lines move up and the current-slide spot is empty
- scroll speed

With **Live** on (the default), every change reaches the screens as you drag: the app's NDI feed, any OBS or vMix browser source, and any other open lyrics page. They restyle in place, without reloading or losing their place in the song. Turn **Live** off to experiment in the preview only, then click **Apply to output** (or **Revert**).

- **Undo/Redo:** use the buttons, ⌘Z and ⇧⌘Z (or Ctrl+Z and Ctrl+Y). Dragging a slider counts as one step.
- **Defaults:** each section has its own **Defaults** button, and **All defaults** resets everything. Both ask first, and both can be undone.
- **Presets:** **Save as…** stores the current values under a name, and **Load** brings them back.
- **Help:** hover over any setting, or its **?**, for what it does.
- **Any value:** sliders cover the usual range. To go further, type into the number box next to a slider; the slider stretches to match.

Which setting wins: `config.js` < saved look (or the song's [preset from its slide notes](#per-song-looks-from-slide-notes)) < URL parameters. A value set in an output's URL always beats the settings page, for that output only.

Fonts must be installed on the Mac running the app. In Chrome or Edge, **List fonts on this computer** adds every installed font to the menu. Anyone who can reach port 8080 can change the look, so keep the server on a trusted network.

## OBS, vMix and NDI

- **OBS:** add a Browser Source with URL `http://localhost:8080/`, sized to your canvas (for example 1920×1080). The default background is transparent, so the lyrics key over your video.
- **vMix:** add a Web Browser input with the same URL.
- **NDI / room screens:** use the Worship Lyrics app. Or send an OBS scene out over NDI, or use vMix's NDI output. For a screen that needs a solid background, use for example `http://localhost:8080/?background=%23000000`.
- Every `config.js` setting can be set in the URL. That lets each output use its own look, for example a stream overlay at `?fontSize=4.5vh&textShadow=none` and a room screen at `?background=%23000&textAlign=center`.

## ProPresenter API used (checked against the official OpenAPI spec)

The spec is at https://openapi.propresenter.com/ (the raw file is `swagger.json`).

| Purpose | Endpoint | Response shape |
|---|---|---|
| Active presentation and all slide text | `GET /v1/presentation/active` | `{ presentation: { id:{uuid,name,index}, groups:[{ name, color, slides:[{ enabled, notes, text, label, color, size }] }], has_timeline, presentation_path, destination } }` |
| Active slide index | `GET /v1/presentation/slide_index` | `{ presentation_index: { index, presentation_id:{uuid,name,index} } \| null }` |
| A specific presentation | `GET /v1/presentation/{uuid}` | Same presentation object as above |
| Change notifications | `POST /v1/status/updates` with body `["presentation/active","presentation/slide_index"]` | A long-lived chunked response. Each update is `{ "url": "...", "data": <same shape as that GET> }` followed by CRLF CRLF (needs ProPresenter 7.9.1 or newer) |
| Reachability / version | `GET /version` | |

How the page uses them:
- It opens one `status/updates` stream for both topics and also does one GET of each on connect.
- When the index's `presentation_id.uuid` changes, it loads that presentation and rebuilds the column with a short crossfade.
- The slide index is flat across all groups' slides in order. Each index maps to a visible line, so any jump animates to the right place.
- It also polls `slide_index` every `pollMs` (200 ms, about 2 ms per request) alongside the stream. Whichever sees a change first wins, and repeated failures trigger a reconnect.
- Why both: on ProPresenter 22.1 (tested 2026-12-07) the `status/updates` and `?chunked=true` streams send the initial state but then drop or delay later slide changes. Polling makes slide following reliable. ProPresenter 22.1 also sends CORS headers, so `connection: 'auto'` connects directly and `serve.mjs` is only needed to serve the page.
- If streaming isn't available (older ProPresenter, or it fails twice), the page polls `slide_index` every `pollMs` instead.
- Each `GET` endpoint also takes `?chunked=true` and `?sse` for per-endpoint streaming. The page uses the aggregate `status/updates` endpoint, because browsers cap the number of open connections.

## Hidden slides

Hidden from the column:
- Empty slides
- Disabled slides
- Slides whose group or label matches `^(title|blank)$`
- The first slide, if `skipFirstSlide: true` (for songs whose title slide has no group or label)

When the operator lands on a hidden slide, the column holds at the nearest earlier line and dims everything (`onHiddenSlide: 'dim'`, or `'hold'` to keep the last line lit). When ProPresenter is cleared, the column fades out (`onClear`).

## Connection modes

`connection: 'auto'` (the default) first tries ProPresenter directly from the browser. If the browser blocks that (no CORS headers), it falls back to `serve.mjs`'s `/pp/<host>:<port>/…` proxy. Opening `index.html` as a file works for mock mode. For live mode, serve it with `serve.mjs` so the proxy is available.

## Testing without ProPresenter

```bash
node tools/fake-propresenter.mjs --port 1025 --step-ms 2000
```
```bash
node serve.mjs
```
Then open `http://localhost:8080/?host=127.0.0.1&port=1025&debug=1`.

## Building the app

`ndi-sender/` is the menu-bar app. It renders the lyrics page in a hidden Chromium window and sends it out as an NDI source with a transparent background.

1. **NDI runtime:** the build copies `/usr/local/lib/libndi.dylib` into the app. Installing [NDI Tools](https://ndi.video/tools/) puts it there. To use another copy, set `NDI_LIB` to its path.
2. **Install** (once, Node 18+):
   ```bash
   cd ndi-sender && npm install
   ```
3. **Build:**
   ```bash
   cd ndi-sender && npm run build
   ```
   This makes `ndi-sender/dist/Worship Lyrics-darwin-arm64/Worship Lyrics.app`, and `Worship Lyrics-arm64.zip` next to it. For Intel Macs, use `npm run build -- x64`, or `npm run build -- universal` for one app that runs on both.

While working on the code, `npm start` in `ndi-sender/` runs it without building.

The app sends `<MACHINE> (Lyrics)` at 1920×1080, 60 fps. If another source on the Mac already uses that name, it waits and takes over when that source stops. If nothing is running on port 8080, it starts its own lyrics server. When a `node serve.mjs` from the repo is already running on port 8080, the app uses that server and the repo's `settings.json`. Otherwise it keeps its look in `~/Library/Application Support/Worship Lyrics/settings.json`. Rebuild after changing the page or `config.js`.

Options go after `npm start --`, for example `npm start -- --url="http://localhost:8080/?style=space" --fps 30`. For the built app, use `open "Worship Lyrics.app" --args --fps 30`:

| Option | Default | What it does |
|---|---|---|
| `--url` | `http://localhost:8080/` | The page to send. Add URL settings here, such as `?style=tunnel` |
| `--name` | `Lyrics` | NDI source name. Use different names to run more than one sender |
| `--width`, `--height` | `1920`, `1080` | Output size in pixels |
| `--fps` | `60` | Frame rate |
| `--capture` | `texture` (macOS), `bitmap` (Windows) | `texture` takes frames straight from the GPU (macOS only). `bitmap` is a slower fallback |
| `--alpha` | `straight` | `premultiplied` sends Chromium's pixels without converting them; tick **Premultiplied** on the receiving input |
| `--verbose` | off | Logs the frame rate every 2 seconds, plus the page's console. The log is also written to a file: menu → **Open Log** |

How it stays smooth: Chromium renders the page on the GPU and hands over each frame as a GPU texture. A separate thread sends each frame the moment it's ready, so the output follows the page's own frame clock. `node tools/ndi-probe.js "Lyrics"` in `ndi-sender/` measures the smoothness of any NDI source.

## Windows (experimental)

The NDI sender also runs on Windows 10/11 (x64). Everything else (the page, the settings page, `serve.mjs`) is already cross-platform.

1. Install [NDI Tools](https://ndi.video/tools/) (it includes the NDI runtime and sets `NDI_RUNTIME_DIR_V6`), and Node 18+ for Windows. Work from a folder on the Windows drive (not inside WSL).
2. `cd ndi-sender && npm install && npm start`. With npm 11.21 or newer, if `npm start` says Electron failed to install, run `node node_modules/electron/install.js` once (npm now skips install scripts it hasn't been told to trust; `allowScripts` in `package.json` covers koffi). A dot appears in the tray (grey ring: no receivers, green: ProPresenter is receiving, orange: the NDI name is in use). Click it for the menu, including **Start with Windows**.
3. `npm run build` makes `ndi-sender/dist/Worship Lyrics-win32-x64/Worship Lyrics.exe` and `Worship-Lyrics-win32-x64.zip`, with the NDI runtime DLL bundled.

Differences from macOS:

- Frames are captured with `--capture bitmap` (the GPU texture path reads macOS IOSurfaces). Check the frame rate with `--verbose`, then tray → **Open Log**: Electron's console output doesn't reach PowerShell on Windows, so the log file is the place to read it (`%APPDATA%\worship-lyrics-ndi\<name>\lyrics-ndi.log`; the previous run is kept as `lyrics-ndi.old.log`).
- Chromium's premultiplied alpha is converted to straight alpha in JS on the send thread. To skip that work, start with `--alpha premultiplied` and tick **Premultiplied** on ProPresenter's NDI input instead of choosing Straight.
- The source is named `<COMPUTER> (Lyrics)`; Windows computer names are usually upper case.
- Write the page as `--url=http://...`, never `--url http://...` followed by other options: on Windows, Chromium quits silently when a URL argument is followed by more arguments.
- If port 8080 is taken (a local web server, Docker, WSL), the app says so; start it with another port, for example `--url=http://localhost:8090/`.
