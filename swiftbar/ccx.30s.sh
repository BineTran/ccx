#!/bin/sh
# <swiftbar.title>ccx</swiftbar.title>
# <swiftbar.desc>Usage và đổi account Claude Code (ccx)</swiftbar.desc>
# <swiftbar.hideRunInTerminal>true</swiftbar.hideRunInTerminal>
# <swiftbar.hideDisablePlugin>true</swiftbar.hideDisablePlugin>
# SwiftBar runs plugins with a minimal PATH; node and claude usually live in Homebrew.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
exec "${CCX_BIN:-ccx}" usage --swiftbar
