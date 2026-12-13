#!/usr/bin/env node
'use strict';
// One command to start the whole site, on Windows, macOS and Linux:
//   1. checks the Node.js version
//   2. installs packages if they're missing or out of date
//   3. builds the browser encryption bundle if it's missing or stale
//   4. starts the server and opens the site in your browser
// Run it with  "Start WeSplit (Windows).cmd",  "Start WeSplit (Mac).command",  sh start.sh  or  npm run launch.
// Add --no-open to skip opening the browser.
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const isWin = process.platform === 'win32';
const npm = isWin ? 'npm.cmd' : 'npm';
// Use the npm that came with this Node.js (matters when Node.js was downloaded into .runtime/)
process.env.PATH = path.dirname(process.execPath) + path.delimiter + (process.env.PATH || '');
const say = m => console.log(`\x1b[36m[wesplit]\x1b[0m ${m}`);
const fail = m => { console.error(`\x1b[31m[wesplit]\x1b[0m ${m}`); process.exit(1); };
const mtime = p => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };

// 1) Node version: the database uses node:sqlite, which needs 22.13+
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 13)) fail(`Node.js ${process.versions.node} is too old. Install 22.13 or newer from https://nodejs.org and try again.`);

// 2) Packages
const installed = path.join(ROOT, 'node_modules', '.package-lock.json');
const lock = path.join(ROOT, 'package-lock.json');
if (!fs.existsSync(installed) || mtime(lock) > mtime(installed) || mtime(path.join(ROOT, 'package.json')) > mtime(installed)) {
  say('Installing packages (first run, or package list changed). This needs internet and takes a minute...');
  const r = spawnSync(npm, ['install', '--no-audit', '--no-fund'], { cwd: ROOT, stdio: 'inherit', shell: isWin });
  if (r.status !== 0) fail('npm install failed. Check your internet connection and run this again.');
}

// 3) Browser bundle for the post-quantum channel
const bundle = path.join(ROOT, 'public', 'assets', 'js', 'pq.js');
const src = path.join(ROOT, 'client', 'pq-client.js');
if (!fs.existsSync(bundle) || mtime(src) > mtime(bundle)) {
  say('Building the browser encryption bundle...');
  const r = spawnSync(npm, ['run', 'build', '--silent'], { cwd: ROOT, stdio: 'inherit', shell: isWin });
  if (r.status !== 0 && !fs.existsSync(bundle)) fail('Could not build public/assets/js/pq.js (npm run build).');
}

// 4) Start the server (it creates .env with fresh secrets on its first run)
say('Starting the site...');
const server = spawn(process.execPath, ['--no-warnings', path.join('server', 'index.js')], { cwd: ROOT, stdio: 'inherit', env: process.env });
let stopping = false;
let ready = false;
const stop = () => { stopping = true; if (!server.killed) server.kill('SIGINT'); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', code => {
  if (!stopping && !ready && code) console.error('\n[wesplit] The server stopped. If it says EADDRINUSE, another program uses the port: change PORT in .env.');
  process.exit(code ?? 0);
});

function siteUrl() {
  const env = {};
  try {
    for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m) env[m[1]] = m[2];
    }
  } catch { /* not written yet */ }
  for (const k of ['PORT', 'HTTPS', 'HTTPS_PORT']) if (process.env[k]) env[k] = process.env[k]; // the environment wins, as in the server
  return env.HTTPS === '1' ? `https://localhost:${env.HTTPS_PORT || 3443}` : `http://localhost:${env.PORT || 3000}`;
}

function openBrowser(url) {
  if (process.argv.includes('--no-open') || process.env.CI) return;
  const cmd = isWin ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* no browser: fine */ }
}

// Open the browser once the site answers
const started = Date.now();
(function waitForSite() {
  const url = siteUrl();
  const lib = url.startsWith('https') ? https : http;
  const req = lib.get(url + '/api/auth/csrf', { rejectUnauthorized: false, timeout: 1500 }, res => {
    res.resume();
    ready = true;
    say(`Ready: ${url}   (admin sign-in: ${url}/auth?mode=admin, logins in ${fs.existsSync(path.join(ROOT, 'LOGIN-DETAILS.txt')) ? 'LOGIN-DETAILS.txt' : '.env'})   Press Ctrl+C to stop.`);
    openBrowser(url);
  });
  req.on('error', retry);
  req.on('timeout', () => { req.destroy(); });
  function retry() { if (Date.now() - started < 60000 && !stopping) setTimeout(waitForSite, 500); }
})();
