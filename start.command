#!/bin/zsh
# Double-click to start PhonePanel (server + Mac island) in Terminal.
cd "$(dirname "$0")"
mkdir -p bin; [ -x bin/machelper ] || swiftc -O helper/machelper.swift -o bin/machelper
[ -d "island/PhonePanel Island.app" ] || island/build.sh
lsof -ti tcp:8790 | xargs kill 2>/dev/null
pkill -f "PhonePanel Island.app" 2>/dev/null
open "island/PhonePanel Island.app"
node server.js
