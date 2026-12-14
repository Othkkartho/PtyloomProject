# Ptyloom WSL2 FTP / FTPS / FTPES Test Environment

Runs three isolated `vsftpd` servers in WSL2 (`docker-desktop`) so you can test **FTP**, **FTPES** (Explicit TLS), and **FTPS** (Implicit TLS) simultaneously from Ptyloom on Windows.

## Start / Stop

```powershell
# Start all 3 servers in background
docker compose -f scripts/ftp-test-env/docker-compose.yml up -d --build

# Check status
docker compose -f scripts/ftp-test-env/docker-compose.yml ps

# Stop and remove containers
docker compose -f scripts/ftp-test-env/docker-compose.yml down
```

## Connection Details

- **Username**: `ftptest`
- **Password**: `test00!`
- **Host**: `127.0.0.1` (or `localhost`)

| Sub-Protocol | Port | Ptyloom Sub-Protocol | Passive Mode | Ignore Cert Errors |
|---|---|---|---|---|
| **FTP** (Plain) | `2121` | `FTP (Plain)` | Checked | N/A |
| **FTPES** (Explicit TLS) | `2122` | `FTPES (Explicit TLS)` | Checked | Checked (self-signed cert) |
| **FTPS** (Implicit TLS) | `2190` | `FTPS (Implicit TLS)` | Checked | Checked (self-signed cert) |
