#!/bin/sh
set -eu

SSH_USER="${SSH_USER:-sshtest}"
SSH_PASSWORD="${SSH_PASSWORD:-test00!}"

mkdir -p /run/sshd

if ! id "${SSH_USER}" >/dev/null 2>&1; then
  useradd -m -s /bin/bash "${SSH_USER}"
fi
printf '%s:%s\n' "${SSH_USER}" "${SSH_PASSWORD}" | chpasswd

# sshd does not pass the container's ENV to sessions, and `UsePAM no` skips
# pam_env, so give login shells a UTF-8 default when the client sends no LANG.
cat <<'EOF' >/etc/profile.d/00-ptyloom-locale.sh
export LANG="${LANG:-en_US.UTF-8}"
EOF

# `UsePAM no` avoids the pam_loginuid failure on Rocky Linux 9 inside Docker.
cat <<EOF >/etc/ssh/sshd_config
Port 22
ListenAddress 0.0.0.0
PermitRootLogin no
UsePAM no
PasswordAuthentication yes
KbdInteractiveAuthentication yes
PubkeyAuthentication yes
AllowUsers ${SSH_USER}
UseDNS no
X11Forwarding no
AllowTcpForwarding yes
GatewayPorts no
AcceptEnv LANG LC_*
ClientAliveInterval 30
ClientAliveCountMax 6
Subsystem sftp internal-sftp
EOF

ssh-keygen -A

# Parse os-release as text instead of sourcing it.
PRETTY_NAME="$(sed -n 's/^PRETTY_NAME=//p' /etc/os-release | head -n 1 | tr -d "\"'")"
PRETTY_NAME="${PRETTY_NAME:-Linux}"

HOME_DIR="$(getent passwd "${SSH_USER}" | cut -d: -f6)"
HOME_DIR="${HOME_DIR:-/home/${SSH_USER}}"
mkdir -p "${HOME_DIR}/chmod-test/sub-dir" "${HOME_DIR}/uploads"

printf 'Welcome to Ptyloom Docker SSH/SFTP Test Server!\nOS: %s\n' "${PRETTY_NAME}" > "${HOME_DIR}/welcome.txt"
printf '한글 UTF-8 테스트 파일\n' > "${HOME_DIR}/한글파일_테스트.txt"
printf 'root file for recursive chmod\n' > "${HOME_DIR}/chmod-test/root-file.txt"
printf 'nested file for recursive chmod\n' > "${HOME_DIR}/chmod-test/sub-dir/nested.txt"
cat <<'EOF' >"${HOME_DIR}/vi-sync-test.txt"
Ptyloom multi-session Input Sync sample
line 02: first test token
line 03: nothing to match here
line 04: second test token, third test token
line 05: nothing to match here
line 06: fourth test token
line 07: 한글 test 토큰
line 08: last test token
EOF

chmod 755 "${HOME_DIR}/chmod-test" "${HOME_DIR}/chmod-test/sub-dir" "${HOME_DIR}/uploads"
chmod 644 \
  "${HOME_DIR}/welcome.txt" \
  "${HOME_DIR}/한글파일_테스트.txt" \
  "${HOME_DIR}/vi-sync-test.txt" \
  "${HOME_DIR}/chmod-test/root-file.txt" \
  "${HOME_DIR}/chmod-test/sub-dir/nested.txt"
chown -R "${SSH_USER}:${SSH_USER}" "${HOME_DIR}"

exec /usr/sbin/sshd -D -e
