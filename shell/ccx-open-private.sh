#!/bin/sh
# ccx login opener. `ccx add` / `ccx login` point Claude Code's BROWSER at a copy of this file
# (~/.ccx/open-private.sh), so the sign-in page opens in a private window instead of the everyday
# browser, which may already be signed in to claude.ai with another account.
# Claude Code runs: <this script> <url>. It must return quickly, or the login waits on it.
#
#   CCX_LOGIN_KIND  chromium | firefox | none
#   CCX_LOGIN_APP   path to the .app bundle
#   CCX_LOGIN_FLAG  --inprivate (Edge) or --incognito (Chrome, Brave)
#   CCX_OPEN_CMD    replaces `open` (tests only)

url="$1"
[ -n "$url" ] || exit 0

case "$CCX_LOGIN_KIND" in
  chromium)
    exec ${CCX_OPEN_CMD:-open} -na "$CCX_LOGIN_APP" --args "$CCX_LOGIN_FLAG" "$url"
    ;;
  firefox)
    "$CCX_LOGIN_APP/Contents/MacOS/firefox" --private-window "$url" >/dev/null 2>&1 &
    exit 0
    ;;
  *)
    # No supported browser: Claude Code prints the link for the user to open.
    exit 0
    ;;
esac
