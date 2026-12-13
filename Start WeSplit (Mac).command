#!/bin/sh
# WeSplit (macOS): double-click this file in Finder to start the whole site.
# First time only: macOS may block it. Right-click it, choose Open, then Open again.
cd "$(dirname "$0")" || exit 1
sh ./start.sh "$@"
status=$?
if [ $status -ne 0 ]; then echo; echo "Press Enter to close this window."; read -r _; fi
exit $status
