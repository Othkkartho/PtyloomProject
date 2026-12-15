# Ptyloom Docker SSH / SFTP Test Environment

Runs an Alpine OpenSSH + SFTP container in Docker (`docker-desktop`) so you can test SSH terminal sessions, SFTP dual-pane transfers, and recursive `chmod` locally on Windows.

## Start / Stop

```powershell
# Start SSH/SFTP test container in background
docker compose -f scripts/ssh-test-env/docker-compose.yml up -d --build

# Check status
docker compose -f scripts/ssh-test-env/docker-compose.yml ps

# Stop and remove container
docker compose -f scripts/ssh-test-env/docker-compose.yml down
```

## Connection Details

- **Protocol**: `SSH / SFTP`
- **Host**: `127.0.0.1` (or `localhost`)
- **Port**: `2222`
- **Username**: `sshtest`
- **Password**: `test00!`
