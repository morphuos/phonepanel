# PhonePanel

Old phone → control panel for your Mac, plus a living notch island on the Mac. Free, no app on the phone.

## Install

With Claude Code, either:

- `/plugin marketplace add morphuos/phonepanel`, then `/plugin install phonepanel@phonepanel`, then `/phonepanel-setup`
- or just tell Claude: *"Install PhonePanel from https://github.com/morphuos/phonepanel"* (it follows [INSTALL.md](INSTALL.md))

By hand: see [INSTALL.md](INSTALL.md).

## Use

- Start everything: double-click `start.command` (runs in Terminal so macOS asks Terminal for permissions)
- Claude Code prompts on the phone and island: `node install-hook.js` (undo: `node install-hook.js --remove`)
- Settings: `config.json` (port, token, wait time, extra buttons, Gmail)
- Rebuild native parts: `swiftc -O helper/machelper.swift -o bin/machelper` and `island/build.sh`

Phone tabs: Home, Media (Spotify, Music, YouTube in Chrome, watch on phone), Calendar, Mail (Gmail, read-only),
Claude, ChatGPT/Codex, Actions, Clipboard, Files (shelf at ~/Downloads/PhonePanel), Screen (live view + remote click/typing).

Permissions macOS will ask for (give them to Terminal): Calendars, Screen & System Audio Recording, Accessibility,
Automation (Spotify, Music, Chrome, System Events, Finder). For YouTube: Chrome → View → Developer → Allow JavaScript from Apple Events.
