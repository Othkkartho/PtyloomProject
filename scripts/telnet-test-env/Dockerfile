FROM alpine:3.21

RUN apk add --no-cache busybox-extras bash coreutils tzdata \
    && adduser -D -s /bin/bash telnettest \
    && echo "telnettest:test00!" | chpasswd

COPY entrypoint.sh /entrypoint.sh
RUN sed -i 's/\r$//' /entrypoint.sh && chmod +x /entrypoint.sh

EXPOSE 23

ENTRYPOINT ["/entrypoint.sh"]
