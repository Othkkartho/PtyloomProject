# Ptyloom Docker Telnet Test Environment

Runs an Alpine BusyBox `telnetd` container in Docker (`docker-desktop`) so you can test Telnet sessions and disconnect/reconnect behavior locally on Windows.

## Start / Stop

```powershell
# Start Telnet test container in background
docker compose -f scripts/telnet-test-env/docker-compose.yml up -d --build

# Check status
docker compose -f scripts/telnet-test-env/docker-compose.yml ps

# Stop and remove container
docker compose -f scripts/telnet-test-env/docker-compose.yml down
```

## Connection Details

- **Protocol**: `Telnet`
- **Host**: `127.0.0.1` (or `localhost`)
- **Port**: `2323`
- **Username**: `telnettest`
- **Password**: `test00!`

## Testing Reconnect

Type `exit` inside the Telnet session to disconnect. Ptyloom displays:

```
[Ptyloom] Session disconnected. Press Enter to reconnect.
```

Press `Enter` in the same pane to reconnect to the container.
