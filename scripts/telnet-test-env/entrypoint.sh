#!/bin/sh
set -eu

TELNET_USER="${TELNET_USER:-telnettest}"
TELNET_PASSWORD="${TELNET_PASSWORD:-test00!}"

if ! id "$TELNET_USER" >/dev/null 2>&1; then
  adduser -D -s /bin/bash "$TELNET_USER"
fi
echo "${TELNET_USER}:${TELNET_PASSWORD}" | chpasswd

exec /usr/sbin/telnetd -F -p 23 -l /bin/login
