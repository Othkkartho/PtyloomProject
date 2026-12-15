FROM alpine:3.21

RUN apk add --no-cache openssh-server openssh-sftp-server bash coreutils tzdata shadow \
    && useradd -m -s /bin/bash sshtest \
    && echo "sshtest:test00!" | chpasswd \
    && mkdir -p /var/run/sshd

COPY entrypoint.sh /entrypoint.sh
RUN sed -i 's/\r$//' /entrypoint.sh && chmod +x /entrypoint.sh

EXPOSE 22

ENTRYPOINT ["/entrypoint.sh"]
