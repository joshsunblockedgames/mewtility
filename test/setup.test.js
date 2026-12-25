// Runs the finished setup program without its window. With --test it keeps everything inside one
// scratch folder and one registry key of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { client, until, wait } from './native.js';

const SETUP = process.env.MEWTILITY_SETUP ?? path.resolve(import.meta.dirname, '../dist/mewtility-setup.exe');
const { version } = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8'));
const run = (exe, args) => new Promise(r => spawn(exe, args, { stdio: 'ignore' }).on('exit', r));
function values(key) {
  try { return Object.fromEntries([...execFileSync('reg', ['query', 'HKCU\\' + key], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).matchAll(/^ {4}(\S+) +REG_\w+ +(.*?)\r?$/gm)].map(m => [m[1], m[2]])); } catch { return null; }
}
/** Reads a shortcut the way Windows does. */
const shortcut = file => JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', `$l=(New-Object -ComObject WScript.Shell).CreateShortcut('${file}');@{target=$l.TargetPath;args=$l.Arguments;icon=$l.IconLocation}|ConvertTo-Json`], { encoding: 'utf8' }));
function rig(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mewtility-setup-'))); // the full name, not RUNNER~1
  const key = 'Software\\mewtility Test\\' + path.basename(dir);
  t.after(async () => { try { execFileSync('reg', ['delete', 'HKCU\\' + key, '/f'], { stdio: 'ignore' }); } catch {} await until(() => { try { fs.rmSync(dir, { recursive: true, force: true }); return true; } catch { return false; } }, 8000); });
  const home = path.join(dir, 'Programs', 'mewtility');
  return {
    dir, home, key, setup: (...a) => run(SETUP, ['--test', dir, '--quiet', ...a]), entry: () => values(key), autostart: () => values(key + '\\Run')?.mewtility,
    has: (...p) => fs.existsSync(path.join(dir, ...p)), files: d => (fs.existsSync(d) ? fs.readdirSync(d).sort() : null),
    remove: async (from = home) => { await run(path.join(from, 'Uninstall.exe'), ['--uninstall', '--test', dir, '--quiet']); await until(() => values(key) === null, 15000); },
  };
}

test('A first install takes the usual choices, and removing it leaves the profiles', async t => {
  const r = rig(t);
  assert.equal(await r.setup(), 0);
  assert.deepEqual(r.files(r.home), ['Uninstall.exe', 'mewtility.exe']);
  const exe = path.join(r.home, 'mewtility.exe');
  assert.equal(r.autostart(), `"${exe}" --background`, 'the lighting program starts with Windows');
  assert.equal(shortcut(path.join(r.dir, 'menu', 'mewtility.lnk')).target.toLowerCase(), exe.toLowerCase());
  assert.equal(r.has('desktop', 'mewtility.lnk'), false);
  const e = r.entry();
  assert.equal(e.DisplayName, 'mewtility');
  assert.equal(e.DisplayVersion, version);
  assert.equal(e.InstallLocation, r.home);
  assert.equal(e.UninstallString, `"${path.join(r.home, 'Uninstall.exe')}" --uninstall`);
  const about = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${exe}').VersionInfo|Select-Object FileDescription,ProductVersion|ConvertTo-Json`], { encoding: 'utf8' }));
  assert.deepEqual(about, { FileDescription: 'mewtility', ProductVersion: version });

  fs.mkdirSync(path.join(r.dir, 'data', 'backups'), { recursive: true });
  fs.writeFileSync(path.join(r.dir, 'data', 'state.json'), '{}');
  fs.writeFileSync(path.join(r.dir, 'data', 'backups', 'one.json'), '{}');
  await r.remove();
  assert.equal(r.files(r.home), null, 'the program folder is gone');
  assert.deepEqual(r.files(path.join(r.dir, 'menu')), []);
  assert.ok(!r.autostart());
  assert.ok(r.has('data', 'state.json') && r.has('data', 'backups', 'one.json'), 'profiles and backups are still there');
});

test('An update closes the running program, keeps earlier choices and leaves strange files alone', async t => {
  const r = rig(t);
  await r.setup('--no-startup', '--desktop');
  assert.ok(!r.autostart());
  assert.ok(r.has('desktop', 'mewtility.lnk'));
  const exe = path.join(r.home, 'mewtility.exe'), data = path.join(r.dir, 'data');
  fs.writeFileSync(path.join(r.home, 'notes.txt'), 'mine');
  const proc = spawn(exe, ['--background', '--data', data], { stdio: 'ignore' });
  const gone = new Promise(res => proc.on('exit', res));
  const c = await client(data);
  assert.equal(await r.setup(), 0);
  assert.equal(await Promise.race([gone, wait(3000).then(() => 'still running')]), 0);
  c.close();
  assert.ok(!r.autostart(), 'an earlier no stays a no');
  assert.ok(r.has('desktop', 'mewtility.lnk'));
  await r.remove();
  assert.deepEqual(r.files(r.home), ['notes.txt']);
});

test('The web driver alone starts nothing, and changing between the two leaves no leftovers', async t => {
  const r = rig(t);
  await r.setup('--web', '--desktop');
  assert.deepEqual(r.files(r.home), ['Uninstall.exe', 'mewtility-web.html']);
  assert.ok(!r.autostart());
  assert.equal(r.entry().DisplayName, 'mewtility (web)');
  const l = shortcut(path.join(r.dir, 'menu', 'mewtility (web).lnk'));
  assert.match(l.target, /(msedge|chrome)\.exe$/i);
  assert.match(l.args, /^--app="file:\/\/\/.*mewtility-web\.html"$/);
  await r.setup('--app');
  assert.deepEqual(r.files(r.home), ['Uninstall.exe', 'mewtility.exe']);
  for (const at of ['menu', 'desktop']) assert.deepEqual(r.files(path.join(r.dir, at)), ['mewtility.lnk']);
  assert.ok(r.autostart(), 'the app gets the usual choice');
  const other = path.join(r.dir, 'Ünusual #1 folder');
  await r.setup('--web', '--dir', other);
  assert.equal(r.files(r.home), null, 'the old folder is cleaned up');
  assert.deepEqual(r.files(path.join(other, 'mewtility')), ['Uninstall.exe', 'mewtility-web.html']);
  assert.ok(!r.autostart());
  assert.ok(new URL(shortcut(path.join(r.dir, 'menu', 'mewtility (web).lnk')).args.slice(7, -1)).href.includes('%C3%9Cnusual%20%231%20folder'));
  await r.remove(path.join(other, 'mewtility'));
  assert.deepEqual(r.files(other), []);
});

test('A folder that cannot be used gives an error and no entry in Windows', async t => {
  const r = rig(t);
  const file = path.join(r.dir, 'file');
  fs.writeFileSync(file, '');
  assert.equal(await r.setup('--dir', file), 1);
  assert.equal(r.entry(), null);
});
