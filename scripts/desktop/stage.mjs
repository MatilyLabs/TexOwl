#!/usr/bin/env node
/**
 * Stage everything the desktop app ships besides the Tauri shell:
 *
 *   build/desktop/app/                 -> bundled as the app's "app" resource
 *     backend/   (sources, templates, production node_modules)
 *     frontend/dist/
 *     shared/
 *     git/       (Windows only: portable Git for history and GitHub import)
 *     third-party/ (licences of bundled programs)
 *   build/desktop/installer-terms.txt  -> terms shown by the Windows installer
 *   src-tauri/binaries/texowl-node-<target-triple>[.exe]   (Node runtime)
 *
 * Usage: node scripts/desktop/stage.mjs [--target <rust-target-triple>]
 * Without --target the triple comes from TAURI_ENV_TARGET_TRIPLE or the host.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Node runtime shipped inside the app. Node 22 LTS still runs on macOS 11+.
// better-sqlite3's native module is fetched for this exact version.
const NODE_VERSION = 'v22.23.5';

// Windows only: portable Git (MinGit) for project history and GitHub import
// on computers without Git. From git-for-windows' GitHub release; the
// checksum is the one GitHub lists for the release asset.
const MINGIT = {
  version: '2.56.1.2',
  url: 'https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/MinGit-2.56.1.2-64-bit.zip',
  sha256: 'e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28',
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const STAGE = path.join(ROOT, 'build', 'desktop');
const APP = path.join(STAGE, 'app');
const CACHE = path.join(STAGE, 'cache');
const BINARIES = path.join(ROOT, 'src-tauri', 'binaries');
const isWindowsHost = process.platform === 'win32';
const npm = isWindowsHost ? 'npm.cmd' : 'npm';
// Windows: the system bsdtar; Git for Windows' GNU tar cannot read zip.
const tar = isWindowsHost ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

function log(message) {
  console.log(`[stage] ${message}`);
}

function run(command, args, options = {}) {
  execFileSync(command, args, { stdio: 'inherit', shell: isWindowsHost && command.endsWith('.cmd'), ...options });
}

const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function hostTriple() {
  const out = execFileSync('rustc', ['-vV'], { encoding: 'utf8' });
  const line = out.split(/\r?\n/).find((l) => l.startsWith('host:'));
  if (!line) throw new Error('Could not read the host target from `rustc -vV`.');
  return line.slice(5).trim();
}

function targetTriple() {
  const flag = process.argv.indexOf('--target');
  if (flag > 0 && process.argv[flag + 1]) return process.argv[flag + 1];
  return process.env.TAURI_ENV_TARGET_TRIPLE || hostTriple();
}

/** Rust target triple -> Node's platform/arch names and download file. */
function nodeTarget(triple) {
  const arch = triple.startsWith('aarch64') ? 'arm64' : triple.startsWith('x86_64') ? 'x64' : null;
  if (!arch) throw new Error(`Unsupported CPU in target ${triple}`);
  if (triple.includes('windows')) {
    const dir = `node-${NODE_VERSION}-win-${arch}`;
    return { platform: 'win32', arch, archive: `${dir}.zip`, dir, binary: `${dir}/node.exe`, exe: '.exe' };
  }
  if (triple.includes('apple-darwin')) {
    const dir = `node-${NODE_VERSION}-darwin-${arch}`;
    return { platform: 'darwin', arch, archive: `${dir}.tar.gz`, dir, binary: `${dir}/bin/node`, exe: '' };
  }
  if (triple.includes('linux')) {
    const dir = `node-${NODE_VERSION}-linux-${arch}`;
    return { platform: 'linux', arch, archive: `${dir}.tar.xz`, dir, binary: `${dir}/bin/node`, exe: '' };
  }
  throw new Error(`Unsupported target ${triple}`);
}

async function download(url, file) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
}

/** Download `url` into the cache unless a copy with the right checksum is there. */
async function cachedDownload(url, expected, label) {
  fs.mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, path.basename(new URL(url).pathname));
  if (!fs.existsSync(file) || sha256(file) !== expected) {
    log(`downloading ${label}`);
    await download(url, file);
    if (sha256(file) !== expected) {
      fs.rmSync(file, { force: true });
      throw new Error(`Checksum mismatch for ${label}`);
    }
  }
  return file;
}

/** Download the official Node build and check it against SHASUMS256.txt. */
async function stageNode(triple, target) {
  const base = `https://nodejs.org/dist/${NODE_VERSION}`;
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
  const expected = sums.split('\n').map((l) => l.trim().split(/\s+/)).find(([, name]) => name === target.archive)?.[0];
  if (!expected) throw new Error(`${target.archive} is not listed in Node's SHASUMS256.txt`);
  const archivePath = await cachedDownload(`${base}/${target.archive}`, expected, target.archive);

  const extractDir = path.join(CACHE, `extract-${target.platform}-${target.arch}`);
  fs.rmSync(extractDir, { recursive: true, force: true });
  fs.mkdirSync(extractDir, { recursive: true });
  const licence = `${target.dir}/LICENSE`;
  run(tar, ['-xf', archivePath, '-C', extractDir, target.binary, licence]);

  fs.mkdirSync(BINARIES, { recursive: true });
  const dest = path.join(BINARIES, `texowl-node-${triple}${target.exe}`);
  fs.copyFileSync(path.join(extractDir, target.binary), dest);
  fs.chmodSync(dest, 0o755);
  fs.mkdirSync(path.join(APP, 'third-party'), { recursive: true });
  fs.copyFileSync(path.join(extractDir, licence), path.join(APP, 'third-party', 'Node.js-LICENSE.txt'));
  fs.rmSync(extractDir, { recursive: true, force: true });
  log(`Node ${NODE_VERSION} -> ${path.relative(ROOT, dest)}`);
}

/** Windows: unpack MinGit into the app's resources (app/git). */
async function stageGit(target) {
  if (target.platform !== 'win32') return;
  if (target.arch !== 'x64') throw new Error('MinGit is only staged for x64 Windows.');
  const zip = await cachedDownload(MINGIT.url, MINGIT.sha256, `MinGit ${MINGIT.version}`);
  const dest = path.join(APP, 'git');
  fs.mkdirSync(dest, { recursive: true });
  run(tar, ['-xf', zip, '-C', dest]);
  const licence = ['LICENSE.txt', 'mingw64/share/doc/git-doc/LICENSE.txt']
    .map((p) => path.join(dest, p)).find((p) => fs.existsSync(p));
  if (licence) fs.copyFileSync(licence, path.join(APP, 'third-party', 'Git-for-Windows-LICENSE.txt'));

  // TexOwl only uses local history and token-based GitHub imports (which set
  // their own credential.helper), so Git Credential Manager and its UI
  // libraries (~52 MB) are not needed. Drop them and stop Git looking for it.
  const bin = path.join(dest, 'ucrt64', 'bin');
  for (const file of [
    'git-credential-manager.exe', 'git-credential-helper-selector.exe', 'libSkiaSharp.dll',
    'libHarfBuzzSharp.dll', 'av_libglesv2.dll', 'msalruntime.dll', 'scalar.exe',
  ]) fs.rmSync(path.join(bin, file), { force: true });
  const gitconfig = path.join(dest, 'etc', 'gitconfig');
  if (fs.existsSync(gitconfig)) {
    const text = fs.readFileSync(gitconfig, 'utf8').replace(/^(\s*)helper\s*=\s*manager\s*$/m, '$1helper =');
    fs.writeFileSync(gitconfig, text);
  }
  log(`MinGit ${MINGIT.version} -> build/desktop/app/git`);
}

function copy(from, to) {
  fs.cpSync(path.join(ROOT, from), path.join(APP, to), { recursive: true });
}

function stageBackend(target) {
  copy('backend/src', 'backend/src');
  copy('backend/templates', 'backend/templates');
  copy('backend/package-lock.json', 'backend/package-lock.json');
  copy('shared', 'shared');
  copy('LICENSE', 'LICENSE');
  copy('NOTICE', 'NOTICE');

  // Production dependencies only. The S3/R2 object store is a server-mode
  // option the desktop app never uses, so its large SDK is left out.
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'backend', 'package.json'), 'utf8'));
  delete pkg.devDependencies;
  delete pkg.scripts;
  delete pkg.dependencies['@aws-sdk/client-s3'];
  fs.writeFileSync(path.join(APP, 'backend', 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);

  const backend = path.join(APP, 'backend');
  log('installing backend production dependencies');
  run(npm, ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: backend });

  // Native SQLite module built for the bundled Node, not the Node running this script.
  const sqliteDir = path.join(backend, 'node_modules', 'better-sqlite3');
  log(`fetching better-sqlite3 for Node ${NODE_VERSION} ${target.platform}-${target.arch}`);
  run(process.execPath, [
    path.join(backend, 'node_modules', 'prebuild-install', 'bin.js'),
    '--runtime=node', `--target=${NODE_VERSION.slice(1)}`,
    `--platform=${target.platform}`, `--arch=${target.arch}`,
  ], { cwd: sqliteDir });
  const addon = path.join(sqliteDir, 'build', 'Release', 'better_sqlite3.node');
  if (!fs.existsSync(addon)) throw new Error('better-sqlite3 has no native module after prebuild-install.');

  // SQLite C sources and docs are only needed to compile from source.
  for (const dir of ['deps', 'src', 'docs']) fs.rmSync(path.join(sqliteDir, dir), { recursive: true, force: true });
  fs.rmSync(path.join(backend, 'package-lock.json'), { force: true });

  const pruned = pruneForeignPrebuilds(path.join(backend, 'node_modules'), target);
  if (pruned.length) log(`removed prebuilt binaries for other systems: ${pruned.length} folders`);
}

/**
 * Some packages ship native binaries for every system in prebuilds/<platform>-<arch>/
 * (Android, iOS, other CPUs). They are never loaded here, make the app bigger, and
 * Linux packaging (linuxdeploy) fails when it inspects binaries for another system.
 */
function pruneForeignPrebuilds(dir, target, removed = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.name !== 'prebuilds') {
      pruneForeignPrebuilds(full, target, removed);
      continue;
    }
    for (const sub of fs.readdirSync(full, { withFileTypes: true })) {
      if (!sub.isDirectory()) continue;
      const [platform, archs = ''] = sub.name.split('-');
      const keep = platform === target.platform && archs.split('+').includes(target.arch);
      if (!keep) {
        fs.rmSync(path.join(full, sub.name), { recursive: true, force: true });
        removed.push(path.relative(dir, path.join(full, sub.name)));
      }
    }
  }
  return removed;
}

function stageFrontend() {
  const frontend = path.join(ROOT, 'frontend');
  if (!fs.existsSync(path.join(frontend, 'node_modules'))) {
    log('installing frontend dependencies');
    run(npm, ['ci', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: frontend });
  }
  log('building the frontend');
  run(npm, ['run', 'build'], { cwd: frontend });
  copy('frontend/dist', 'frontend/dist');
}

/** Terms page of the Windows installer: TexOwl's terms, then the full AGPL. */
function stageInstallerTerms() {
  const terms = fs.readFileSync(path.join(ROOT, 'src-tauri', 'installer', 'TERMS.txt'), 'utf8');
  const licence = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
  const text = `${terms.trimEnd()}\n\n\n${'='.repeat(72)}\n\n${licence}`.replace(/\r?\n/g, '\r\n');
  // NSIS reads the licence page as plain ASCII text.
  if (/[^\x00-\x7f]/.test(text)) throw new Error('installer terms must be plain ASCII');
  fs.writeFileSync(path.join(STAGE, 'installer-terms.txt'), text);
}

function listNativeModules(dir, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listNativeModules(full, found);
    // .bare is the native-addon extension of bare-fs, bare-os and bare-url.
    else if (/\.(node|bare|dylib)$/.test(entry.name)) found.push(full);
  }
  return found;
}

const triple = targetTriple();
const target = nodeTarget(triple);
log(`target ${triple}`);

// Version shown in About (package.json) and the app's version must match.
const appVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const tauriVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8')).version;
if (appVersion !== tauriVersion) {
  throw new Error(`package.json (${appVersion}) and src-tauri/tauri.conf.json (${tauriVersion}) must have the same version.`);
}

fs.rmSync(APP, { recursive: true, force: true });
fs.mkdirSync(path.join(APP, 'third-party'), { recursive: true });

stageFrontend();
stageBackend(target);
await stageNode(triple, target);
await stageGit(target);
stageInstallerTerms();

const natives = listNativeModules(path.join(APP, 'backend'));
fs.writeFileSync(path.join(STAGE, 'native-modules.txt'), `${natives.join('\n')}\n`);
log(`native modules (signed separately on macOS): ${natives.map((f) => path.relative(ROOT, f)).join(', ')}`);
log('done');
