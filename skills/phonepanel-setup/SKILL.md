---
name: phonepanel-setup
description: Install, update or start PhonePanel (old phone as a Mac control panel plus a notch island). Use when the user asks to set up, install, update or start PhonePanel.
---

# Set up PhonePanel

PhonePanel runs on macOS only. Follow INSTALL.md in the repository: https://github.com/morphuos/phonepanel/blob/main/INSTALL.md

Short version:

1. Check macOS, `node -v` (18 or newer) and `xcrun swiftc --version`. If swiftc is missing, ask the user to run `xcode-select --install`.
2. Clone to `~/phonepanel` (or `git -C ~/phonepanel pull` if it is already there). Do not run it from the plugin cache.
3. Build: `swiftc -O helper/machelper.swift -o bin/machelper` (make `bin/` first) and `island/build.sh`.
4. Ask the user before running `node install-hook.js`: it adds hooks to `~/.claude/settings.json` so Claude Code permission prompts appear on the phone. It keeps a backup; `--remove` undoes it.
5. Tell the user to double-click `~/phonepanel/start.command`. It must run in Terminal so macOS asks Terminal for permissions. It prints a URL: open it on the phone (same Wi-Fi) and add it to the home screen.
6. Tell the user which permissions macOS will ask for and why (listed in INSTALL.md), and that for live YouTube they load the `extension` folder in chrome://extensions (Developer mode → Load unpacked). You can't click inside Chrome for them.

Never fill in the Gmail app password for the user: they put it in `config.json` themselves.
