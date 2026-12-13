# ccx shell integration for zsh. Add to ~/.zshrc (either line):
#   eval "$(ccx init zsh)"
#   source /path/to/ccx/shell/ccx.zsh
#
# Which account `claude` uses in this tab:
#   1. CCX_PROFILE (pinned to this tab with `cx <name>`)
#   2. ~/.ccx/current (machine default, `ccx use <name>`)
#   3. main (~/.claude)

_ccx_profile() {
  if [[ -n "$CCX_PROFILE" ]]; then
    print -r -- "$CCX_PROFILE"
  elif [[ -r "$HOME/.ccx/current" ]]; then
    print -r -- "$(<"$HOME/.ccx/current")"
  else
    print -r -- main
  fi
}

# GitHub platform (only after `ccx github add`): git/gh go through the shims in ~/.ccx/bin, which pick
# the GitHub account on every call. A missing directory on PATH changes nothing.
path=("$HOME/.ccx/bin" ${path:#$HOME/.ccx/bin})

# Token of the GitHub account picked for this folder, for a GitHub MCP server started by claude.
_ccx_gh_mcp_token() {
  [[ -z "$GITHUB_PERSONAL_ACCESS_TOKEN" && -r "$HOME/.ccx/github/accounts.tsv" && -r "$HOME/.ccx/bin/ccx-gh-resolve.sh" ]] || return 0
  sh -c '. "$HOME/.ccx/bin/ccx-gh-resolve.sh"; ccx_gh_resolve; [ -n "$CCX_GH_LOGIN" ] || exit 0
    gh="$(ccx_real gh)" || exit 0; "$gh" auth token -h "$CCX_GH_HOST" -u "$CCX_GH_LOGIN" 2>/dev/null'
}

claude() {
  local p="$(_ccx_profile)"
  local -a gh_env
  local tok="$(_ccx_gh_mcp_token)"
  [[ -n "$tok" ]] && gh_env=(GITHUB_PERSONAL_ACCESS_TOKEN="$tok")
  if [[ "$p" == main ]]; then
    env -u CLAUDE_CONFIG_DIR "${gh_env[@]}" claude "$@"
  elif [[ -d "$HOME/.ccx/profiles/$p" ]]; then
    CLAUDE_CONFIG_DIR="$HOME/.ccx/profiles/$p" command env "${gh_env[@]}" claude "$@"
  else
    if [[ "${CCX_LANG:-$LANG}" == vi* ]]; then
      print -u2 "✗ Profile \"$p\" không tồn tại. Xem: ccx list"
    else
      print -u2 "✗ Profile \"$p\" does not exist. See: ccx list"
    fi
    return 1
  fi
}

_ccx_title() {
  print -Pn "\e]1;claude:$1\a"
}

cx() {
  case "$1" in
    "")
      command ccx _cx status
      ;;
    github)
      # `cx github <name>|-` = GitHub account for this tab; `cx github` alone keeps pinning a Claude
      # profile named "github" when one exists.
      if [[ $# -ge 2 && "$2" == - ]]; then
        unset CCX_GITHUB
        command ccx _cx github unpin
      elif [[ $# -ge 2 ]]; then
        command ccx _cx github pin "$2" || return 1
        export CCX_GITHUB="$2"
      elif [[ -d "$HOME/.ccx/profiles/github" ]]; then
        command ccx _cx pin github || return 1
        export CCX_PROFILE=github
        _ccx_title github
      else
        command ccx _cx github status
      fi
      ;;
    -)
      unset CCX_PROFILE
      print -Pn "\e]1;\a"
      command ccx _cx unpin
      ;;
    *)
      command ccx _cx pin "$1" || return 1
      export CCX_PROFILE="$1"
      _ccx_title "$1"
      ;;
  esac
}

alias cu='ccx use'

# Show the active profile on the right of the prompt. Starship manages RPROMPT itself and
# only reads env vars, so export CCX_SHOW before each prompt and add to ~/.config/starship.toml:
#   right_format = "${env_var.CCX_SHOW}"
#   [env_var.CCX_SHOW]
#   format = "[\\[$env_value\\]]($style)"
#   style = "dimmed"
_ccx_show() {
  local show="$(_ccx_profile)"
  if [[ -r "$HOME/.ccx/github/accounts.tsv" && -r "$HOME/.ccx/bin/ccx-gh-resolve.sh" ]]; then
    # The shims may have appeared after this shell hashed git/gh.
    if [[ -z "$_ccx_rehashed" ]]; then
      rehash
      _ccx_rehashed=1
    fi
    local gh="$(sh -c '. "$HOME/.ccx/bin/ccx-gh-resolve.sh"; ccx_gh_resolve; printf %s "$CCX_GH_NAME"')"
    [[ -n "$gh" ]] && show="$show · gh:$gh"
  fi
  export CCX_SHOW="$show"
}
autoload -Uz add-zsh-hook
add-zsh-hook precmd _ccx_show

if [[ -z "$STARSHIP_SHELL" && "${CCX_RPROMPT:-1}" == 1 ]]; then
  setopt prompt_subst
  RPROMPT='%F{8}[${CCX_SHOW:-$(_ccx_profile)}]%f'
fi
