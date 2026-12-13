#!/bin/sh
# ccx wrapper for the Claude Code VS Code extension (setting claudeCode.claudeProcessWrapper).
# The extension runs: <this script> <path to its bundled claude> <args...>
# `ccx vscode install` copies this file to ~/.ccx/vscode-wrapper.sh; do not edit the copy.
#
# Account for the session, picked from the workspace folder (the script's working directory):
#   1. the closest folder bound with `ccx vscode use <name>` (~/.ccx/vscode-folders)
#   2. the machine default (`ccx use`, ~/.ccx/current)
#   3. main (~/.claude)

ccx_dir="$HOME/.ccx"
here="$(pwd -P 2>/dev/null || pwd)"
tab="$(printf '\t')"

valid() {
  [ -n "$1" ] && { [ "$1" = main ] || [ -d "$ccx_dir/profiles/$1" ]; }
}

profile=""
if [ -r "$ccx_dir/vscode-folders" ]; then
  best=0
  while IFS="$tab" read -r dir name; do
    [ -n "$dir" ] || continue
    case "$here/" in
      "$dir"/*)
        if [ "${#dir}" -gt "$best" ] && valid "$name"; then
          best=${#dir}
          profile="$name"
        fi
        ;;
    esac
  done < "$ccx_dir/vscode-folders"
fi

if [ -z "$profile" ] && [ -r "$ccx_dir/current" ]; then
  read -r profile < "$ccx_dir/current"
  valid "$profile" || profile=""
fi

# GitHub platform (only after `ccx github add`): git/gh through the ccx shims, and the token of the
# GitHub account picked for this folder for a GitHub MCP server.
if [ -r "$ccx_dir/bin/ccx-gh-resolve.sh" ] && [ -r "$ccx_dir/github/accounts.tsv" ]; then
  PATH="$ccx_dir/bin:$PATH"
  export PATH
  if [ -z "$GITHUB_PERSONAL_ACCESS_TOKEN" ]; then
    . "$ccx_dir/bin/ccx-gh-resolve.sh"
    ccx_gh_resolve
    if [ -n "$CCX_GH_LOGIN" ] && gh="$(ccx_real gh)"; then
      GITHUB_PERSONAL_ACCESS_TOKEN="$("$gh" auth token -h "$CCX_GH_HOST" -u "$CCX_GH_LOGIN" 2>/dev/null)"
      [ -n "$GITHUB_PERSONAL_ACCESS_TOKEN" ] && export GITHUB_PERSONAL_ACCESS_TOKEN
    fi
  fi
fi

if [ -n "$profile" ] && [ "$profile" != main ]; then
  export CLAUDE_CONFIG_DIR="$ccx_dir/profiles/$profile"
else
  unset CLAUDE_CONFIG_DIR
fi

exec "$@"
