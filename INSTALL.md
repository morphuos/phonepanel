# Installing PhonePanel

Needs: a Mac (macOS 13+), Node.js 18+, Xcode command line tools (`xcode-select --install`), and a phone on the same Wi-Fi.

```bash
git clone https://github.com/morphuos/phonepanel ~/phonepanel
cd ~/phonepanel
mkdir -p bin && swiftc -O helper/machelper.swift -o bin/machelper
island/build.sh
node install-hook.js      # optional: Claude Code prompts on the phone (undo: --remove)
open start.command        # or double-click it in Finder
```

`start.command` prints a link with a private token. Open it on the phone and use "Add to home screen".
`config.json` is created on first start: port, token, extra buttons, and Gmail (app password) if you want the mail tab.

## Permissions macOS asks for (give them to Terminal)

- Calendars: calendar tab and next meeting
- Screen & System Audio Recording: screen tab, screenshots, recording
- Accessibility: remote click and typing, media keys
- Automation (Spotify, Music, Chrome, System Events, Finder): media control and shortcuts

For live YouTube: in Chrome open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and pick `~/phonepanel/extension`.

## Updating

```bash
cd ~/phonepanel && git pull && rm -rf bin "island/PhonePanel Island.app"
```

Then start it again; `start.command` rebuilds what is missing.
