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
Claude, ChatGPT/Codex, Actions, Apps (quit / force quit), Clipboard, Files (shelf at ~/Downloads/PhonePanel; files dropped on the island are moved there under their own name), Screen (live view + remote click/typing).

Permissions macOS will ask for (give them to Terminal): Calendars, Screen & System Audio Recording, Accessibility,
Automation (Spotify, Music, Chrome, System Events, Finder). For live YouTube and YouTube Music: install the Chrome extension (below).

## Chrome extension (live YouTube)

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose the `extension` folder.
3. Reload any open YouTube tabs. The extension's popup shows whether it's connected.

It talks only to PhonePanel on this Mac (127.0.0.1) and only runs on youtube.com and music.youtube.com.
Without it, PhonePanel still shows the open video's title and controls play/pause with media keys.
