# ccx: picks the GitHub account for the current folder. Sourced (POSIX sh) by the git/gh shims
# in ~/.ccx/bin and run by `ccx github which`; `ccx github` copies it there, do not edit the copy.
#
# Four independent ways to pick an account; when several match, the first one here wins:
#   1. CCX_GITHUB             pinned to this terminal tab (`cx github <name>`)
#   2. ~/.ccx/github/folders  closest bound folder (`ccx github bind <name>`)
#   3. remote.origin.url      owner of the repo belongs to exactly one account's owners
#   4. ~/.ccx/github/current  machine default (`ccx github use <name>`)
# Nothing matches → CCX_GH_LOGIN stays empty and git/gh run unchanged.
#
# ~/.ccx/github/accounts.tsv, one account per line, "-" for an empty field:
#   name  login  host  author-name  author-email  ssh-key  owners(comma-separated, lowercase)

CCX_DIR="$HOME/.ccx"
CCX_BIN="$CCX_DIR/bin"
CCX_GH_DIR="$CCX_DIR/github"

# Path of the real binary $1: the first one on PATH that is not a ccx shim.
ccx_real() {
  _ccx_old_ifs=$IFS
  IFS=:
  for _ccx_d in $PATH; do
    case "$_ccx_d" in "$CCX_BIN" | "$CCX_BIN/" | "") continue ;; esac
    if [ -x "$_ccx_d/$1" ] && [ ! -d "$_ccx_d/$1" ] && ! [ "$_ccx_d/$1" -ef "$CCX_BIN/$1" ]; then
      IFS=$_ccx_old_ifs
      printf '%s\n' "$_ccx_d/$1"
      return 0
    fi
  done
  IFS=$_ccx_old_ifs
  return 1
}

# Loads the account named $1 into CCX_GH_*; fails when there is no such account.
ccx_gh_load() {
  [ -n "$1" ] && [ -r "$CCX_GH_DIR/accounts.tsv" ] || return 1
  _ccx_tab="$(printf '\t')"
  while IFS="$_ccx_tab" read -r _n _login _host _aname _aemail _key _owners; do
    [ "$_n" = "$1" ] || continue
    CCX_GH_NAME=$_n
    CCX_GH_LOGIN=$_login
    CCX_GH_HOST=$_host
    CCX_GH_AUTHOR_NAME=$_aname
    CCX_GH_AUTHOR_EMAIL=$_aemail
    CCX_GH_SSH_KEY=$_key
    [ "$CCX_GH_AUTHOR_NAME" = - ] && CCX_GH_AUTHOR_NAME=""
    [ "$CCX_GH_AUTHOR_EMAIL" = - ] && CCX_GH_AUTHOR_EMAIL=""
    [ "$CCX_GH_SSH_KEY" = - ] && CCX_GH_SSH_KEY=""
    return 0
  done < "$CCX_GH_DIR/accounts.tsv"
  return 1
}

# Owner (user or org) of a GitHub remote URL, lowercase; empty for other hosts.
#   git@github.com-work:Org/repo.git   ssh://git@github.com/org/repo   https://github.com/org/repo
ccx_gh_owner() {
  _ccx_url=$1
  case "$_ccx_url" in
    *://*)
      _ccx_rest=${_ccx_url#*://}
      _ccx_host=${_ccx_rest%%/*}
      _ccx_host=${_ccx_host#*@}
      _ccx_host=${_ccx_host%%:*}
      _ccx_path=${_ccx_rest#*/}
      ;;
    *@*:* | *:*)
      _ccx_host=${_ccx_url%%:*}
      _ccx_host=${_ccx_host#*@}
      _ccx_path=${_ccx_url#*:}
      ;;
    *) return 0 ;;
  esac
  case "$_ccx_host" in *[Gg][Ii][Tt][Hh][Uu][Bb]*) ;; *) return 0 ;; esac
  _ccx_owner=${_ccx_path%%/*}
  [ "$_ccx_owner" = "$_ccx_path" ] && return 0
  printf '%s\n' "$_ccx_owner" | tr '[:upper:]' '[:lower:]'
}

# Sets CCX_GH_NAME, CCX_GH_LOGIN, CCX_GH_HOST, CCX_GH_AUTHOR_NAME, CCX_GH_AUTHOR_EMAIL, CCX_GH_SSH_KEY,
# CCX_GH_SOURCE (tab|folder|remote|default), CCX_GH_FOLDER and CCX_GH_OWNER for the current directory.
# $1 = real git binary (optional; found on PATH when empty).
ccx_gh_resolve() {
  CCX_GH_NAME="" CCX_GH_LOGIN="" CCX_GH_HOST="" CCX_GH_AUTHOR_NAME="" CCX_GH_AUTHOR_EMAIL=""
  CCX_GH_SSH_KEY="" CCX_GH_SOURCE="" CCX_GH_FOLDER="" CCX_GH_OWNER=""
  [ -r "$CCX_GH_DIR/accounts.tsv" ] || return 0

  if [ -n "$CCX_GITHUB" ] && ccx_gh_load "$CCX_GITHUB"; then
    CCX_GH_SOURCE=tab
    return 0
  fi

  _ccx_here="$(pwd -P 2>/dev/null || pwd)"
  _ccx_tab="$(printf '\t')"
  if [ -r "$CCX_GH_DIR/folders" ]; then
    _ccx_best=0 _ccx_bname="" _ccx_bdir=""
    while IFS="$_ccx_tab" read -r _ccx_dir _ccx_name; do
      [ -n "$_ccx_dir" ] || continue
      case "$_ccx_here/" in
        "$_ccx_dir"/*)
          if [ "${#_ccx_dir}" -gt "$_ccx_best" ] && ccx_gh_load "$_ccx_name"; then
            _ccx_best=${#_ccx_dir} _ccx_bname=$_ccx_name _ccx_bdir=$_ccx_dir
          fi
          ;;
      esac
    done < "$CCX_GH_DIR/folders"
    if [ -n "$_ccx_bname" ] && ccx_gh_load "$_ccx_bname"; then
      CCX_GH_SOURCE=folder CCX_GH_FOLDER=$_ccx_bdir
      return 0
    fi
  fi

  _ccx_git=${1:-$(ccx_real git)}
  if [ -n "$_ccx_git" ]; then
    _ccx_owner="$(ccx_gh_owner "$("$_ccx_git" config --get remote.origin.url 2>/dev/null)")"
    if [ -n "$_ccx_owner" ]; then
      _ccx_hit="" _ccx_hits=0
      while IFS="$_ccx_tab" read -r _n _login _host _aname _aemail _key _owners; do
        case ",$_owners," in *",$_ccx_owner,"*) _ccx_hit=$_n _ccx_hits=$((_ccx_hits + 1)) ;; esac
      done < "$CCX_GH_DIR/accounts.tsv"
      if [ "$_ccx_hits" -eq 1 ] && ccx_gh_load "$_ccx_hit"; then
        CCX_GH_SOURCE=remote CCX_GH_OWNER=$_ccx_owner
        return 0
      fi
    fi
  fi

  if [ -r "$CCX_GH_DIR/current" ]; then
    read -r _ccx_def < "$CCX_GH_DIR/current"
    if ccx_gh_load "$_ccx_def"; then
      CCX_GH_SOURCE=default
      return 0
    fi
  fi
  CCX_GH_NAME="" CCX_GH_LOGIN="" CCX_GH_HOST="" CCX_GH_AUTHOR_NAME="" CCX_GH_AUTHOR_EMAIL="" CCX_GH_SSH_KEY=""
  return 0
}
