// NDI test receiver: finds a source, receives frames for a while, and reports frame pacing.
// Optionally saves one frame as a .tga (open it in Preview, or `sips -s format png`).
//
//   node tools/ndi-probe.js "Worship Lyrics" --seconds 10 --save /tmp/frame.tga

const koffi = require('koffi');
const fs = require('node:fs');

const want = process.argv[2] || 'Worship Lyrics';
const argv = (n, d) => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : d; };
const seconds = Number(argv('seconds', 10));
const savePath = argv('save', null);

const lib = koffi.load(require('../ndi-lib-path').findNdiLib());   // same runtime search as the sender (macOS and Windows)
const Source = koffi.struct('NDIlib_source_t', { p_ndi_name: 'const char *', p_url_address: 'const char *' });
const FindCreate = koffi.struct('NDIlib_find_create_t', { show_local_sources: 'bool', p_groups: 'const char *', p_extra_ips: 'const char *' });
const RecvCreate = koffi.struct('NDIlib_recv_create_v3_t', {
  source_to_connect_to: 'NDIlib_source_t', color_format: 'int', bandwidth: 'int', allow_video_fields: 'bool', p_ndi_recv_name: 'const char *',
});
const VideoFrame = koffi.struct('NDIlib_video_frame_v2_t', {
  xres: 'int', yres: 'int', FourCC: 'uint32_t', frame_rate_N: 'int', frame_rate_D: 'int', picture_aspect_ratio: 'float',
  frame_format_type: 'int', timecode: 'int64_t', p_data: 'void *', line_stride_in_bytes: 'int', p_metadata: 'const char *', timestamp: 'int64_t',
});

const initialize = lib.func('bool NDIlib_initialize()');
const findCreate = lib.func('void *NDIlib_find_create_v2(const NDIlib_find_create_t *)');
const findWait = lib.func('bool NDIlib_find_wait_for_sources(void *, uint32_t)');
const findSources = lib.func('const NDIlib_source_t *NDIlib_find_get_current_sources(void *, _Out_ uint32_t *)');
const recvCreate = lib.func('void *NDIlib_recv_create_v3(const NDIlib_recv_create_v3_t *)');
const recvCapture = lib.func('int NDIlib_recv_capture_v2(void *, _Out_ NDIlib_video_frame_v2_t *, void *, void *, uint32_t)');
const recvFree = lib.func('void NDIlib_recv_free_video_v2(void *, NDIlib_video_frame_v2_t *)');
const recvDestroy = lib.func('void NDIlib_recv_destroy(void *)');

initialize();
const finder = findCreate({ show_local_sources: true, p_groups: null, p_extra_ips: null });
let source = null;
for (let i = 0; i < 20 && !source; i++) {
  findWait(finder, 500);
  const n = [0];
  const ptr = findSources(finder, n);
  const list = n[0] ? koffi.decode(ptr, koffi.array('NDIlib_source_t', n[0])) : [];
  if (i === 0 || list.length) console.log('sources:', list.map((s) => s.p_ndi_name));
  source = list.find((s) => s.p_ndi_name.includes(`(${want})`));
}
if (!source) { console.error('source not found:', want); process.exit(1); }
console.log('connecting to', source.p_ndi_name);

const recv = recvCreate({ source_to_connect_to: source, color_format: 0 /* BGRX_BGRA */, bandwidth: 100, allow_video_fields: false, p_ndi_recv_name: 'ndi-probe' });
const arrivals = [], stamps = [];
let prevHash = null;
const moved = [];   // per received frame: did the picture change since the previous one?
let first = null, saved = false, alphaInfo = null;
const end = Date.now() + seconds * 1000;
while (Date.now() < end) {
  const f = {};
  const type = recvCapture(recv, f, null, null, 1000);
  if (type !== 1) continue;
  const now = performance.now();
  arrivals.push(now); stamps.push(Number(f.timestamp) / 1e4);   // 100 ns units -> ms
  {
    const px = koffi.view(f.p_data, f.line_stride_in_bytes * f.yres);
    const u = new Uint32Array(px); let h = 0;
    for (let i = 0; i < u.length; i += 523) h = (Math.imul(h, 31) + u[i]) | 0;
    if (prevHash !== null) moved.push(h !== prevHash);
    prevHash = h;
  }
  if (!first) first = { xres: f.xres, yres: f.yres, fourcc: Buffer.from(Uint32Array.of(f.FourCC).buffer).toString(), fps: f.frame_rate_N / f.frame_rate_D };
  if (arrivals.length === Math.round(seconds * 30)) {   // look at a frame from the middle of the run
    const size = f.line_stride_in_bytes * f.yres;
    const px = Buffer.from(koffi.decode(f.p_data, koffi.array('uint8_t', size)));
    let opaque = 0, clear = 0, partial = 0;
    for (let i = 3; i < px.length; i += 4) px[i] === 255 ? opaque++ : px[i] === 0 ? clear++ : partial++;
    alphaInfo = { opaque, clear, partial };
    if (savePath && !saved) {
      const h = Buffer.alloc(18); h[2] = 2; h.writeUInt16LE(f.xres, 12); h.writeUInt16LE(f.yres, 14); h[16] = 32; h[17] = 0x28; // top-left origin, 8 alpha bits
      fs.writeFileSync(savePath, Buffer.concat([h, px])); saved = true;
    }
  }
  recvFree(recv, f);
}
recvDestroy(recv);

function describe(times) {
  const d = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
  const pct = (p) => d[Math.min(d.length - 1, Math.floor(d.length * p))].toFixed(2);
  return `median ${pct(0.5)} ms, p1 ${pct(0.01)}, p99 ${pct(0.99)}, max ${d[d.length - 1].toFixed(2)}`;
}
console.log('format:', first);
console.log(`frames: ${arrivals.length} in ${seconds}s = ${(arrivals.length / seconds).toFixed(1)} fps`);
console.log('arrival interval:', describe(arrivals));
console.log('sender timestamp interval:', describe(stamps));
// A stutter: the picture stood still for one frame in the middle of motion.
let stutters = 0;
for (let i = 1; i < moved.length - 1; i++) if (!moved[i] && moved[i - 1] && moved[i + 1]) stutters++;
console.log(`content: ${moved.filter(Boolean).length} new frames, ${moved.filter((m) => !m).length} unchanged, ${stutters} stutters (one still frame mid-motion)`);
console.log('alpha in sampled frame:', alphaInfo, savePath && saved ? `saved ${savePath}` : '');
process.exit(0);
