// Worship Lyrics NDI sender: renders the lyrics page in an offscreen Chromium window and sends
// it as an NDI source, so ProPresenter can take it in without OBS.
//
//   npm start                                  -> NDI source "<MACHINE> (Lyrics)", 1920x1080, 60 fps
//   npm start -- --name "Lyrics" --fps 30 --width 3840 --height 2160 --url="http://localhost:8080/?style=space"
//
// It starts the repo's serve.mjs itself when nothing is answering at --url on this machine.
// `npm run build` packages it as "Worship Lyrics.app" (see build.js).
//
// How it stays smooth (the same approach as OBS's browser source + NDI plugin):
//   - Chromium renders the page on the GPU, offscreen, and hands over each new frame.
//   - A send loop on its own thread (send-worker.js) sends each frame the moment Chromium finishes
//     it, so the output follows the page's own frame clock, and repeats the last frame while the
//     page is still.

const { app, BrowserWindow, Tray, Menu, nativeImage, shell, dialog, powerSaveBlocker } = require('electron');
const { Worker } = require('node:worker_threads');
const { fork } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const util = require('node:util');

/* ---------------------------------------------------------------- options */

// Options take "--name value" or "--name=value". On Windows, prefer "--url=...": Chromium quits
// without a word (exit code -1) when a URL given as a separate argument is followed by more
// arguments, e.g. `--url http://localhost:8080/ --fps 30`.
function arg(name, fallback) {
  const eq = process.argv.find((a) => a.startsWith('--' + name + '='));
  if (eq) return eq.slice(name.length + 3);
  const i = process.argv.indexOf('--' + name);
  if (i > -1 && process.argv[i + 1] !== undefined) return process.argv[i + 1];
  const env = process.env['LYRICS_NDI_' + name.toUpperCase()];
  return env !== undefined ? env : fallback;
}
const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';

const OPT = {
  url: arg('url', 'http://localhost:8080/'),
  name: arg('name', 'Lyrics'),   // ProPresenter sees "<this Mac's name> (Lyrics)"; same name OBS used
  width: Number(arg('width', 1920)),
  height: Number(arg('height', 1080)),
  fps: Number(arg('fps', 60)),
  // 'texture' (GPU, smoother) or 'bitmap'. Texture capture reads macOS IOSurfaces, so other
  // platforms use bitmap for now.
  capture: arg('capture', IS_MAC ? 'texture' : 'bitmap'),
  // 'straight' converts Chromium's premultiplied pixels to the straight alpha NDI expects.
  // 'premultiplied' sends them as they are (saves CPU): tick "Premultiplied" on ProPresenter's input.
  alpha: arg('alpha', 'straight'),
  verbose: process.argv.includes('--verbose'),
};
const VALUE_OPTIONS = ['url', 'name', 'width', 'height', 'fps', 'capture', 'alpha'];
// This run's options as "--name=value", for starting the app again at login (see above for why).
function loginArgs() {
  const out = process.defaultApp ? [path.resolve(process.argv[1])] : [];   // npm start: the app folder
  for (const k of VALUE_OPTIONS) if (process.argv.some((a) => a === '--' + k || a.startsWith('--' + k + '='))) out.push(`--${k}=${OPT[k]}`);
  if (OPT.verbose) out.push('--verbose');
  return out;
}
const pageUrl = new URL(OPT.url);
// Everything logged also goes to a file (tray menu → Open Log): on Windows, Electron is a windowed
// program and its console output never reaches the terminal that started it. Lines logged before
// the file is open are held until then.
let logFd = null;
const pendingLog = [];
const log = (...a) => {
  console.log('[lyrics-ndi]', ...a);
  const line = `${new Date().toLocaleString('sv')} ${util.format(...a)}\n`;
  if (logFd === null) return pendingLog.push(line);
  try { fs.writeSync(logFd, line); } catch {}   // written at once, so nothing is lost when the app exits
};
if (OPT.capture === 'texture' && !IS_MAC) { log('--capture texture is only available on macOS; using bitmap'); OPT.capture = 'bitmap'; }
const { copySurface } = OPT.capture === 'texture' ? require('./iosurface') : {};

// One page pixel = one output pixel, even on a Retina Mac.
app.commandLine.appendSwitch('force-device-scale-factor', '1');
// Keep animations at full speed although the window is never on screen.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

// One copy per NDI source name (two different names, e.g. two outputs, can run side by side).
app.setPath('userData', path.join(app.getPath('appData'), 'worship-lyrics-ndi', OPT.name.replace(/[^\w.-]+/g, '_')));
const LOG_FILE = path.join(app.getPath('userData'), 'lyrics-ndi.log');
if (!app.requestSingleInstanceLock()) { log(`"${OPT.name}" is already running`); app.exit(0); }
else openLogFile();

// Start a fresh log each run and keep the previous one as lyrics-ndi.old.log.
function openLogFile() {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    if (fs.existsSync(LOG_FILE)) fs.renameSync(LOG_FILE, LOG_FILE.replace(/\.log$/, '.old.log'));
    logFd = fs.openSync(LOG_FILE, 'w');
    for (const line of pendingLog) fs.writeSync(logFd, line);
  } catch (e) {
    console.error('[lyrics-ndi] cannot write the log file', LOG_FILE, e.message);
  }
  pendingLog.length = 0;
}

/* ---------------------------------------------------------------- lyrics server */

let server = null;

function ping(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => { res.resume(); resolve(res.statusCode < 500); });
    req.setTimeout(1500, () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

// Which lyrics server to run, and where it keeps the saved look:
//   - the built app: its own copy of the page in site/, with the look in
//     ~/Library/Application Support/Worship Lyrics (seeded from the look saved where it was built)
//   - npm start: the repo folder above this one, with the look in the repo's settings.json
//   - LYRICS_ROOT overrides the folder in both cases
function serverSetup() {
  const bundled = path.join(__dirname, 'site');
  const root = process.env.LYRICS_ROOT || (fs.existsSync(path.join(bundled, 'serve.mjs')) ? bundled : path.join(__dirname, '..'));
  const script = path.join(root, 'serve.mjs');
  if (!fs.existsSync(script)) return null;
  if (root !== bundled) return { script, env: {} };
  const dataDir = path.join(app.getPath('appData'), 'Worship Lyrics');
  const settings = path.join(dataDir, 'settings.json');
  const seed = path.join(bundled, 'settings.seed.json');
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(settings) && fs.existsSync(seed)) { fs.copyFileSync(seed, settings); log('saved look: started from the one built into the app'); }
  return { script, env: { LYRICS_DATA_DIR: dataDir } };
}

// True when a Worship Lyrics server (serve.mjs) answers at origin, and not some other web server
// that happens to use the port (a local WordPress, a Docker container, ...).
function isLyricsServer(origin) {
  return new Promise((resolve) => {
    const req = http.get(origin + '/config.js', (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { if (body.length < 4096) body += d; });
      res.on('end', () => resolve(res.statusCode === 200 && body.includes('LYRICS_CONFIG')));
    });
    req.setTimeout(1500, () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

async function ensureServer() {
  if (!pageUrl.protocol.startsWith('http')) return;
  if (await isLyricsServer(pageUrl.origin)) return log('using the lyrics server already running at', pageUrl.origin);
  if (await ping(pageUrl.origin + '/')) {
    const port = pageUrl.port || '80';
    const msg = `Another program is already using port ${port} (${pageUrl.origin} is not the lyrics server), so the lyrics page can't start there.\n\n` +
      `Close that program, or start Worship Lyrics on another port, for example:\n  --url=http://localhost:8090/`;
    log(msg.replace(/\n+/g, ' '));
    dialog.showMessageBox({ type: 'warning', title: 'Worship Lyrics', message: 'Port ' + port + ' is in use', detail: msg });
    return;
  }
  if (!['localhost', '127.0.0.1', '[::1]'].includes(pageUrl.hostname)) return log('lyrics server at', pageUrl.origin, 'is not answering yet; will keep retrying');
  const port = pageUrl.port || '80';
  log('starting serve.mjs on port', port);
  const setup = serverSetup();
  if (!setup) return log('serve.mjs not found; start it yourself (node serve.mjs in the repo folder) or set LYRICS_ROOT');
  if (setup.env.LYRICS_DATA_DIR) log('saved look is kept in', setup.env.LYRICS_DATA_DIR);
  server = fork(setup.script, ['--port', port], {
    cwd: path.dirname(setup.script),
    env: { ...process.env, ...setup.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  for (const out of [server.stdout, server.stderr]) {
    out.on('data', (d) => { for (const l of String(d).split(/\r?\n/)) if (l.trim()) log('serve.mjs:', l); });
  }
  server.on('exit', (code) => { log('serve.mjs exited', code); server = null; });
  for (let i = 0; i < 50 && !(await isLyricsServer(pageUrl.origin)); i++) await new Promise((r) => setTimeout(r, 100));
}

/* ---------------------------------------------------------------- render */

// Two frame slots: the page writes into one while the send thread reads the other, so a frame is
// never dropped because both happened at once. ctrl: [published slot, stop flag, seq slot 0,
// seq slot 1, frame counter]. A slot's seq is odd while it's being written.
const PUB = 0, STOP = 1, SEQ0 = 2, COUNT = 4;
const bytes = OPT.width * OPT.height * 4;
const slots = [new SharedArrayBuffer(bytes), new SharedArrayBuffer(bytes)];   // premultiplied BGRA
const slotBufs = slots.map((b) => Buffer.from(b));
const ctrl = new Int32Array(new SharedArrayBuffer(5 * 4));
let worker = null;
let win = null;
let tray = null;
let paints = 0, paintMs = 0, sizeWarned = false, formatLogged = false, sendError = null;
let status = { sendFps: 0, late: 0, torn: 0, receivers: 0 };

// Puts a new page frame into the free slot and publishes it to the send thread.
// fill(dest) writes premultiplied BGRA into dest and returns false if it couldn't.
function publish(fill) {
  const t0 = performance.now();
  const w = 1 - Atomics.load(ctrl, PUB);       // the slot the send thread isn't reading
  Atomics.add(ctrl, SEQ0 + w, 1);              // odd: writing
  const ok = fill(slotBufs[w]);
  Atomics.add(ctrl, SEQ0 + w, 1);              // even: complete
  if (!ok) return;
  Atomics.store(ctrl, PUB, w);
  Atomics.add(ctrl, COUNT, 1);
  Atomics.notify(ctrl, COUNT);                 // wake the send thread
  paints++;
  paintMs += performance.now() - t0;
}

function wrongSize(width, height) {
  if (width === OPT.width && height === OPT.height) return false;
  if (!sizeWarned) log(`page drew ${width}x${height}, expected ${OPT.width}x${OPT.height}; skipping those frames`);
  sizeWarned = true;
  return true;
}

// GPU texture mode (the default, like OBS's browser source): Chromium hands over each frame as an
// IOSurface. We copy its pixels out and give the texture straight back.
function onTexturePaint(e) {
  const tex = e.texture;
  if (!tex) return;
  try {
    const info = tex.textureInfo;
    if (info.widgetType !== 'frame' || wrongSize(info.codedSize.width, info.codedSize.height)) return;
    if (!formatLogged) {
      log(`texture frames: ${info.pixelFormat}, ${info.codedSize.width}x${info.codedSize.height}`);
      if (info.pixelFormat !== 'bgra') log(`warning: expected bgra texture frames, got ${info.pixelFormat}; colors may be off (try --capture bitmap)`);
      formatLogged = true;
    }
    publish((dest) => copySurface(info.handle.ioSurface, dest, OPT.width, OPT.height));
  } finally {
    tex.release();
  }
}

// Bitmap mode: Chromium copies each frame into memory for us (slower; drops more frames).
function onBitmapPaint(_e, _dirty, image) {
  const { width, height } = image.getSize();
  if (wrongSize(width, height)) return;
  publish((dest) => { image.toBitmap().copy(dest, 0, 0, bytes); return true; });
}

function createWindow() {
  win = new BrowserWindow({
    width: OPT.width, height: OPT.height, show: false, frame: false, transparent: true,
    backgroundColor: '#00000000', useContentSize: true,
    enableLargerThanScreen: true,
    webPreferences: {
      offscreen: OPT.capture === 'texture' ? { useSharedTexture: true, sharedTexturePixelFormat: 'argb' } : true,
      backgroundThrottling: false, contextIsolation: true, sandbox: true,
    },
  });
  // Windows shrinks a new window to fit the screen's work area (1080 minus the taskbar on a 1080p
  // screen). The window is never shown, so set the exact output size again.
  if (!IS_MAC) win.setContentSize(OPT.width, OPT.height);
  win.webContents.setFrameRate(OPT.fps);
  win.webContents.on('paint', OPT.capture === 'texture' ? onTexturePaint : onBitmapPaint);
  win.webContents.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    if (!isMainFrame) return;
    log('page failed to load:', desc, `(${code}); retrying in 2 s`);
    setTimeout(() => win && !win.isDestroyed() && win.loadURL(pageUrl.href), 2000);
  });
  win.webContents.on('render-process-gone', (_e, d) => {
    log('page renderer stopped:', d.reason, '; reloading');
    setTimeout(() => win && !win.isDestroyed() && win.loadURL(pageUrl.href), 500);
  });
  win.webContents.on('console-message', (e) => { if (OPT.verbose) log('page:', e.message); });
  win.loadURL(pageUrl.href);
}

function startWorker() {
  worker = new Worker(path.join(__dirname, 'send-worker.js'), {
    workerData: { name: OPT.name, fps: OPT.fps, width: OPT.width, height: OPT.height, slots, ctrlBuf: ctrl.buffer, alpha: OPT.alpha },
  });
  worker.on('message', (m) => {
    if (m.error) { if (m.error !== sendError) log(m.error); sendError = m.error; return refreshTray(); }
    if (m.ok) { if (sendError) log('NDI source is up'); sendError = null; return refreshTray(); }
    status = m; refreshTray();
  });
  worker.on('error', (e) => { log('send thread failed:', e && e.stack || e); });
  worker.on('exit', () => {   // restart unless we're quitting
    worker = null;
    if (!quitting) { log('send thread stopped; restarting'); setTimeout(startWorker, 1000); }
  });
}

/* ---------------------------------------------------------------- menu bar / tray */

// macOS shows the state as text next to an empty menu-bar icon ("NDI ● 1"). Windows and Linux
// trays can only show an icon, so the state is a small dot drawn here (no image files needed):
// grey ring = no receivers, green = receiving, orange = error.
const TRAY_COLORS = { idle: [0x9a, 0xa0, 0xa6], live: [0x2e, 0xcc, 0x71], error: [0xf3, 0x9c, 0x12] };
const trayIcons = {};
function trayIcon(state) {
  if (IS_MAC) return nativeImage.createEmpty();
  if (trayIcons[state]) return trayIcons[state];
  const img = nativeImage.createEmpty();
  for (const [size, scaleFactor] of [[16, 1], [24, 1.5], [32, 2]]) {
    const buf = Buffer.alloc(size * size * 4);            // BGRA, premultiplied
    const [r, g, b] = TRAY_COLORS[state];
    const c = (size - 1) / 2, outer = size * 0.44, ring = size * 0.14;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      let a = Math.max(0, Math.min(1, outer - d + 0.5));  // anti-aliased disc
      if (state === 'idle') a *= Math.max(0, Math.min(1, d - (outer - ring) + 0.5));  // ring only
      const i = (y * size + x) * 4;
      buf[i] = Math.round(b * a); buf[i + 1] = Math.round(g * a); buf[i + 2] = Math.round(r * a); buf[i + 3] = Math.round(255 * a);
    }
    img.addRepresentation({ scaleFactor, width: size, height: size, buffer: buf });
  }
  return (trayIcons[state] = img);
}

let lastPaintCount = Date.now();
function refreshTray() {
  const now = Date.now();
  const paintFps = Math.round(paints / ((now - lastPaintCount) / 1000));
  const copyMs = paints ? (paintMs / paints).toFixed(1) : '0';
  paints = 0; paintMs = 0; lastPaintCount = now;
  const { sendFps, late, torn, receivers } = status;
  if (OPT.verbose || late) log(`sending ${sendFps} fps, page drew ${paintFps} fps (${copyMs} ms per frame copy), ${receivers} receiver(s)` + (late ? `, ${late} late` : '') + (torn ? `, ${torn} retried` : ''));
  if (!tray) return;
  if (IS_MAC) tray.setTitle(sendError ? 'NDI ⚠' : receivers ? `NDI ● ${receivers}` : 'NDI ○');
  else tray.setImage(trayIcon(sendError ? 'error' : receivers ? 'live' : 'idle'));
  tray.setToolTip(`Worship Lyrics: NDI "${OPT.name}", ` + (sendError ? 'name in use, waiting' : `${receivers} receiver(s)`));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `NDI source: ${OPT.name}`, enabled: false },
    ...(sendError ? [{ label: `⚠ "${OPT.name}" is in use by another app (OBS?). Waiting for it to stop…`, enabled: false }] : []),
    { label: `${OPT.width}×${OPT.height} at ${OPT.fps} fps`, enabled: false },
    { label: `Receivers: ${receivers}   Sending: ${sendFps} fps`, enabled: false },
    { label: `Page: ${pageUrl.href}`, enabled: false },
    { type: 'separator' },
    { label: 'Open Settings Page', click: () => shell.openExternal(pageUrl.origin + '/settings.html') },
    { label: 'Reload Lyrics Page', click: () => win && win.webContents.reloadIgnoringCache() },
    { label: 'Open Log', click: () => shell.openPath(LOG_FILE) },
    ...(IS_WIN ? [{
      label: 'Start with Windows', type: 'checkbox', checked: app.getLoginItemSettings({ args: loginArgs() }).openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: loginArgs() }),
    }] : []),
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
    { type: 'separator' },
    { label: 'NDI® is a registered trademark of Vizrt NDI AB', click: () => shell.openExternal('https://ndi.video/') },
  ]));
}

/* ---------------------------------------------------------------- start / stop */

app.whenReady().then(async () => {
  let ndi;
  try {
    ndi = require('./ndi');   // fails early, with a clear message, when the NDI runtime is missing
  } catch (e) {
    log(e.message);
    dialog.showErrorBox('Worship Lyrics NDI', String(e.message || e));
    return app.exit(1);
  }
  if (app.dock) app.dock.hide();
  // A menu-bar app with no visible window is a prime App Nap target: macOS would throttle its
  // timers and rendering to a crawl. A video source has to run at full speed.
  powerSaveBlocker.start('prevent-app-suspension');
  log(`${ndi.ndiVersion()} (${ndi.libPath})`);
  // Two sources with one name on one Mac clash (typically OBS still sending "Lyrics").
  const clash = ndi.listSources(1500).find((n) => n.endsWith(`(${OPT.name})`) && n.split(' (')[0].toLowerCase() === os.hostname().split('.')[0].toLowerCase());
  if (clash) log(`warning: "${clash}" is already on the network (OBS still sending it?). This feed starts as soon as that one stops, or pass --name to use another name.`);
  await ensureServer();
  startWorker();
  log(`sending "${OPT.name}" at ${OPT.width}x${OPT.height}, ${OPT.fps} fps, ${OPT.capture} capture, ${OPT.alpha} alpha, from ${pageUrl.href}`);
  createWindow();
  tray = new Tray(trayIcon('idle'));
  if (!IS_MAC) tray.on('click', () => tray.popUpContextMenu());   // left click opens the menu too
  refreshTray();
});

app.on('window-all-closed', (e) => e.preventDefault());   // a menu-bar app: keep running

// Let the send thread finish its frame and close the NDI source before exiting.
let quitting = false;
app.on('before-quit', (e) => {
  if (quitting) return;
  quitting = true;
  e.preventDefault();
  if (server) server.kill();
  if (!worker) return app.exit(0);
  Atomics.store(ctrl, STOP, 1);
  Atomics.notify(ctrl, COUNT);
  const done = () => app.exit(0);
  worker.once('exit', done);
  setTimeout(done, 1000);
});
// Never stop on a modal error box: an unattended video source should log and keep sending.
process.on('uncaughtException', (e) => log('error:', e && e.stack || e));
process.on('SIGTERM', () => app.quit());
process.on('SIGINT', () => app.quit());
