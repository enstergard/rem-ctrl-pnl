#!/bin/sh
set -eu

mkdir -p /home/app/.ssh

if [ -d /host_ssh ]; then
  cp -a /host_ssh/. /home/app/.ssh/ 2>/tmp/rem-ctrl-ssh-copy.err || true
fi

chown -R app:app /home/app/.ssh || true
find /home/app/.ssh -type d -exec chmod 700 {} \; 2>/dev/null || true
find /home/app/.ssh -type f -exec chmod 600 {} \; 2>/dev/null || true

if [ -f /home/app/.ssh/known_hosts ]; then
  chmod 644 /home/app/.ssh/known_hosts || true
fi

exec "$@"
