# Run Celbound on Railway

We recommend **[manual install](#manual-install)** for your library. To try the **[guided installer](#guided-install) (alpha)**, start with a disposable project. Already running Celbound? [Upgrade the existing library](#upgrade-an-existing-library).

You need a Railway account, Bash and Node.js 24.24.0 on your computer. Railway hosts a single writer and its persistent storage. The generated HTTPS domain is publicly reachable. Keep the passphrase private.

**Before deploying**, set a budget for compute, network traffic, storage and backups. Review [current prices](https://docs.railway.com/pricing/plans) and the [monthly example](self-host.md#provider-costs). Optional providers can charge separately. Confirm your workspace offers [manual backups and schedules](#protect-the-library) before relying on them. Railway may require a Pro workspace. To add a show, you need permission to use TMDB and the [public anime ID map](https://github.com/Fribb/anime-lists), plus your own TMDB API Read Access Token.

## Guided install

**Alpha.** The installer and its `upgrade` and `backup` commands still need a full live trial, including a restore from a newly configured R2 bucket. Keep your existing project and backups separate. Use a fresh test bucket if you try guided R2 setup.

Use an interactive terminal on a POSIX system with Git, tar and pnpm 12.29.0. For R2 you also need curl 7.75 or newer with AWS SigV4 support. The installer needs permission to create and configure projects, services, volumes, variables, domains and deployments in your workspace.

### Verify the tag

Choose a version with the installer on [Celbound Releases](https://github.com/sagy101/celbound/releases). Read its migration notes and open the linked commit. In a fresh directory outside Git, replace the example tag below with your chosen release tag including the leading `v`.

```bash
git clone --single-branch --branch v1.0.0-rc.10 https://github.com/sagy101/celbound.git celbound &&
  cd celbound &&
  git rev-parse --verify HEAD
```

**Stop on any error or mismatch.** Compare the full commit hash with the published commit before running any release code. Save both the tag and hash. Stay in this clean checkout. The installer requires exactly one release tag at this commit and uploads a temporary export of its committed files. A local tag alone cannot authenticate the publisher.

### Preview and install

```sh
node scripts/railway-setup.ts preview
```

Preview can ask to install locked dependencies locally, including the pinned Railway CLI, and to sign in to your existing account. It contacts Railway to list workspaces. It creates no hosted resources. Check the workspace ID, release, costs and permissions. A new project name is generated again at install time.

```sh
node scripts/railway-setup.ts install
```

1. Review the target again. Type `yes` to authorize billable resources and local credential creation. Expect a new private project, a production environment, one Celbound service, a volume at `/data` and an HTTPS domain targeting container port 3000.
2. At the hidden prompt, paste your [TMDB read token](self-host.md#connect-the-catalog) without `Bearer`. Setup checks it with TMDB. Enter skips it. Choose whether to [configure R2](#optional-off-site-copy). Other optional integrations stay off.
3. **Back up the private setup directory** printed by the installer. The default is `~/.config/celbound/railway`, or `$XDG_CONFIG_HOME/celbound/railway` with an absolute configuration path. Keep it outside Git and builds. It holds the installation record (`install.json`), provider secrets (`providers.json`), sign-in settings (`railway.env`) and passphrase (`owner-….txt`). Use owner-only permissions, keep an encrypted recovery copy and save the passphrase in a password manager. Never source these files or upload them.
4. In Railway **Variables**, seal `APP_PASSPHRASE_HASH`, `SESSION_SECRET` and any requested `TMDB_API_TOKEN`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. Keep the passphrase and deployment credentials off the service. Check the project and service IDs, one writer, volume and staged changes. Confirm the upload only if everything matches.
5. Wait for a successful deployment and HTTPS health check with the verified tag. Open the printed login URL, choose **Unlock** with your saved passphrase and confirm **Library** is empty. Stop on unexpected data. Continue to [Save a first episode](#save-a-first-episode) and verify persistence.

### Before a guided upgrade or backup

Keep the same private setup directory for this installation. Refresh its encrypted copy after each operation. Never edit the record to bypass a mismatch.

- **Domains.** Keep the original Railway domain for health checks. After the first successful install, you can add custom domains targeting port 3000 on the same project, environment and service.
- **Volume.** Both commands require the original volume ID. If a snapshot restore replaces the volume, verify the restored library first. Use the manual [upgrade](#upgrade-an-existing-library) and [R2 setup](#optional-off-site-copy) instructions from then on.
- **Deployment.** If you redeploy the same release yourself, for example to add a token, `upgrade` or `backup` may ask for a new deployment ID. Verify the project, service, volume, release and latest successful deployment in Railway. Enter that ID only for a redeploy you recognize. Otherwise stop.

### Resume or clean up

- After an interruption, inspect the private record and Railway dashboard. Rerun the same command from the same tag and configuration directory. A failed health check can be retried without another upload. Preserve existing credentials and resources. If the record is missing or incomplete, stop before starting a second install.
- If prompted to reconcile an interrupted creation, enter only the original ID confirmed in Railway. Leave it blank and stop if uncertain. For a leftover `railway.lock` directory beside the record directory, inspect the record first. Remove only the empty lock directory once you know no installer is running.
- Cancellation leaves any resources already created in place. For a disposable test, compare IDs with the record and remove only that test project and its volume. Revoke dedicated test keys and remove the test bucket separately. Check billing afterward.

## Manual install

[Unpack and verify the source](self-host.md#unpack-the-source). Keep your source ID, installation label and clean release directory for recovery. Use the [Railway CLI](https://docs.railway.com/cli) for this route.

### Prepare the service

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

### Set up sign-in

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

### Deploy and verify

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

**If you already supplied the token during setup, skip this change.** Otherwise open **API** in your TMDB account settings and request access if needed. In **Service → Variables**, set `TMDB_API_TOKEN` to your own [TMDB API Read Access Token](https://developer.themoviedb.org/docs/authentication-application). Paste the token alone without quotes or `Bearer`. Keep a secure recovery copy, seal the variable and deploy the change. Check health and sign in again.

In **Search**, type at least two characters. Choose **Add** beside a show whose first two regular episodes have already aired. Select **Nothing watched**, then **Add to library**. Open the show under **Library → Plan to watch**. After watching episode one, select the checkmark on the show page only if **Next episode** shows **S01E01**.

If the button is missing, shows another episode or the air date is unknown, [check the episode guide](self-host.md#check-your-first-watch) before marking anything.

Refresh, then [restart the deployment](https://docs.railway.com/deployments/deployment-actions). Reopen **Episode guide** and confirm that episode 1 of **Season 1** is still checked.

If **Search** says **No shows found**, try another spelling or title. If the catalog is unavailable, check the token and both outbound connections, then choose **Retry search**.

### Optional integrations

Tracking works without any of these services. For AniList, MyAnimeList, Wikidata and Claude, check the [optional variables and permissions](self-host.md#optional-connections) and [data shared](architecture.md#privacy). Add only the settings you need to **Service → Variables**, keep private copies, seal secrets and deploy together. [Paid shortcut setup](self-host.md#provider-costs) can incur charges even with Discover off. Leave private measurement and evaluation options unset.

[My shortcuts](using-celbound.md#my-shortcuts) requires no variables or redeployment. Add links in Settings. Opening **Where to watch** checks saved sites automatically by default. Disable **Look up shortcuts automatically** in Settings and save to check manually. Shortcut diagnostics require separate opt-in.

## Protect the library

**Check your plan.** On Hobby, confirm that you can create and restore a snapshot before relying on it. If snapshots are unavailable, test an independent backup before upgrading. For a new installation, [local Docker Compose](compose.md) supports [SQLite checkpoints](recovery.md#save-a-checkpoint). The Compose helper cannot back up a Railway volume.

**Back up.** If available, enable a schedule in **Backups** and create a manual snapshot after the first mark. Confirm it completed and check its timestamp. [Railway backups](https://docs.railway.com/volumes/backups) restore within the same project and environment. Wiping the volume removes its backups.

## Upgrade an existing library

Choose a version and read the migration notes on [GitHub Releases](https://github.com/sagy101/celbound/releases). From RC10, [Settings → Updates](using-celbound.md#updates) can also show new releases. Finish edits and pause use. Record the current release, service, volume, a recent mark and the time of a verified pre-upgrade backup. Keep the old release and private settings. Check rollback compatibility and stop if you cannot verify recovery. Expect brief downtime.

**Guided upgrade (alpha).** [Check the recorded installation](#before-a-guided-upgrade-or-backup) and [verify a newer tag](#verify-the-tag) in a fresh checkout. Run the new release’s commands.

```sh
node scripts/railway-setup.ts preview &&
  node scripts/railway-setup.ts upgrade
```

Confirm the recorded project, service, latest deployment and volume. The installer asks you to confirm backup and rollback checks. It stages only `APP_VERSION` and uploads the new release after confirmation. It cannot take or verify your backup. Stop on any mismatch.

**Manual installation, including RC9 and earlier.** [Verify and export](self-host.md#unpack-the-source) the new release. Keep the volume and sign-in values. Update `APP_VERSION` to the new tag and use the [upload commands](#deploy-and-verify) for the same project, environment and service. Keep the existing domain.

**Both routes.** Check the build, HTTPS health and expected version. Reload older tabs. Sign in, [restart](https://docs.railway.com/deployments/deployment-actions) and verify the known mark and any saved shortcuts before resuming edits.

If an upgrade fails, stop edits. [Deployment rollback](https://docs.railway.com/deployments/deployment-actions) can bring back an earlier image and variables. It cannot undo database migrations. Check for old secrets, replica settings and database compatibility before rolling back. If the previous image cannot read the upgraded database, use the matching release and verified pre-upgrade backup together. Stop if you cannot verify the combination before startup.

## Restore a Railway snapshot

1. Practice on a disposable installation. Back up one mark, change it and stop edits. If you haven’t added a show yet, confirm that Library says **Your library is empty** before taking the snapshot. Use **Clear filters** if you see **No matching shows**. Before restoring a real library, take a current backup. Changes since the chosen snapshot will be absent.
2. **Isolate the replacement before it starts.** Keep private recovery copies of your settings. In the staged service configuration, remove all four R2 variables together and leave optional integrations off. In particular, remove `TMDB_API_TOKEN` because the metadata job checks for updates at startup. A restored database connected to the old replica could send older data to that bucket.
3. Select the earlier snapshot, choose **Restore** and review **Details** for the intended replacement volume at `/data`, matching release and sign-in settings. Verify that the replacement deployment excludes all four R2 variables and optional providers. Before choosing **Deploy**, follow the [research recovery precautions](recovery.md#back-up-and-recover-celbound) with the writer stopped. If you cannot exclude the enrollment marker from the restored volume or verify the settings, stop.
4. Check health, sign in and confirm the mark you backed up. Expect an empty library only if it was empty at backup. Restart and check again. Repeat an empty rehearsal with a known mark once you have one. If anything differs, stop edits and keep both volumes. Keep the detached volume until verified. Only then reconnect the integrations you need. For replication, keep the old replica isolated. Create a fresh empty bucket and a new key scoped to that bucket. Follow the [off-site setup](#optional-off-site-copy) with all four matching values.

## Optional off-site copy

Litestream can replicate SQLite changes to a dedicated private R2 bucket. Review [R2 costs](https://developers.cloudflare.com/r2/pricing/) and use a [bucket-scoped Object Read & Write key](https://developers.cloudflare.com/r2/api/tokens/). In Cloudflare, create a new empty bucket for this installation alone. Keep public access off. Restrict the key to this bucket and save both S3 credentials privately. Never supply a management token or account-wide key.

**Guided R2 setup (alpha).** Choose R2 at the install prompt. If you skipped it, [check the recorded installation](#before-a-guided-upgrade-or-backup) and run the following from a clean checkout of the currently deployed tag and commit.

```sh
node scripts/railway-setup.ts backup
```

Enter the HTTPS S3 endpoint without a path or trailing slash, bucket name and two S3 credentials at the hidden prompts. Your computer uses curl to list up to one object. This checks emptiness at that moment. Confirm privacy, key scope and write access separately. Leave existing data untouched if the check fails. Seal both keys before confirming deployment. The command configures replication and redeploys the same release. It cannot replace a configured replica or create a standalone snapshot.

**If the upload was interrupted**, rerun `backup` from the same tag. When prompted for a deployment ID, verify that the run created a new successful deployment. The previous deployment can report the same healthy version without the new R2 settings. Use only the new ID. Stop if you cannot confirm it.

**Manual setup.** Set `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` together. Use the [R2 S3 endpoint](https://developers.cloudflare.com/r2/get-started/s3/) with no bucket suffix. A partial set prevents startup.

**Both routes.** After deploying those settings together, check the logs for Litestream errors. After a known change, confirm fresh objects under `tracktv/` in the intended bucket. A healthy app alone cannot confirm uploads. Replication can lag or copy an unintended change. Keep a separately tested backup. Confirm an isolated restore contains a known watch mark before relying on the replica.

The default command attempts recovery from that bucket when the local database is missing. Keep recovery credentials separately. [Check the replica with a separate read-only key](recovery.md#check-a-replica-without-starting-celbound). Never run two writers against the same bucket. The replica path is fixed at `tracktv` within each bucket.

[Local recovery](recovery.md) uses a standalone SQLite checkpoint created by the Compose helper. For a Railway snapshot, use the steps above. The local helper cannot import a hosted snapshot or read an R2 bucket.

## If startup fails

For an interrupted guided installation, [check the saved record](#resume-or-clean-up) first. Check the volume mount, `DATA_DIR`, both generated values and port 3000. Leave the start command blank. If the library unexpectedly appears empty, stop edits and check the attached volume before initializing anything else. For a lost passphrase or to revoke existing sessions, follow **Set up sign-in** with a fresh private directory. After confirmed success, replace both sign-in values and deploy them together. Preserve the existing volume and verify known progress after unlocking.
