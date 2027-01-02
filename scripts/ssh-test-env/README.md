# Ptyloom Docker SSH / SFTP Test Environment

Runs Ubuntu 24.04 and Rocky Linux 9 OpenSSH + SFTP containers in Docker (`docker-desktop`) so you can test SSH terminal sessions, SFTP dual-pane transfers, recursive `chmod`, `lrzsz` (`rz` / `sz`), and multi-session Input Sync locally on Windows.

## Connection Details

| | Ubuntu 24.04 | Rocky Linux 9 |
| --- | --- | --- |
| **Compose service** | `ssh-ubuntu` | `ssh-rocky` |
| **Container** | `ptyloom-test-ssh-ubuntu` | `ptyloom-test-ssh-rocky` |
| **Host** | `127.0.0.1` | `127.0.0.1` |
| **Port** | `2222` | `2223` |
| **Username** | `sshtest` | `sshtest` |
| **Password** | `test00!` | `test00!` |

Both ports are bound to `127.0.0.1` only.

## Start / Stop

Run from the repository root (PowerShell):

```powershell
# Start both containers in the background
docker compose -f scripts/ssh-test-env/docker-compose.yml up -d --build

# Start only one
docker compose -f scripts/ssh-test-env/docker-compose.yml up -d --build ssh-ubuntu
docker compose -f scripts/ssh-test-env/docker-compose.yml up -d --build ssh-rocky

# Check status
docker compose -f scripts/ssh-test-env/docker-compose.yml ps

# Stop both, keeping the containers and their files
docker compose -f scripts/ssh-test-env/docker-compose.yml stop

# Stop and remove both (files created inside them are lost)
docker compose -f scripts/ssh-test-env/docker-compose.yml down
```

If port `2222` is already in use by the previous Alpine container, stop it first with `docker stop ptyloom-test-ssh`.

Rebuilding generates new SSH host keys, so clients may report a changed host key for `127.0.0.1:2222` or `127.0.0.1:2223`.

## Seeded Files

The entrypoint rewrites these in `/home/sshtest` on every container start:

- `welcome.txt`: includes the distro name
- `한글파일_테스트.txt`: UTF-8 Hangul filename and content
- `vi-sync-test.txt`: sample text for Input Sync
- `chmod-test/`: nested tree for recursive `chmod`
- `uploads/`: empty upload target

## Test With `lrzsz` Missing

`lrzsz` is installed by default. To build an image without it, set the build variable:

```powershell
# Rocky Linux without lrzsz
$env:ROCKY_LRZSZ = "false"
docker compose -f scripts/ssh-test-env/docker-compose.yml up -d --build ssh-rocky
Remove-Item Env:ROCKY_LRZSZ

# Ubuntu without lrzsz
$env:UBUNTU_LRZSZ = "false"
docker compose -f scripts/ssh-test-env/docker-compose.yml up -d --build ssh-ubuntu
Remove-Item Env:UBUNTU_LRZSZ
```

In Bash, prefix the command instead: `ROCKY_LRZSZ=false docker compose ... up -d --build ssh-rocky`.

Or remove it from a running container:

```powershell
docker exec ptyloom-test-ssh-ubuntu apt-get remove -y lrzsz
docker exec ptyloom-test-ssh-rocky dnf remove -y lrzsz
```

To restore it, run `up -d --build` again with the variables unset. If you removed it inside a container, add `--force-recreate`.

## Test Multi-Session Input Sync

1. Connect one session to `127.0.0.1:2222` and another to `127.0.0.1:2223`, and show both in a split view.
2. Choose **Tools > Input Sync: Current Screen Sessions**.
3. Run `vim vi-sync-test.txt`.
4. Type `/test` and press Enter, then press `n` `n` `x` `x`.

Both sessions should land on the same `test` token and delete its first two characters (`test` becomes `st`). Type `:q!` and press Enter to quit without saving.
