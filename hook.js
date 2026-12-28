#!/usr/bin/env node
// Claude Code hook: sends permission prompts (and finish/notify events) to PhonePanel.
// If PhonePanel isn't running, or nobody answers on the phone in time, it prints nothing,
// and Claude Code shows its normal prompt on the computer.
const fs = require('fs');
const path = require('path');
const http = require('http');

let config;
try { config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); } catch { process.exit(0); }

let raw = '';
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', () => {
  let input;
  try { input = JSON.parse(raw); } catch { process.exit(0); }
  const isPermission = input.hook_event_name === 'PermissionRequest';

  const req = http.request({
    host: '127.0.0.1', port: config.port, path: '/api/hook', method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Token': config.token },
    timeout: isPermission ? (config.hookWaitSeconds + 5) * 1000 : 3000,
  }, (res) => {
    let body = '';
    res.on('data', (c) => (body += c));
    res.on('end', () => {
      if (!isPermission) process.exit(0);
      let r = {};
      try { r = JSON.parse(body); } catch {}
      if (!r.decision) process.exit(0); // no answer: fall back to the normal prompt
      const decision = r.decision === 'deny'
        ? { behavior: 'deny', message: 'The user denied this from their phone.' }
        : { behavior: 'allow', ...(r.decision === 'always' && r.suggestions ? { updatedPermissions: r.suggestions } : {}) };
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }));
      process.exit(0);
    });
  });
  req.on('error', () => process.exit(0));
  req.on('timeout', () => { req.destroy(); process.exit(0); });
  req.end(JSON.stringify(input));
});
