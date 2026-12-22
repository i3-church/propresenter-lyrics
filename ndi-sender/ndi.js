// Minimal NDI sender, calling the NDI runtime (libndi.dylib on macOS, Processing.NDI.Lib.x64.dll on
// Windows) directly through koffi. No native module to compile, so it keeps working across
// Electron upgrades.
//
// Only the handful of NDI calls we need: create a sender, send BGRA video frames, count receivers.

const koffi = require('koffi');
const IS_MAC = process.platform === 'darwin';
const { findNdiLib } = require('./ndi-lib-path');

function loadNdi() {
  const p = findNdiLib();
  return { lib: koffi.load(p), path: p };
}

const { lib, path: libPath } = loadNdi();

const SendCreate = koffi.struct('NDIlib_send_create_t', {
  p_ndi_name: 'const char *',
  p_groups: 'const char *',
  clock_video: 'bool',
  clock_audio: 'bool',
});

const VideoFrame = koffi.struct('NDIlib_video_frame_v2_t', {
  xres: 'int',
  yres: 'int',
  FourCC: 'uint32_t',
  frame_rate_N: 'int',
  frame_rate_D: 'int',
  picture_aspect_ratio: 'float',
  frame_format_type: 'int',
  timecode: 'int64_t',
  p_data: 'uint8_t *',
  line_stride_in_bytes: 'int',
  p_metadata: 'const char *',
  timestamp: 'int64_t',
});

const NDIlib_initialize = lib.func('bool NDIlib_initialize()');
const NDIlib_version = lib.func('const char *NDIlib_version()');
const NDIlib_send_create = lib.func('void *NDIlib_send_create(const NDIlib_send_create_t *p_create_settings)');
const NDIlib_send_destroy = lib.func('void NDIlib_send_destroy(void *p_instance)');
const NDIlib_send_send_video_v2 = lib.func('void NDIlib_send_send_video_v2(void *p_instance, const NDIlib_video_frame_v2_t *p_video_data)');
const NDIlib_send_get_no_connections = lib.func('int NDIlib_send_get_no_connections(void *p_instance, uint32_t timeout_in_ms)');

const Source = koffi.struct('NDIlib_source_t', { p_ndi_name: 'const char *', p_url_address: 'const char *' });
const FindCreate = koffi.struct('NDIlib_find_create_t', { show_local_sources: 'bool', p_groups: 'const char *', p_extra_ips: 'const char *' });
const NDIlib_find_create_v2 = lib.func('void *NDIlib_find_create_v2(const NDIlib_find_create_t *p_create_settings)');
const NDIlib_find_wait_for_sources = lib.func('bool NDIlib_find_wait_for_sources(void *p_instance, uint32_t timeout_in_ms)');
const NDIlib_find_get_current_sources = lib.func('const NDIlib_source_t *NDIlib_find_get_current_sources(void *p_instance, _Out_ uint32_t *p_no_sources)');
const NDIlib_find_destroy = lib.func('void NDIlib_find_destroy(void *p_instance)');

// Names of the NDI sources visible on the network, e.g. "MACHINE (Lyrics)". Blocks up to waitMs.
function listSources(waitMs = 1500) {
  NDIlib_initialize();
  const finder = NDIlib_find_create_v2({ show_local_sources: true, p_groups: null, p_extra_ips: null });
  try {
    const end = Date.now() + waitMs;
    while (Date.now() < end && NDIlib_find_wait_for_sources(finder, Math.max(1, end - Date.now())));
    const n = [0];
    const ptr = NDIlib_find_get_current_sources(finder, n);
    return n[0] ? koffi.decode(ptr, koffi.array('NDIlib_source_t', n[0])).map((s) => s.p_ndi_name) : [];
  } finally {
    NDIlib_find_destroy(finder);
  }
}

const fourcc = (s) => s.charCodeAt(0) | (s.charCodeAt(1) << 8) | (s.charCodeAt(2) << 16) | (s.charCodeAt(3) << 24);
const FOURCC_BGRA = fourcc('BGRA') >>> 0;
const FRAME_FORMAT_PROGRESSIVE = 1;
const TIMECODE_SYNTHESIZE = 9223372036854775807n; // INT64_MAX: let NDI fill in the timecode

// Chromium hands us premultiplied alpha; NDI wants straight alpha.
// macOS: Accelerate's vImage converts a 1080p frame in well under a millisecond.
// Elsewhere: plain JS (unpremultiplyJs below), fast because most of a lyrics frame is either
// fully transparent or fully opaque, and those pixels need no work.
let unpremultiply;
if (IS_MAC) {
  const accel = koffi.load('/System/Library/Frameworks/Accelerate.framework/Frameworks/vImage.framework/vImage');
  koffi.struct('vImage_Buffer', { data: 'uint8_t *', height: 'size_t', width: 'size_t', rowBytes: 'size_t' });
  const vImageUnpremultiply = accel.func('long vImageUnpremultiplyData_RGBA8888(const vImage_Buffer *src, const vImage_Buffer *dest, uint32_t flags)');
  unpremultiply = (buf, width, height) => {
    const b = { data: buf, height, width, rowBytes: width * 4 };
    const err = vImageUnpremultiply(b, b, 0);
    if (err) throw new Error('vImageUnpremultiplyData_RGBA8888 failed: ' + err);
  };
} else {
  unpremultiply = unpremultiplyJs;
}

// 255 / alpha, scaled by 2^16 so the per-channel math stays in integers.
const RECIP = new Int32Array(256);
for (let a = 1; a < 256; a++) RECIP[a] = Math.round((255 * 65536) / a);

// In-place premultiplied -> straight alpha for tightly packed BGRA (or RGBA: alpha is byte 3).
// Int32 (not Uint32) keeps every value a small integer for V8, which is several times faster.
// About 10 ms for a 1080p frame with 10% semi-transparent pixels on a laptop CPU, on the send
// thread; pass --alpha premultiplied to skip it when the receiver takes premultiplied alpha.
function unpremultiplyJs(buf, width, height) {
  const n = width * height;
  const px = new Int32Array(buf.buffer, buf.byteOffset, n);   // little-endian: alpha is the top byte
  for (let i = 0; i < n; i++) {
    const v = px[i];
    if (v === 0) continue;                                     // fully transparent
    const a = v >>> 24;
    if (a === 255) continue;                                   // opaque: unchanged
    const r = RECIP[a];
    let c0 = ((v & 0xff) * r + 32768) >> 16; if (c0 > 255) c0 = 255;
    let c1 = (((v >> 8) & 0xff) * r + 32768) >> 16; if (c1 > 255) c1 = 255;
    let c2 = (((v >> 16) & 0xff) * r + 32768) >> 16; if (c2 > 255) c2 = 255;
    px[i] = (a << 24) | (c2 << 16) | (c1 << 8) | c0;
  }
}

class NdiSender {
  // clockVideo: NDI paces the sends to the frame rate (each send blocks until the frame's slot).
  // Leave it off when the caller already sends on a steady clock of its own.
  constructor({ name, fps = 60, clockVideo = false }) {
    if (!NDIlib_initialize()) throw new Error('NDIlib_initialize failed (CPU not supported?)');
    this.fps = fps;
    this.instance = NDIlib_send_create({ p_ndi_name: name, p_groups: null, clock_video: clockVideo, clock_audio: false });
    if (!this.instance) throw new Error('NDIlib_send_create failed');
  }

  // Sends one BGRA (straight alpha) frame. Returns once NDI has taken the frame (and, with
  // clockVideo, once the next one is due), so the buffer can be reused straight away.
  sendVideo(buf, width, height) {
    NDIlib_send_send_video_v2(this.instance, {
      xres: width, yres: height, FourCC: FOURCC_BGRA,
      frame_rate_N: this.fps * 1000, frame_rate_D: 1000,
      picture_aspect_ratio: width / height, frame_format_type: FRAME_FORMAT_PROGRESSIVE,
      timecode: TIMECODE_SYNTHESIZE, p_data: buf, line_stride_in_bytes: width * 4,
      p_metadata: null, timestamp: 0n,
    });
  }

  connections() { return this.instance ? NDIlib_send_get_no_connections(this.instance, 0) : 0; }

  destroy() {
    if (this.instance) NDIlib_send_destroy(this.instance);
    this.instance = null;
  }
}

module.exports = { NdiSender, unpremultiply, unpremultiplyJs, listSources, ndiVersion: () => NDIlib_version(), libPath };
