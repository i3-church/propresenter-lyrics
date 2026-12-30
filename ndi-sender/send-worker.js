// The NDI send loop, on its own thread so nothing on the main thread (Chromium handing over
// frames, the menu bar) can delay a frame.
//
// Pacing follows Chromium's own frame clock: each new page frame is sent the moment it's ready.
// (Sending on a second, independent 60 Hz clock makes the two clocks beat against each other:
// whenever they drift into phase, frames double up and skip.) While the page is still, the last
// frame is sent again at the frame rate so receivers keep a steady feed.
//
// The main thread writes each new page frame into one of two shared slots (the one this thread
// isn't reading), publishes it and wakes this thread. This thread copies the published slot,
// checks its sequence didn't move meanwhile (that would take two page frames inside one copy),
// converts the alpha, and sends.

const { workerData, parentPort } = require('node:worker_threads');
const { NdiSender, unpremultiply } = require('./ndi');

const { name, fps, width, height, slots, ctrlBuf, alpha } = workerData;
const convertAlpha = alpha !== 'premultiplied';   // 'premultiplied': send Chromium's pixels as they are
const PUB = 0, STOP = 1, SEQ0 = 2, COUNT = 4;
const ctrl = new Int32Array(ctrlBuf);
const slotBufs = slots.map((b) => Buffer.from(b));   // written by the main thread
const bytes = width * height * 4;

let staging = Buffer.alloc(bytes);
let sending = Buffer.alloc(bytes);            // starts fully transparent
let lastCount = 0;

// NDI won't create a second source with a name already in use on this Mac (typically OBS still
// sending "Lyrics"). Keep trying, so the feed takes over as soon as the other one stops.
let sender = null;
while (!sender && Atomics.load(ctrl, STOP) === 0) {
  try {
    sender = new NdiSender({ name, fps, clockVideo: false });
    parentPort.postMessage({ ok: true });
  } catch (e) {
    parentPort.postMessage({ error: `can't create NDI source "${name}" (name already in use?); retrying` });
    Atomics.wait(ctrl, STOP, 0, 2000);
  }
}
if (!sender) process.exit(0);
const frameMs = 1000 / fps;
// While the page is still, the last frame is repeated at the full frame rate. The first repeat
// comes 1.5 frames after a real one, so repeats sit half a frame off the page's own rhythm and
// never land right on top of the next real frame.
const firstRepeatMs = frameMs * 1.5;
let lastWasRepeat = false;
let sent = 0, late = 0, torn = 0, lastReport = performance.now(), prev = performance.now();

let lastSend = performance.now();
while (Atomics.load(ctrl, STOP) === 0) {
  // Sleep until the page publishes a frame, or until it's time to repeat the last one.
  const repeatMs = lastWasRepeat ? frameMs : firstRepeatMs;
  const wait = Math.max(0, repeatMs - (performance.now() - lastSend));
  if (Atomics.load(ctrl, COUNT) === lastCount && wait > 0) Atomics.wait(ctrl, COUNT, lastCount, wait);
  if (Atomics.load(ctrl, STOP) !== 0) break;
  const count = Atomics.load(ctrl, COUNT);
  if (count === lastCount && performance.now() - lastSend < repeatMs) continue;   // woken early, nothing new
  lastWasRepeat = count === lastCount;
  if (count !== lastCount) {
    const slot = Atomics.load(ctrl, PUB);
    const s1 = Atomics.load(ctrl, SEQ0 + slot);
    slotBufs[slot].copy(staging, 0, 0, bytes);
    if ((s1 & 1) === 0 && Atomics.load(ctrl, SEQ0 + slot) === s1) {
      if (convertAlpha) unpremultiply(staging, width, height);
      [staging, sending] = [sending, staging];
      lastCount = count;
    } else torn++;
  }
  sender.sendVideo(sending, width, height);
  sent++;
  const now = performance.now();
  // Repeats keep to a fixed grid (no drift from wake-up delays); real frames restart it.
  lastSend = lastWasRepeat ? Math.max(lastSend + frameMs, now - frameMs) : now;
  if (now - prev > frameMs * 1.75) late++;
  prev = now;
  if (now - lastReport >= 2000) {
    parentPort.postMessage({ sendFps: Math.round(sent / ((now - lastReport) / 1000)), late, torn, receivers: sender.connections() });
    sent = late = torn = 0; lastReport = now;
  }
}
sender.destroy();
