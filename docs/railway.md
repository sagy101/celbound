# Run Celbound on Railway

[Unpack and verify the source](self-host.md#unpack-the-source). Keep your source ID, installation label and clean release directory for recovery. You’ll also need a Railway account, the [Railway CLI](https://docs.railway.com/cli), Bash and Node.js 24.24.0. Railway hosts the service and its persistent storage behind an HTTPS sign-in.

**Before deploying**, set a budget for compute, network traffic, storage and backups. Review [current prices](https://docs.railway.com/pricing/plans) and the [monthly example](self-host.md#provider-costs). Optional providers can charge separately. Confirm your workspace offers [manual backups and schedules](#protect-the-library) before relying on them. Railway may require a Pro workspace. To add a show, you need permission to use TMDB and the [public anime ID map](https://github.com/Fribb/anime-lists), plus your own TMDB API Read Access Token.

## Prepare the service

1. Create an empty project in your own workspace. Add an [empty service](https://docs.railway.com/services). Record the project ID, environment name and service ID. Leave the source disconnected for now.
2. On the project canvas, right-click to add a [volume](https://docs.railway.com/volumes). Attach a new empty volume to this service at `/data`. Use one instance in one region. SQLite needs a single writer. Expect brief downtime during deployments.
3. Use the following service settings. New services cannot opt into [legacy configuration files](https://docs.railway.com/config-as-code). Leave the config file path empty.

| Setting                                                               | Value                                                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Source root                                                           | Keep the default upload root. Leave the local folder name out of this setting.        |
| Build                                                                 | Use the detected Dockerfile. Leave custom build, start and pre-deploy commands empty. |
| [Health check](https://docs.railway.com/deployments/healthchecks)     | `/health` with a 60-second timeout                                                    |
| [Restart policy](https://docs.railway.com/deployments/restart-policy) | On Failure, maximum 5 retries                                                         |

The supplied entrypoint sets volume ownership and starts the app as the `node` user. Migrations run on startup. The volume is unavailable during build and pre-deploy. A custom start command can bypass Litestream even if it launches the same app.

## Set up sign-in

From the release root on your computer, choose a fresh private path outside the upload directory and any Git repository. If its directory or any parent contains a `.git` entry or a `Dockerfile`, setup refuses the path.

```sh
export CELBOUND_ENV="$HOME/.config/celbound/railway.env"
node scripts/auth-setup.ts --instance "$CELBOUND_ENV"
```

Wait for the helper to confirm that it created the instance file. **Stop on any error or missing confirmation.** Setup can leave files behind without printing a path. Keep them private. Fix the cause and retry in a fresh private directory. Only use the pair from a confirmed successful run. Save the sign-in passphrase from the printed path in a password manager. The separate `railway.env` file contains the two values for the service. Keep both files private.

Read the file with a private editor. Never source it in a shell. In the service’s [Variables](https://docs.railway.com/variables) tab, add each value individually. Preserve every literal `$` in the hash. Seal sensitive values after saving a secure recovery copy. Railway cannot reveal sealed values later.

| Variable                                | Value                                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `APP_PASSPHRASE_HASH`, `SESSION_SECRET` | Exact values from the generated file. Keep the sign-in passphrase off Railway.                               |
| `DATA_DIR`                              | `/data`                                                                                                      |
| `PORT`                                  | `3000`                                                                                                       |
| `APP_VERSION`                           | The publisher’s version, or your recorded source ID if no version was supplied. Update it with every upload. |

## Deploy and verify

Review and apply the staged changes. Set the shell variables `PROJECT_ID`, `ENVIRONMENT` and `SERVICE_ID` to the target you recorded. Run [Railway up](https://docs.railway.com/cli/up) from the release directory containing the [Dockerfile](../Dockerfile). It uploads the current directory. Use only the clean release files. Check that no credentials, local databases, exports or backups are present.

```sh
railway login
railway whoami
railway up --project "${PROJECT_ID:?}" --environment "${ENVIRONMENT:?}" --service "${SERVICE_ID:?}"
```

Cancel if the CLI offers to create a different project or service. Check the build log for Dockerfile detection. Under **Settings → Networking → Public Networking**, [generate a domain](https://docs.railway.com/networking/public-networking) targeting port 3000. Open its HTTPS address with `/health` appended. Expect HTTP 200, `status` equal to `ok` and the version you set. Health checks signal startup readiness. They cannot confirm persistent storage or detect a mislabeled upload.

Use the same HTTPS address on your laptop and phone. Open `/login` in a fresh browser profile. Enter your saved passphrase and choose **Unlock**. Open **Library** and confirm it is empty. If you see unfamiliar data, stop before making changes and inspect the service and volume.

## Save a first episode

The app starts without provider keys. Search and Add need outbound HTTPS access to TMDB at `api.themoviedb.org` and the public anime ID map at `raw.githubusercontent.com`. If the map is unavailable, the app may be unable to verify a series even with a valid token. You can leave AniList off.

Open **API** in your TMDB account settings and request access if needed. In **Service → Variables**, set `TMDB_API_TOKEN` to your own [TMDB API Read Access Token](https://developer.themoviedb.org/docs/authentication-application). Paste the token alone without quotes or `Bearer`. Keep a secure recovery copy, seal the variable and deploy the change. Check health and sign in again.

In **Search**, type at least two characters. Choose **Add** beside a show whose first two regular episodes have already aired. Select **Nothing watched**, then **Add to library**. Open the show under **Library → Plan to watch**. After watching episode one, select the checkmark on the show page only if **Next episode** shows **S01E01**.

If the button is missing, shows another episode or the air date is unknown, [check the episode guide](self-host.md#check-your-first-watch) before marking anything.

Refresh, then [restart the deployment](https://docs.railway.com/deployments/deployment-actions). Reopen **Episode guide** and confirm that episode 1 of **Season 1** is still checked.

If **Search** says **No shows found**, try another spelling or title. If the catalog is unavailable, check the token and both outbound connections, then choose **Retry search**.

### Optional integrations

Tracking works without any of these services. For AniList, MyAnimeList, Wikidata and Claude, check the [optional variables and permissions](self-host.md#optional-connections) and [data shared](architecture.md#privacy). Add only the settings you need to **Service → Variables**, keep private copies, seal secrets and deploy together. [Paid shortcut setup](self-host.md#provider-costs) can incur charges even with Discover off. Leave private measurement and evaluation options unset.

[My shortcuts](using-celbound.md#my-shortcuts) requires no variables or redeployment. Add links in Settings. Opening **Where to watch** checks saved sites automatically by default. Disable **Look up shortcuts automatically** in Settings and save to check manually. Shortcut diagnostics require separate opt-in.

## Protect the library

**Check your plan.** On Hobby, confirm that you can create and restore a snapshot before relying on it. If snapshots are unavailable, test an independent backup before upgrading. For a new installation, [local Docker Compose](compose.md) supports [SQLite checkpoints](recovery.md#save-a-checkpoint). The Compose helper cannot back up a Railway volume.

- **Back up.** If available, enable a schedule in **Backups** and create a manual snapshot after the first mark. Confirm it completed and check its timestamp. [Railway backups](https://docs.railway.com/volumes/backups) restore within the same project and environment. Wiping the volume removes its backups.
- **Upgrade.** Finish edits. Record the current release, volume, service, a recent mark and the time of a verified pre-upgrade backup. Keep the volume and sign-in values. Upload the clean new release to the same target with its version label. Reload open tabs, check the build and health, then verify the mark and any saved shortcuts after a restart.

If an upgrade fails, stop edits. [Deployment rollback](https://docs.railway.com/deployments/deployment-actions) can bring back an earlier image and variables. It cannot undo database migrations. Check for old secrets, replica settings and database compatibility before rolling back. If the previous image cannot read the upgraded database, use the matching release and verified pre-upgrade backup together. Stop if you cannot verify the combination before startup.

### Restore a Railway snapshot

1. Practice on a disposable installation. Back up one mark, change it and stop edits. If you haven’t added a show yet, confirm that Library says **Your library is empty** before taking the snapshot. Use **Clear filters** if you see **No matching shows**. Before restoring a real library, take a current backup. Changes since the chosen snapshot will be absent.
2. **Isolate the replacement before it starts.** Keep private recovery copies of your settings. In the staged service configuration, remove all four R2 variables together and leave optional integrations off. In particular, remove `TMDB_API_TOKEN` because the metadata job checks for updates at startup. A restored database connected to the old replica could send older data to that bucket.
3. Select the earlier snapshot, choose **Restore** and review **Details** for the intended replacement volume at `/data`, matching release and sign-in settings. Verify that the replacement deployment excludes all four R2 variables and optional providers. Before choosing **Deploy**, follow the [research recovery precautions](recovery.md#back-up-and-recover-celbound) with the writer stopped. If you cannot exclude the enrollment marker from the restored volume or verify the settings, stop.
4. Check health, sign in and confirm the mark you backed up. Expect an empty library only if it was empty at backup. Restart and check again. Repeat an empty rehearsal with a known mark once you have one. If anything differs, stop edits and keep both volumes. Keep the detached volume until verified. Only then reconnect the integrations you need. For replication, keep the old replica isolated. Create a fresh empty bucket and a new key scoped to that bucket. Follow the [off-site setup](#optional-off-site-copy) with all four matching values.

### Optional off-site copy

The image also supports Litestream replication to a dedicated private R2 bucket. Review [R2 costs](https://developers.cloudflare.com/r2/pricing/) and use a [bucket-scoped Object Read & Write key](https://developers.cloudflare.com/r2/api/tokens/). Start with an empty bucket for this installation only. Set `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` together. Use the [R2 S3 endpoint](https://developers.cloudflare.com/r2/get-started/s3/) with no bucket suffix. A partial set prevents startup.

After deploying those settings together, check the logs for Litestream errors. After a known change, confirm fresh objects under `tracktv/` in the intended bucket. A healthy app alone cannot confirm uploads. Keep a separately tested backup and treat replication as unverified until you see new objects. Only a restore can verify the backup contents.

The default command attempts recovery from that bucket when the local database is missing. Keep recovery credentials separately. [Check the replica with a separate read-only key](recovery.md#check-a-replica-without-starting-celbound). Never run two writers against the same bucket. The replica path is fixed at `tracktv` within each bucket.

[Local recovery](recovery.md) uses a standalone SQLite checkpoint created by the Compose helper. For a Railway snapshot, use the steps above. The local helper cannot import a hosted snapshot or read an R2 bucket.

## If startup fails

Check the volume mount, `DATA_DIR`, both generated values and port 3000. Leave the start command blank. If the library unexpectedly appears empty, stop edits and check the attached volume before initializing anything else. For a lost passphrase or to revoke existing sessions, follow **Set up sign-in** with a fresh private directory. After confirmed success, replace both sign-in values and deploy them together. Preserve the existing volume and verify known progress after unlocking.
