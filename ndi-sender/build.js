// Builds the app, self-contained, into ndi-sender/dist/, plus a zip to copy to another computer.
// It builds for the system it runs on: "Worship Lyrics.app" on a Mac, a "Worship Lyrics" folder
// with "Worship Lyrics.exe" on Windows.
//
//   npm run build              -> for this computer's processor
//   npm run build -- x64       -> macOS: for Intel Macs
//   npm run build -- universal -> macOS: for both (twice the size)
//
// Inside the app:
//   site/      the lyrics page and serve.mjs, copied from the repo
//   site/settings.seed.json   the look saved on this computer, used on one that has none yet
//   vendor/    the NDI runtime (libndi.dylib / Processing.NDI.Lib.x64.dll) and its license file

const { packager } = require('@electron/packager');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const SITE_FILES = ['index.html', 'settings.html', 'config.js', 'mock-data.js', 'serve.mjs'];
const platform = process.platform;
const arch = process.argv[2] || process.arch;
if (!['darwin', 'win32'].includes(platform)) { console.error(`building on ${platform} is not supported (macOS or Windows only)`); process.exit(1); }

// The NDI runtime to bundle. On Windows the NDI runtime installer (part of NDI Tools) sets
// NDI_RUNTIME_DIR_V6 to its folder.
function findNdiLib() {
  if (process.env.NDI_LIB) return process.env.NDI_LIB;
  if (platform === 'darwin') return '/usr/local/lib/libndi.dylib';
  const dll = 'Processing.NDI.Lib.x64.dll';
  const dirs = [process.env.NDI_RUNTIME_DIR_V6, process.env.NDI_RUNTIME_DIR_V5,
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'NDI', 'NDI 6 Tools', 'Runtime'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'NDI', 'NDI 6 Runtime', 'v6')].filter(Boolean);
  for (const d of dirs) if (fs.existsSync(path.join(d, dll))) return path.join(d, dll);
  return path.join(dirs[0] || '.', dll);
}
const NDI_LIB = findNdiLib();

const site = path.join(__dirname, 'site');
const vendor = path.join(__dirname, 'vendor');

function stage() {
  for (const d of [site, vendor]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d); }
  for (const f of SITE_FILES) fs.copyFileSync(path.join(repo, f), path.join(site, f));
  if (fs.existsSync(path.join(repo, 'settings.json'))) fs.copyFileSync(path.join(repo, 'settings.json'), path.join(site, 'settings.seed.json'));
  if (!fs.existsSync(NDI_LIB)) throw new Error(`NDI runtime not found at ${NDI_LIB}. Install NDI Tools, or set NDI_LIB.`);
  fs.copyFileSync(fs.realpathSync(NDI_LIB), path.join(vendor, path.basename(NDI_LIB)));
  // The runtime's license file sits next to it (its name differs between NDI versions).
  for (const f of fs.readdirSync(path.dirname(NDI_LIB))) {
    if (/licen[cs]e/i.test(f) && /\.(txt|rtf|pdf)$/i.test(f)) fs.copyFileSync(path.join(path.dirname(NDI_LIB), f), path.join(vendor, f));
  }
}

(async () => {
  stage();
  try {
    const [out] = await packager({
      dir: __dirname,
      name: 'Worship Lyrics',
      executableName: 'Worship Lyrics',
      appBundleId: 'local.worship-lyrics.ndi',
      platform,
      arch,
      out: path.join(__dirname, 'dist'),
      overwrite: true,
      asar: false,                                   // koffi and libndi load from real files
      ignore: [/^\/dist($|\/)/, /^\/tools($|\/)/, /^\/build\.js$/],
      extendInfo: {
        LSUIElement: true,                           // menu-bar app: no Dock icon
        NSAppSleepDisabled: true,                    // never App Nap: it's a live video source
      },
    });
    if (platform === 'win32') {
      console.log(`built ${path.join(out, 'Worship Lyrics.exe')}`);
      // Windows 10 and newer ship bsdtar, which writes zips (-a picks the format from the name).
      const zip = path.join(__dirname, 'dist', `Worship-Lyrics-win32-${arch}.zip`);
      fs.rmSync(zip, { force: true });
      execFileSync('tar', ['-a', '-c', '-f', zip, '-C', path.dirname(out), path.basename(out)]);
      console.log(`zipped ${zip} (${Math.round(fs.statSync(zip).size / 1e6)} MB)`);
      return;
    }
    const app = path.join(out, 'Worship Lyrics.app');
    // Renaming the app and adding files breaks Electron's own signature, and macOS calls a copied
    // app with a broken signature "damaged". Sign the finished app again (ad hoc: no Apple ID).
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', app]);
    execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
    console.log(`built ${app}`);
    // ditto keeps the app's symlinks and signatures intact (a Finder-style zip of an app).
    const zip = path.join(__dirname, 'dist', `Worship Lyrics-${arch}.zip`);
    fs.rmSync(zip, { force: true });
    execFileSync('ditto', ['-c', '-k', '--keepParent', app, zip]);
    console.log(`zipped ${zip} (${Math.round(fs.statSync(zip).size / 1e6)} MB)`);
  } finally {
    fs.rmSync(site, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
