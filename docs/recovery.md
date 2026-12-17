# Back up and recover Celbound

Use this procedure for a **local Docker Compose installation** with the named volume at `/data`. The app pauses for a backup. Recovery uses a new project so you can keep the original volume intact. No cloud account or provider key is needed. Run one writer per library. Never use `docker compose down -v` to upgrade or recover.

**Playback during recovery.** Disconnect every tab. In browser mode, use [Forget this device](playback.md#disconnect-erase-or-disable) in each profile before changing the site address or handing over a device. Close the tabs. Before restoring or rolling back, remove `REAL_DEBRID_API_TOKEN`, `CELBOUND_CINEMA` and `CELBOUND_CINEMA_ORIGIN` from the target configuration. Check earlier deployment variables too. A restore cannot undo provider activity or charges.

**Interrupted playback or preparation.** If you chose [**Prepare & play**](playback.md#prepare-an-episode-on-private-railway), a transfer can continue after the dialog closes, the server stops or the library is restored. Celbound never deletes provider transfers. Review active and completed transfers, link history and Remote Traffic usage in Real-Debrid before trying again. A missing local position cannot tell you whether the provider already processed the request.

A library backup can contain saved positions, played ranges, playback sessions and language preferences. Celbound keeps the Real-Debrid token out of SQLite. A private Railway installation holds that secret separately in service variables. Restoring the database leaves those variables and any browser-saved token untouched. Erasing positions cannot remove copies from earlier backups.

Check watch history before [re-enabling playback](playback.md). Verify the restored HTTPS address and exact origin. Try **Settings → Playback → Test player** without a provider account. Restore [private Railway mode](railway.md#private-railway-mode) only on your trusted single-user service. Seal the secret and reconnect explicitly in each tab. If you lost a device or suspect exposure, revoke the token at Real-Debrid and replace any configured copy.

**Research privacy during recovery.** Keep the original backup private. Before starting the app on a restored volume, leave out or remove only `/data/.research-binding` on the restored copy, including on Railway. Do this with the writer stopped. A full volume snapshot can reproduce both the database and its enrollment marker. Without the marker, startup clears restored research records and leaves ordinary tracking intact. Confirm **Settings → Recommendation research** is Off before using the restored library. A new collection period requires fresh consent. Independent exports and backups have their own retention.

Use Bash, Docker Compose 2.30 or newer and GNU coreutils including `sha256sum` and `ln -T`. In each new shell on the Docker host, enter the matching release directory and [select the Compose file](compose.md#select-the-compose-file) before any Compose command. Inherited settings can change the target volume or image name. Keep enough free memory for a working copy of the database and its journal. The helper uses a temporary memory-backed filesystem. Keep automatic restarts and other volume users stopped until the operation finishes.

## Save a checkpoint

1. Check **Library** before the backup. If it’s empty, write that down. Otherwise, note a title and its status. If you’ve marked or corrected an episode, record its number and watched state.

   Export `CELBOUND_ENV` with the absolute path of the private file this installation uses, including any replacement login. If you chose a custom project name or port, export `COMPOSE_PROJECT_NAME` and `CELBOUND_PORT` with those same values. Check the file path and project before stopping the service. Keep these settings through any upgrade.

```bash
: "${CELBOUND_ENV:?Export the private file for this installation first}"
docker compose ps -a
```

2. Use a private directory outside the release tree. The last command prints a SHA-256 digest. Save it separately with the checkpoint date, matching release, image ID and your library notes. Stop on any error.

```bash
umask 077
checkpoint=$(mktemp -d "$HOME/celbound-backup.XXXXXXXX")
echo "$checkpoint"
docker compose stop celbound
image=$(docker inspect -f '{{.Image}}' "$(docker compose ps -aq celbound)")
echo "$image"
bash scripts/recovery.sh backup "$checkpoint/library.sqlite"
```

3. Resume the same service with `docker compose start celbound` unless you are upgrading or replacing it. For offline recovery, keep the matching release files and app image too.

```bash
docker image save --output "$checkpoint/image.tar" "$image"
```

Store the checkpoint on encrypted media away from this host. Secure the passphrase and instance file separately. The database contains private history. The file permissions limit local access but do not encrypt it. Repeat this backup after important changes. Changes after the chosen checkpoint will be missing on recovery.

The helper opens a read-only mount and copies the database and any SQLite write-ahead log or rollback journal to private temporary storage. It merges committed changes there, checks SQLite integrity, foreign keys and tracking tables, then compares the transferred bytes against the source digest before publishing one file. Copying only `tracktv.sqlite` from a volume can lose recent decisions even after the app stops.

## Restore to an empty project

Use the matching release directory and [select the Compose file](compose.md#select-the-compose-file). If you only lost access to an intact library, follow [Generate credentials only](compose.md#generate-credentials-only) for the existing project. Restoring an older checkpoint would leave out newer changes.

Stop the original service first if it still exists. If its instance file is missing, identify the original container by project and volume in Docker and stop it there. If unsure, stop here. Keep the original volume intact and its writers stopped while testing.

1. If you have a complete private instance file with only local sign-in settings and its matching passphrase, export `CELBOUND_ENV` with that file’s absolute path. Otherwise [generate credentials only](compose.md#generate-credentials-only) and wait for confirmation before continuing to step 2. Keep optional providers and replication disabled. Do not run first install or start the replacement.
2. Set `checkpoint` to the absolute directory holding the two saved files. Set `image` to the recorded `sha256:…` image ID and `expected` to the 64-character database digest from your separate record. If the image is absent, run `docker image load --input "$checkpoint/image.tar"` on a compatible host. Run this check against the recorded ID. **Stop unless it prints `Image ID matches.`**

```bash
actual=$(docker image inspect --format '{{.Id}}' "$image") &&
  test -n "$image" && test "$actual" = "$image" &&
  echo 'Image ID matches.'
```

3. Choose an unused project name. Check for existing containers, the data volume and the image tag before using it. Run each command separately. Stop on any error.

```bash
export COMPOSE_PROJECT_NAME="recover-$(date -u +%Y%m%d%H%M%S)"
echo "$COMPOSE_PROJECT_NAME"
docker ps -aq --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME"
docker volume ls -q --filter "name=^${COMPOSE_PROJECT_NAME}_data$"
docker image ls -q "${COMPOSE_PROJECT_NAME}-celbound:latest"
```

If any of the three checks prints a result, choose a different name and repeat the checks. Only with all three clear, create the container and volume without starting the app.

```bash
docker image tag "$image" "${COMPOSE_PROJECT_NAME}-celbound:latest"
docker compose create --no-build --pull never celbound
bash scripts/recovery.sh restore "$checkpoint/library.sqlite" "$expected"
```

4. **Only after the helper reports success**, start the replacement and check its health.

```bash
docker compose up -d --wait --no-build --pull never celbound
docker compose ps
```

Sign in at `localhost` on the displayed port. Compare **Library** with your notes from backup. **Accept an empty library only if you recorded that it was empty.** Otherwise, open the saved title and check its status and any recorded episode state. A new air date can change **Caught up** to **Watching**. Stop if you can’t account for a difference.

Restart with `docker compose restart celbound`, wait for the service to become healthy, reload and repeat the checks.

An empty-library drill cannot confirm that watch history survives a restore. Repeat it with a new checkpoint once you’ve recorded progress.

Record the new project name, instance file path and port. Export the same settings for future Compose commands. Keep the original stopped until you decide whether to retain the replacement. Never point a test restore at an existing replica.

## Upgrade or troubleshoot

* Before upgrading, take the checkpoint above and save the old image. With the original service stopped, use the new release directory, the same project name, port and instance file, then run `docker compose up -d --build --wait`. Check your progress. A build can require internet access. If the upgrade fails, stop it and recover the pre-upgrade checkpoint with the matching old image in a new project. Avoid opening a migrated database in an older release.
* Use an untouched single-file backup in a private directory. If SQLite companion files such as `-wal`, `-shm` or `-journal` are present, stop and locate the original standalone checkpoint. Deleting companion files can discard committed progress. Integrity checks cannot recover transactions from a source log already damaged before backup.
* For a digest mismatch, check the selected checkpoint against the separately saved digest. Recomputing a digest from a suspect file defeats this check. An older file paired with its own digest can still pass. Confirm the intended checkpoint and known progress.
* If the target is occupied, choose a fresh project. For an integrity error, failed copy, or wrong progress, leave that target stopped and try a verified checkpoint in another fresh project. Do not delete the original or accept an empty library because the health check passed.

## R2 recovery limits

**Never start a second service against the original bucket.** The normal entrypoint can start replication. A read-only check uses just the Litestream binary and a separate key scoped to **Object Read only** on that bucket. Keep an independent backup too. Replication can lag or copy an unintended edit.

### Check a replica without starting Celbound

On a trusted Linux Docker host, set `image` to the local image ID for your deployed build. Use a fresh shell with tracing disabled and only the reader credentials. Supply `R2_ENDPOINT` and `R2_BUCKET` for the original replica and export `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` from your **reader** key. Export the endpoint and bucket too. Keep credentials out of command history and Git. Anyone with Docker administrator access can inspect container environments.

Run this outside Git, Docker build contexts, upload directories and synced folders. The new folder contains personal data. If a command fails, stop, unset all four R2 variables, revoke the temporary reader and remove any partial copy.

```bash
umask 077
copy=$(mktemp -d "$PWD/replica.XXXXXXXX") &&
  docker run --rm --pull=never --read-only --user "$(id -u):$(id -g)" \
    --mount "type=bind,src=$copy,dst=/data" --env DATA_DIR=/data \
    --env R2_ENDPOINT --env R2_BUCKET --env R2_ACCESS_KEY_ID --env R2_SECRET_ACCESS_KEY \
    --env AWS_EC2_METADATA_DISABLED=true --entrypoint /usr/local/bin/litestream \
    "$image" restore -config /etc/litestream.yml -integrity-check full \
    -o /data/copy.db /data/tracktv.sqlite
```

After a successful restore, unset the four R2 variables and revoke the temporary reader. Inspect `copy.db` offline with a read-only SQLite viewer. Require `PRAGMA integrity_check` to return `ok`, no rows from `PRAGMA foreign_key_check`, and a recent known mark or correction with the right timestamp in `watch_state`. A valid but outdated database fails this check. Securely remove the private copy when finished.

This checks the replica on disk. It does not switch your installation or restore a Railway volume. The Compose helper accepts its own checkpoint format. Keep the original volume and bucket intact. If you recover into a replacement installation, follow the research privacy guidance above, verify progress after restart with replication disconnected, and use a fresh empty bucket for future writes.
