// Downloads the pdfium shared library (used for PDF text extraction) into vendor/pdfium/bin.
// Binaries come from https://github.com/bblanchon/pdfium-binaries.
//
//   node scripts/fetch-pdfium.mjs          download if missing, fail loudly on error
//   node scripts/fetch-pdfium.mjs --soft   same, but only warn on error (used by postinstall)
//   node scripts/fetch-pdfium.mjs --force  re-download even if present
//
// Env overrides:
//   PDFIUM_VERSION  release tag, e.g. chromium/8193 (default below)
//   PDFIUM_URL      full URL of a .tgz (e.g. a mirror); takes precedence over the version
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = process.env.PDFIUM_VERSION || 'chromium/8193';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'vendor', 'pdfium', 'bin');
const soft = process.argv.includes('--soft');
const force = process.argv.includes('--force');

const PLATFORMS = { win32: 'win', darwin: 'mac', linux: 'linux' };
const ARCHES = { x64: 'x64', arm64: 'arm64' };
const LIBS = { win32: 'pdfium.dll', darwin: 'libpdfium.dylib', linux: 'libpdfium.so' };

// Set exitCode instead of calling process.exit(): exiting while the fetch connection is still closing
// trips a libuv assertion on Windows.
function fail(msg) {
  console.error(`[pdfium] ${msg}`);
  console.error(`[pdfium] Manual fallback: download pdfium-<os>-<arch>.tgz from https://github.com/bblanchon/pdfium-binaries/releases,`);
  console.error(`[pdfium] then copy the library from the archive into ${outDir} (or set PDFIUM_LIB_PATH).`);
  process.exitCode = soft ? 0 : 1;
}

async function main() {
  const os = PLATFORMS[process.platform];
  const arch = ARCHES[process.arch];
  if (!os || !arch) return fail(`Unsupported platform ${process.platform}/${process.arch}.`);

  const libName = LIBS[process.platform];
  const target = join(outDir, libName);
  if (!force && existsSync(target) && statSync(target).size > 0) {
    console.log(`[pdfium] ${libName} already present, skipping.`);
    return;
  }

  const url = process.env.PDFIUM_URL || `https://github.com/bblanchon/pdfium-binaries/releases/download/${VERSION}/pdfium-${os}-${arch}.tgz`;
  const tmp = mkdtempSync(join(tmpdir(), 'pdfium-'));
  try {
    console.log(`[pdfium] Downloading ${url}`);
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(180_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    const archive = join(tmp, 'pdfium.tgz');
    writeFileSync(archive, Buffer.from(await res.arrayBuffer()));

    // bsdtar ships with Windows 10+, macOS and most Linux distributions.
    execFileSync('tar', ['-xzf', archive, '-C', tmp], { stdio: 'inherit' });

    const found = findFile(tmp, libName);
    if (!found) throw new Error(`${libName} not found in the archive`);
    mkdirSync(outDir, { recursive: true });
    copyFileSync(found, target);
    console.log(`[pdfium] Installed ${target}`);
  } catch (e) {
    fail(`Download failed: ${e instanceof Error ? e.message : e}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

await main();

function findFile(dir, name) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFile(p, name);
      if (hit) return hit;
    } else if (entry.name === name) {
      return p;
    }
  }
  return null;
}
