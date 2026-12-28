#!/usr/bin/env node
// Adds (or with --remove, takes out) the PhonePanel hooks in ~/.claude/settings.json.
// A backup of the old file is saved next to it first.
const fs = require('fs');
const os = require('os');
const path = require('path');

const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
const hookPath = path.join(__dirname, 'hook.js');
const command = `node "${hookPath}"`;
const remove = process.argv.includes('--remove');

let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); } catch {}
const wait = cfg.hookWaitSeconds || 120;

let settings = {};
if (fs.existsSync(settingsPath)) {
  settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  fs.copyFileSync(settingsPath, settingsPath + '.before-phonepanel');
}
settings.hooks = settings.hooks || {};

const wanted = {
  PermissionRequest: { matcher: '*', timeout: wait + 15 },
  Notification: { matcher: 'idle_prompt', timeout: 10 },
  Stop: { timeout: 10 },
  UserPromptSubmit: { timeout: 5 },
};

for (const [event, opts] of Object.entries(wanted)) {
  const groups = (settings.hooks[event] || [])
    .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !String(h.command || '').includes(hookPath)) }))
    .filter((g) => g.hooks.length);
  if (!remove) {
    const group = { hooks: [{ type: 'command', command, timeout: opts.timeout }] };
    if (opts.matcher) group.matcher = opts.matcher;
    groups.push(group);
  }
  if (groups.length) settings.hooks[event] = groups; else delete settings.hooks[event];
}
if (!Object.keys(settings.hooks).length) delete settings.hooks;

fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
console.log(remove ? 'PhonePanel hooks removed.' : 'PhonePanel hooks installed.');
console.log('Backup of the previous file: ' + settingsPath + '.before-phonepanel');
console.log('New Claude Code sessions pick this up; restart open ones.');
