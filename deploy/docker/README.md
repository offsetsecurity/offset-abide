# Offset on Docker

Two containers, four volumes, no database server to run.

## Start it

```bash
cd deploy/docker
cp env.example .env
```

Fill in the two secrets `.env` asks for:

```bash
docker run --rm node:24-alpine node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run that twice — once for `SESSION_SECRET`, once for `FIELD_ENC_KEY` — then:

```bash
docker compose up -d --build
```

Open <http://localhost:8080>. The first person to open it creates the
administrator account.

## What runs

| Container | What it does | If it stops |
|---|---|---|
| `app` | The web interface and API on port 8080. Owns the schema and applies migrations at start-up. | Nobody can sign in. |
| `worker` | Nightly backup and pruning, the daily readiness snapshot, WAL checkpoints, housekeeping. | The product still works. Nothing is ever backed up. |

Both run from the same image and open the same SQLite file. That is safe:
writes are serialised and readers are never blocked.

**Do not scale `app` past one replica.** It is one file, and the schema is
applied at start-up, so a second copy would race the first. Scale a reverse
proxy in front instead — the bottleneck is never this.

## The four volumes

| Volume | Holds |
|---|---|
| `data` | The database. |
| `backups` | Backups: the database and every evidence document, one file each. **Copy these somewhere else.** |
| `evidence` | Uploaded evidence files. |
| `logs` | `app.log`, `worker.log`, `crash.log`. |

Both containers mount all four. Giving them separate volumes would give you
two databases and one of them would quietly be ignored.

### Keeping the data in a folder you choose

By default the four live in Docker's own storage. To keep them in a normal
folder instead, where you can see and copy them, set this in `.env` before the
first start:

```
OFFSET_DATA_DIR=D:/OffsetData/abide        # Windows: forward slashes
OFFSET_DATA_DIR=/srv/offset/abide          # Linux
```

The folder then holds `data`, `evidence`, `backups` and `logs`, and updates
keep using it. On Linux, give it to the application's user first:
`sudo chown -R 10001:10001 /srv/offset/abide`.

Changing it on an install that already has data does not move the data. Take a
backup and download it, set the folder, start again, then upload and restore
the backup from the **Backups** screen.

### Evidence files before 0.2.34

Until 0.2.34 the image did not tell the application where the `evidence` volume
was, so uploaded files were kept inside the container and an update lost them.
From 0.2.34 they are kept in the volume. On its first start, 0.2.34 also puts
back every missing file it can find in a backup: anything uploaded before the
last nightly or manual backup comes back. **Before updating from an earlier
version, take a manual backup from the Backups screen**, so nothing is missed.

Backups are easiest from the **Backups** screen: take, download, upload and
restore. The same full backup from the command line:

```bash
docker compose exec app node dist/db/backup.js
```

## Logs

```bash
docker compose logs -f app        # live
docker compose logs --tail=100 worker
```

The same lines are in the `logs` volume as files, rotating at 10 MB with five
older copies kept. Passwords, hashes, cookies and both secrets are stripped
before anything is written, so a log is safe to send to somebody.

See [logs and troubleshooting](../../docs/ops/logs-and-troubleshooting.md) for
what each file means and a symptom-to-cause table.

## A different product

One image per framework. `PRODUCT` in `.env` selects it and is baked in at
build time:

```ini
PRODUCT=assure   # ISO/IEC 27001:2022
PRODUCT=align    # NIST Cybersecurity Framework 2.0
PRODUCT=anchor   # NIST SP 800-53 Rev. 5
PRODUCT=ascend   # SAMA Cyber Security Framework (Offset Irtiqa)
```

The project, and so every volume, is named after the product: `offset-align`,
with `offset-align_data`, `offset-align_backups` and so on. Two products on one
machine therefore get two databases without anyone having to remember to ask
for them. The volume names in the commands above change with it.

## Before you expose it

The port is bound to `127.0.0.1` on purpose. **This product terminates no TLS
of its own**, so publishing it directly would put session cookies and
passwords on the wire in clear.

Put a reverse proxy in front, give it a certificate, and only then change the
port mapping in `compose.yaml` from `127.0.0.1:8080:8080` to `8080:8080`.

## Updating

```bash
git pull
docker compose up -d --build
```

That is for a copy built from source. With the published images, use
**Settings, Updates**. To do it by hand, put the new version number on the
`OFFSET_IMAGE` and `OFFSET_UPDATER_IMAGE` lines in `.env` (an earlier update
pins them to one version), then run `docker compose pull` and
`docker compose up -d`.

Take a backup from the **Backups** screen first. It holds the evidence documents
too. The volumes are untouched by an update.

When a new version has to change the database, it first copies it to the
`backups` volume as `pre-update-before-upgrade-<version>-<date>.db`. The Backups
screen lists it as **Before an update**. If the copy cannot be made, nothing is
changed and the server does not start.

## After an update

Five minutes, every time:

1. `docker compose ps` shows `app` as healthy and `worker` as running.
2. Sign in. The version at **Settings, Overview** is the new one.
3. Open a piece of evidence and download its file.
4. `docker compose logs --tail=100 app worker` shows no errors.
5. The next morning, the **Backups** screen has a backup from the night.

## Going back to the version you had

Anything entered since the update is lost, so go back soon or not at all.
An update from **Settings** that fails to start does this by itself.

Versions up to 0.3.2 do not notice that the database is newer than they are.
They start anyway and can damage it, so follow every step.

1. **Before stopping anything**, list the copies of the database:

   ```bash
   docker compose run --rm --no-deps app ls -t /app/backups
   ```

   You need the one whose name starts `pre-update-` and **carries the date and
   time of this update** (the time in the name is UTC). An older `pre-update-`
   file belongs to an earlier update and would lose everything entered since.

2. Stop it: `docker compose down`
3. In `.env`, name the old version on both lines, for example:

   ```ini
   OFFSET_IMAGE=ghcr.io/offsetsecurity/offset-abide:0.3.2
   OFFSET_UPDATER_IMAGE=ghcr.io/offsetsecurity/offset-abide-updater:0.3.2
   ```

4. Put the copy back, with its name in place of `NAME.db`:

   ```bash
   docker compose run --rm --no-deps app sh -c "cp /app/backups/NAME.db /app/data/offset.db && rm -f /app/data/offset.db-wal /app/data/offset.db-shm"
   ```

   Only ever do this with a `pre-update-` file. The other backups also hold the
   evidence documents and must be restored from the **Backups** screen; copied
   over the database, they stop all later backups from working.

5. Start it: `docker compose up -d`

**If there is no copy from this update.** An update made by hand takes one only
when the new version changes the database, and then `docker compose logs app`
says `Copied the database to ...`. If it never said so, nothing was changed: do
steps 2, 3 and 5. If it did and the file is gone, stay on the new version.

## Changing the two secrets

Both are in `.env`. Keep a copy of that file somewhere safe. Change a secret
only if somebody who should not have it may have seen it. After editing, run
`docker compose up -d`.

**`SESSION_SECRET`**: everybody is signed out and signs in again. Nothing else
happens.

**`FIELD_ENC_KEY`**: it locks the two passwords the server has to read back.

- The **mail password** can no longer be read. Type it again under
  **Settings, Outgoing email**.
- If you uploaded a certificate as a **.pfx file** on the Settings screen, the
  server **will not start**. Delete the stored certificate before you start it,
  then upload it again:

  ```bash
  docker compose run --rm --no-deps app rm /app/data/tls/certificate.json
  ```

  Until you upload it again, the server answers over plain HTTP. If other
  computers can reach it, first put `127.0.0.1:` back in front of the port in
  `compose.yaml`, and upload from the server itself.

No records or evidence files are encrypted with either secret.

## What it connects to

By itself, nothing. There is no telemetry and no automatic update check.

| Connects to | When | Needed? |
|---|---|---|
| Your mail server | Only if you set up outgoing email: invitations, password resets, reminders, the daily digest. | No |
| `github.com`, to read the list of releases | When an administrator presses the button that checks for updates, or installs one. | No |
| `ghcr.io`, to download the new images | When an update is installed, or you run `docker compose pull`. | No |

Downloads from both are passed on to addresses ending `.githubusercontent.com`,
so a firewall has to allow those too.

A server with no internet access works completely.

## Something went wrong

Start with `docker compose ps` and `docker compose logs --tail=100 app`.

| What you see | What to do |
|---|---|
| `Invalid configuration:` and a list | Fix the lines it names in `.env`. |
| `Refusing to start` and `no certificate is configured` | See "Before you expose it" above. |
| `last used by a newer version of Offset` | Update to the newer version again, or follow "Going back" above. |
| `Could not make a copy of the database before upgrading it` | The disk is full, or the `backups` folder cannot be written to. Fix that and start again. |
| `The password of the uploaded certificate cannot be read` | `FIELD_ENC_KEY` changed. Put the old value back, or see "Changing the two secrets". |
| `Migration ... failed` | Go back to the version you had, and send us the log. |
| An administrator cannot sign in | `docker compose exec app node dist/admin/reset-password.js <username>` |

If personal or health information may have been seen by somebody who should not
have seen it: keep the `logs` volume and a backup as they are now, change both
secrets, reset the administrators' passwords, and follow your organisation's
incident procedure. A fault in the product itself is reported as
[SECURITY.md](../../SECURITY.md) describes.

## Removing it

```bash
docker compose down            # stops it, keeps every volume
docker compose down -v         # ALSO DELETES THE DATABASE. There is no undo.
```
