'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { buildMacHostLaunchEnv, buildMacOpenProxyArgs } = require('./meter-proxy');
const { main: packageRelease, selectPlatforms } = require('./scripts/package-release');

test('macOS system proxies reach GUI launch arguments and preserve explicit environment', () => {
  const output = '<dictionary> {\n HTTPSEnable : 1\n HTTPSProxy : 127.0.0.1\n HTTPSPort : 7890\n HTTPEnable : 0\n}';
  const original = { NO_PROXY: 'internal.example' };
  const env = buildMacHostLaunchEnv(original, {
    candidates: [],
    execFileSync(file, args) {
      assert.equal(file, '/usr/sbin/scutil');
      assert.deepEqual(args, ['--proxy']);
      return output;
    }
  });
  assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:7890');
  assert.equal(env.https_proxy, env.HTTPS_PROXY);
  assert.equal(env.HTTP_PROXY, undefined);
  assert.equal(env.NO_PROXY, 'internal.example,localhost,127.0.0.1,::1');
  assert.deepEqual(original, { NO_PROXY: 'internal.example' });
  const explicit = buildMacHostLaunchEnv({ HTTPS_PROXY: 'http://user:p&a@localhost:8888', TOKEN: 'private' }, {
    candidates: [], execFileSync() { throw new Error('Explicit proxies must skip system detection'); }
  });
  assert.deepEqual(buildMacOpenProxyArgs(explicit), [
    '--env', 'HTTPS_PROXY=http://user:p&a@localhost:8888',
    '--env', 'NO_PROXY=localhost,127.0.0.1,::1',
    '--env', 'no_proxy=localhost,127.0.0.1,::1'
  ]);
});

test('macOS proxy configuration precedence and disabled-module system fallback', () => {
  const configuration = enabled => ({
    candidates: ['/fixture/modules.json'],
    fs: {
      existsSync: () => true,
      readFileSync: () => JSON.stringify({ modules: { proxy: { enabled, proxyUrl: 'http://127.0.0.1:8888' } } })
    },
    execFileSync: () => 'HTTPSEnable : 1\nHTTPSProxy : localhost\nHTTPSPort : 7890'
  });
  assert.equal(buildMacHostLaunchEnv({}, configuration(true)).HTTPS_PROXY, 'http://127.0.0.1:8888');
  assert.equal(buildMacHostLaunchEnv({}, configuration(false)).HTTPS_PROXY, 'http://localhost:7890');
  const explicit = buildMacHostLaunchEnv({ https_proxy: 'http://localhost:9999' }, configuration(true));
  assert.equal(explicit.https_proxy, 'http://localhost:9999');
  assert.equal(explicit.HTTPS_PROXY, undefined);
});

test('macOS proxy discovery tolerates PAC-only, invalid static ports and scutil failure', () => {
  for (const output of [
    'ProxyAutoConfigEnable : 1\nProxyAutoConfigURLString : https://example.test/proxy.pac',
    'HTTPSEnable : 1\nHTTPSProxy : localhost\nHTTPSPort : 99999',
    'HTTPSEnable : 0\nHTTPSProxy : localhost\nHTTPSPort : 7890'
  ]) {
    assert.deepEqual(buildMacHostLaunchEnv({}, { candidates: [], execFileSync: () => output }), {});
  }
  assert.deepEqual(buildMacHostLaunchEnv({}, {
    candidates: [], execFileSync() { throw new Error('Unavailable'); }
  }), {});
});

test('macOS release packages build without the Windows helper and contain executable launchers', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-macos-package-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const results = packageRelease({ platforms: 'darwin', distDir: directory, skipBuild: true });
  assert.equal(results.length, 2);
  assert.equal(results.helperSource, null);
  assert.deepEqual(selectPlatforms('linux_arm64').map(item => item.name), ['linux_arm64']);
  assert.equal(selectPlatforms('all').length, 6);
  assert.throws(() => selectPlatforms('invalid'), /Unknown release platform/);
  for (const result of results) {
    const zip = fs.readFileSync(result.path);
    const end = zip.length - 22;
    let offset = zip.readUInt32LE(end + 16);
    const files = new Map();
    for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
      assert.equal(zip.readUInt32LE(offset), 0x02014b50);
      const length = zip.readUInt16LE(offset + 28);
      const name = zip.toString('utf8', offset + 46, offset + 46 + length);
      files.set(name, zip.readUInt32LE(offset + 38) >>> 16);
      offset += 46 + length + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
    }
    assert.equal(files.get('start-macos.command'), 0o100755);
    assert.equal(files.get('install.sh'), 0o100755);
    assert.equal(files.has('scripts/cli-window-helper.exe'), false);
  }
});

test('shell launcher routes macOS to watch, keeps Linux install and forwards spaced paths', {
  skip: process.platform === 'win32'
}, t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ag entry 中文-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const name of ['install.sh', 'start-macos.command']) {
    fs.copyFileSync(path.join(__dirname, name), path.join(directory, name));
  }
  const bin = path.join(directory, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'uname'), '#!/bin/sh\nprintf "%s\\n" "$TEST_OS"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'node'),
    '#!/bin/sh\n[ "$1" = "-e" ] && exit 0\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  for (const [platform, args, expected] of [
    ['Darwin', [], 'watch'],
    ['Darwin', ['--force-mac-asar'], 'install'],
    ['Linux', [], 'install']
  ]) {
    const output = execFileSync('/bin/bash', [path.join(directory, 'start-macos.command'),
      ...args, '--path', '/Applications/Test App.app/Contents/Resources/app.asar'], {
      encoding: 'utf8', env: { ...process.env, PATH: bin + ':/usr/bin:/bin', TEST_OS: platform }
    });
    assert.match(output, new RegExp('cli.js\\n' + expected + '\\n'));
    assert.ok(output.endsWith('--path\n/Applications/Test App.app/Contents/Resources/app.asar\n'));
  }
  const result = spawnSync('/bin/bash', [path.join(directory, 'install.sh')], {
    encoding: 'utf8', env: { ...process.env, PATH: bin + ':/usr/bin:/bin', TEST_OS: 'Darwin' }
  });
  assert.equal(result.status, 0);
});
