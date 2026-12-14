FROM alpine:3.21

RUN apk add --no-cache vsftpd openssl tzdata shadow

RUN useradd -m -s /bin/sh ftptest \
    && echo "ftptest:test00!" | chpasswd \
    && echo "ftptest" > /etc/vsftpd.userlist \
    && mkdir -p /home/ftptest/ftp /etc/vsftpd /var/run/vsftpd/empty \
    && chown -R ftptest:ftptest /home/ftptest/ftp

COPY entrypoint.sh /entrypoint.sh
RUN sed -i 's/\r$//' /entrypoint.sh && chmod +x /entrypoint.sh

ENTRYPOINT ["/entrypoint.sh"]
