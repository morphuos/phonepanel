const { execFile } = require('child_process');
const path = require('path');

const HELPER = path.join(__dirname, '..', 'bin', 'machelper');

function run(cmd, args, timeout = 5000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) =>
      resolve(err ? { ok: false, out: String(stdout || ''), err: String(stderr || err.message) } : { ok: true, out: String(stdout) }));
  });
}
async function out(cmd, args, timeout) { return (await run(cmd, args, timeout)).out; }
function osa(script, timeout) { return run('osascript', ['-e', script], timeout); }
async function helper(args, timeout = 8000) {
  const r = await run(HELPER, args, timeout);
  try { return JSON.parse(r.out); } catch { return null; }
}
// Text for an AppleScript string literal
function asStr(s) { return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }

module.exports = { run, out, osa, helper, asStr, HELPER };
