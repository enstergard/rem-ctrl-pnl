#!/usr/bin/env bash
set -o pipefail

action=$1
cd -- "$HOME" || exit 1

if [[ "$action" == setup ]]; then
    command -v curl >/dev/null || { echo 'curl is required to install NVM.' >&2; exit 1; }
    export PROFILE="$HOME/.bashrc"
    touch -- "$PROFILE" || exit 1
    curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/master/install.sh | bash || exit 1
fi

if [[ -r "$HOME/.bashrc" ]]; then
    source "$HOME/.bashrc"
fi

# Profiles can return early when sourced from a non-interactive Bash session.
if ! declare -F nvm >/dev/null; then
    export NVM_DIR="${NVM_DIR:-${XDG_CONFIG_HOME:+$XDG_CONFIG_HOME/nvm}}"
    export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
    if [[ -s "$NVM_DIR/nvm.sh" ]]; then
        source "$NVM_DIR/nvm.sh"
    fi
fi
if ! declare -F nvm >/dev/null; then
    echo "NVM is unavailable in $NVM_DIR. Install NVM for this user first." >&2
    exit 1
fi

case "$action" in
    setup) nvm --version ;;
    ls-remote) nvm ls-remote node ;;
    install) nvm install "$2" ;;
    *) exit 2 ;;
esac
