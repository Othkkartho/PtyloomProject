#!/bin/sh
set -eu

SSH_USER="${SSH_USER:-sshtest}"
SSH_PASSWORD="${SSH_PASSWORD:-test00!}"

if id "$SSH_USER" >/dev/null 2>&1; then
  echo "${SSH_USER}:${SSH_PASSWORD}" | chpasswd
fi

cat <<EOF >/etc/ssh/sshd_config
Port 22
ListenAddress 0.0.0.0
PermitRootLogin no
PasswordAuthentication yes
KbdInteractiveAuthentication yes
PubkeyAuthentication yes
AllowUsers ${SSH_USER}
UseDNS no
X11Forwarding no
AllowTcpForwarding yes
GatewayPorts no
ClientAliveInterval 30
ClientAliveCountMax 6
Subsystem sftp /usr/lib/ssh/sftp-server
EOF

ssh-keygen -A

HOME_DIR="/home/${SSH_USER}"
mkdir -p "${HOME_DIR}/chmod-test/sub-dir" "${HOME_DIR}/uploads"
printf "Welcome to Ptyloom Docker SSH/SFTP Test Server!\n" > "${HOME_DIR}/welcome.txt"
printf "한글 UTF-8 테스트 파일\n" > "${HOME_DIR}/한글파일_테스트.txt"
printf "root file for recursive chmod\n" > "${HOME_DIR}/chmod-test/root-file.txt"
printf "nested file for recursive chmod\n" > "${HOME_DIR}/chmod-test/sub-dir/nested.txt"

chmod 755 "${HOME_DIR}/chmod-test" "${HOME_DIR}/chmod-test/sub-dir" "${HOME_DIR}/uploads"
chmod 644 "${HOME_DIR}/welcome.txt" "${HOME_DIR}/한글파일_테스트.txt" "${HOME_DIR}/chmod-test/root-file.txt" "${HOME_DIR}/chmod-test/sub-dir/nested.txt"
chown -R "${SSH_USER}:${SSH_USER}" "${HOME_DIR}"

exec /usr/sbin/sshd -D -e
