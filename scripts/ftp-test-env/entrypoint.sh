#!/bin/sh
set -eu

FTP_MODE="${FTP_MODE:-ftp}"
FTP_PORT="${FTP_PORT:-21}"
PASV_MIN_PORT="${PASV_MIN_PORT:-21100}"
PASV_MAX_PORT="${PASV_MAX_PORT:-21110}"
PASV_ADDRESS="${PASV_ADDRESS:-127.0.0.1}"
CHMOD_ENABLE="${CHMOD_ENABLE:-YES}"

if [ ! -f /etc/vsftpd/vsftpd.pem ]; then
  openssl req -x509 -nodes -days 3650 -newkey rsa:2048 \
    -keyout /etc/vsftpd/vsftpd.pem \
    -out /etc/vsftpd/vsftpd.pem \
    -subj "/CN=localhost/O=PtyloomTest" \
    -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" >/dev/null 2>&1
  chmod 600 /etc/vsftpd/vsftpd.pem
fi

mkdir -p /home/ftptest/ftp
if [ ! -f /home/ftptest/ftp/README.txt ]; then
  printf "Ptyloom WSL2 %s test server ready.\n" "${FTP_MODE}" > /home/ftptest/ftp/README.txt
fi
if [ ! -f /home/ftptest/ftp/한글_테스트.txt ]; then
  printf "한글 NFC 테스트 파일 (%s)\n" "${FTP_MODE}" > /home/ftptest/ftp/한글_테스트.txt
fi
chown -R ftptest:ftptest /home/ftptest/ftp

cat > /etc/vsftpd/vsftpd.conf <<EOF
listen=YES
listen_ipv6=NO
listen_port=${FTP_PORT}
anonymous_enable=NO
local_enable=YES
write_enable=YES
local_umask=022
dirmessage_enable=YES
use_localtime=YES
xferlog_enable=YES
connect_from_port_20=NO
chroot_local_user=YES
allow_writeable_chroot=YES
local_root=/home/ftptest/ftp
pasv_enable=YES
pasv_min_port=${PASV_MIN_PORT}
pasv_max_port=${PASV_MAX_PORT}
pasv_address=${PASV_ADDRESS}
seccomp_sandbox=NO
background=NO
userlist_enable=YES
userlist_deny=NO
userlist_file=/etc/vsftpd.userlist
chmod_enable=${CHMOD_ENABLE}
EOF

case "${FTP_MODE}" in
  ftpes)
    cat >> /etc/vsftpd/vsftpd.conf <<EOF
ssl_enable=YES
implicit_ssl=NO
allow_anon_ssl=NO
force_local_data_ssl=YES
force_local_logins_ssl=YES
ssl_tlsv1=YES
ssl_sslv2=NO
ssl_sslv3=NO
require_ssl_reuse=NO
ssl_ciphers=HIGH
rsa_cert_file=/etc/vsftpd/vsftpd.pem
rsa_private_key_file=/etc/vsftpd/vsftpd.pem
EOF
    ;;
  ftps)
    cat >> /etc/vsftpd/vsftpd.conf <<EOF
ssl_enable=YES
implicit_ssl=YES
allow_anon_ssl=NO
force_local_data_ssl=YES
force_local_logins_ssl=YES
ssl_tlsv1=YES
ssl_sslv2=NO
ssl_sslv3=NO
require_ssl_reuse=NO
ssl_ciphers=HIGH
rsa_cert_file=/etc/vsftpd/vsftpd.pem
rsa_private_key_file=/etc/vsftpd/vsftpd.pem
EOF
    ;;
  *)
    cat >> /etc/vsftpd/vsftpd.conf <<EOF
ssl_enable=NO
EOF
    ;;
esac

echo "Starting vsftpd mode=${FTP_MODE} port=${FTP_PORT} pasv=${PASV_MIN_PORT}-${PASV_MAX_PORT}"
exec /usr/sbin/vsftpd /etc/vsftpd/vsftpd.conf
