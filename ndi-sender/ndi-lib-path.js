// Where the NDI runtime is on this computer. Shared by ndi.js and tools/ndi-probe.js.

const fs = require('node:fs');
const path = require('node:path');

const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';

// The NDI runtime's file name for this platform.
const LIB_NAME = IS_MAC ? 'libndi.dylib' : IS_WIN ? 'Processing.NDI.Lib.x64.dll' : 'libndi.so.6';

const LIB_PATHS = [
  process.env.NDI_LIB,
  path.join(__dirname, 'vendor', LIB_NAME),                        // bundled into the built app
  ...(IS_MAC ? [
    '/usr/local/lib/libndi.dylib',                                 // NDI Tools / NDI runtime
    '/Library/NDI SDK for Apple/lib/macOS/libndi.dylib',            // NDI SDK
    '/Applications/NDI Video Monitor.app/Contents/Frameworks/libndi.dylib',
  ] : IS_WIN ? [
    // The NDI runtime installer (also part of NDI Tools) sets these variables to its folder.
    ...['NDI_RUNTIME_DIR_V6', 'NDI_RUNTIME_DIR_V5'].map((v) => process.env[v] && path.join(process.env[v], LIB_NAME)),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'NDI', 'NDI 6 Tools', 'Runtime', LIB_NAME),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'NDI', 'NDI 6 Runtime', 'v6', LIB_NAME),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'NDI', 'NDI 6 SDK', 'Bin', 'x64', LIB_NAME),
  ] : [
    '/usr/lib/libndi.so.6', '/usr/local/lib/libndi.so.6', '/usr/lib/x86_64-linux-gnu/libndi.so.6',
  ]),
].filter(Boolean);

function findNdiLib() {
  for (const p of LIB_PATHS) if (fs.existsSync(p)) return p;
  throw new Error(`NDI runtime not found. Install NDI Tools (ndi.video/tools) or set NDI_LIB to ${LIB_NAME}.\nLooked in:\n  ` + LIB_PATHS.join('\n  '));
}

module.exports = { findNdiLib, LIB_NAME, LIB_PATHS };
