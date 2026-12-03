#!/bin/sh
set -eu
umask 077

case "$HOME" in
    /*) ;;
    *) echo 'The selected user must have an absolute home directory.' >&2; exit 1 ;;
esac

ssh_dir="$HOME/.ssh"
keys="$ssh_dir/authorized_keys"
mkdir -p -- "$ssh_dir"
chmod 700 -- "$ssh_dir"
exec 9>>"$keys"
flock -x 9
chmod 600 -- "$keys"

if grep -qxF -- "$1" "$keys"; then
    echo 'The SSH key is already installed.'
    exit 0
else
    status=$?
    [ "$status" -eq 1 ] || exit "$status"
fi

if [ -s "$keys" ]; then
    last=$(tail -c 1 -- "$keys")
    if [ -n "$last" ]; then printf '\n' >&9; fi
fi
printf '%s\n' "$1" >&9
echo 'SSH key added.'
