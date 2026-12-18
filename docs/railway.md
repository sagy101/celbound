# Run Celbound on Railway

Start with the self-hosting release, a Railway account, the [Railway CLI](https://docs.railway.com/cli) and Node.js 24.24.0. Use Bash for the shell commands. This guide sets up one private library behind an HTTPS sign-in. Railway hosts the service and its storage. Review [current prices](https://docs.railway.com/pricing/plans) for compute, network traffic and storage, including backups. Set a budget before deploying. For the first watch, you also need permission to use TMDB and the public anime ID map, plus your own TMDB API Read Access Token. Optional providers can charge separately.

Start with playback off. After sign-in and storage checks, you can [enable browser playback](#optional-browser-playback) on one HTTPS origin. Leave the Real-Debrid token unset unless you choose [private Railway mode](#private-railway-mode).

**Before you deploy**, check [backup availability](#protect-the-library) for your workspace. Railway may require a Pro workspace for manual backups and schedules.

## Prepare the service

1. Create an empty project in your own workspace. Add an [empty service](https://docs.railway.com/services). Record the project ID, environment name and service ID. Leave the source disconnected for now.
2. On the project canvas, right-click to add a [volume](https://docs.railway.com/volumes). Attach a new empty volume to this service at `/data`. Use one instance in one region. SQLite needs a single writer. Expect brief downtime during deployments.
3. Use the following service settings. New services cannot opt into [legacy configuration files](https://docs.railway.com/config-as-code). Leave the config file path empty.

| Setting | Value |
| --- | --- |
| Source root | Keep the default upload root. Leave the local folder name out of this setting. |
| Build | Use the detected Dockerfile. Leave custom build, start and pre-deploy commands empty. |
| [Health check](https://docs.railway.com/deployments/healthchecks) | `/health` with a 60-second timeout |
| [Restart policy](https://docs.railway.com/deployments/restart-policy) | On Failure, maximum 5 retries |

The supplied entrypoint sets volume ownership and starts the app as the `node` user. Migrations run on startup. The volume is unavailable during build and pre-deploy. A custom start command can bypass Litestream even if it launches the same app.

## Set up sign-in

From the release root on your computer, choose a fresh private path outside the upload directory and any Git repository.

```sh
export CELBOUND_ENV="$HOME/.config/celbound/railway.env"
node scripts/auth-setup.ts --instance "$CELBOUND_ENV"
```

Wait for the helper to confirm that it created the instance file. **Stop on any error or missing confirmation.** Setup can leave files behind without printing a path. Keep them private. Fix the cause and retry in a fresh private directory. Only use the pair from a confirmed successful run. Save the sign-in passphrase from the printed path in a password manager. The separate `railway.env` file contains the two values for the service. Keep both files private.

Read the file with a private editor. Never source it in a shell. In the service’s [Variables](https://docs.railway.com/variables) tab, add each value individually. Preserve every literal `$` in the hash. Seal sensitive values after saving a secure recovery copy. Railway cannot reveal sealed values later.

| Variable | Value |
| --- | --- |
| `APP_PASSPHRASE_HASH`, `SESSION_SECRET` | Exact values from the generated file. Keep the sign-in passphrase off Railway. |
| `DATA_DIR` | `/data` |
| `PORT` | `3000` |
| `APP_VERSION` | The publisher’s version or the installation label below. Update it with every upload. |

If the publisher supplied no version, use your [source ID](../README.md#unpack-the-source) as the installation label. For a Git clone, upload a clean export and record its full commit hash. For a downloaded archive, use its full SHA-256 digest. Run `sha256sum source.tar` on your computer in the download directory, substituting the archive’s filename. Copy the 64 hexadecimal characters only. Compare with the publisher’s digest when available and stop on a mismatch. A local digest does not authenticate the publisher. Keep the label and matching source for recovery.

## Deploy and verify

Review and apply the staged changes. Set the shell variables `PROJECT_ID`, `ENVIRONMENT` and `SERVICE_ID` to the target you recorded. Run [Railway up](https://docs.railway.com/cli/up) from the release directory containing the [Dockerfile](../Dockerfile). It uploads the current directory. Use only the clean release files. Check that no credentials, local databases, exports or backups are present.

```sh
railway login
railway whoami
railway up --project "${PROJECT_ID:?}" --environment "${ENVIRONMENT:?}" --service "${SERVICE_ID:?}"
```

Cancel if the CLI offers to create a different project or service. Check the build log for Dockerfile detection. Under **Settings → Networking → Public Networking**, [generate a domain](https://docs.railway.com/networking/public-networking) targeting port 3000. Open its HTTPS address with `/health` appended. Expect HTTP 200, `status` equal to `ok` and the version you set. Health checks signal startup readiness. They cannot confirm persistent storage or detect a mislabeled upload.

Open `/login` in a fresh browser profile. Enter your saved passphrase and choose **Unlock**. Open **Library** and confirm it is empty. If you see unfamiliar data, stop before making changes and inspect the service and volume.

## Save a first episode

The app starts without provider keys. Search and Add need outbound HTTPS access to TMDB at `api.themoviedb.org` and the public anime ID map at `raw.githubusercontent.com`. If the map is unavailable, the app may be unable to verify a series even with a valid token. You can leave AniList off.

Set `TMDB_API_TOKEN` to your own [TMDB API Read Access Token](https://developer.themoviedb.org/docs/authentication-application). Paste the token alone, without `Bearer`. Keep a secure copy, seal the variable and deploy the change.

In **Search**, choose **Add** beside a show whose first two regular episodes have already aired. Select **Nothing watched**, then **Add to library**. Open the show under **Library → Plan to watch**. After watching episode one, select the checkmark on the show page only if **Next episode** shows **S01E01**.

If the watch button is missing or shows another episode, open the show’s **Episode guide**. Under **Season 1**, use the checkmark for episode **01** (**Mark S01E01 watched**).

- If episode 1 isn’t listed, leave the other episodes unchanged and try another title.
- If episode 1 says **Air date TBA**, verify the checkmark there. With only that mark, the show stays in **Plan to watch** and out of the **Up Next** queue.

Refresh, then [restart the deployment](https://docs.railway.com/deployments/deployment-actions). Reopen **Episode guide** and confirm that episode 1 of **Season 1** is still checked.

If **Search** says **No shows found**, try another spelling or title. Use **Retry search** if the catalog is unavailable.

### Optional browser playback

The bundled sample needs no catalog or playback account. For episodes, [connect TMDB](#save-a-first-episode). Choose the HTTPS address you use to sign in. In **Service → Variables**, add the two nonsecret settings below separately. Replace the example with your exact Railway or custom domain. Use a lowercase hostname and omit the port, path and trailing slash.

```dotenv
CELBOUND_CINEMA=1
CELBOUND_CINEMA_ORIGIN=https://celbound.example
```

Check the [HTTPS proxy requirements](playback.md#https-proxy-requirements) for your domain. A Railway preview preserved the signed-in screen headers. Verify your own deployment separately. Preserve the public `Host` without a port. Playback commands require the browser’s exact HTTPS `Origin`. Preserve `Sec-Fetch-Site` when present. The trusted proxy must strip untrusted forwarding headers, omit `Forwarded` and send a single `X-Forwarded-Proto: https` over internal HTTP. `X-Forwarded-Host` must be absent or match the public hostname exactly. Preserve the security headers on HEAD and GET for `/cinema-screen`.

Deploy the change. Reload that exact HTTPS address in a [compatible browser](playback.md#browser-compatibility) and open **Settings → Playback**. Follow [Connect and test the player](playback.md#connect-and-test-the-player). Without the origin, setup is limited to localhost and `127.0.0.1`. Health checks cannot confirm playback.

The viewing device needs no Docker installation. Start with **Settings → Playback → Test player**. The bundled clip tests your browser without contacting Real-Debrid.

**Browser mode** applies when `REAL_DEBRID_API_TOKEN` is absent. Account requests go directly from the browser to Real-Debrid. Both Railway origins tested lacked the provider’s required cross-origin permission. Changing the token cannot grant that permission. If blocked, use **Where to watch** or review the separate option below.

#### Private Railway mode

For a fresh preview, use a separate service with disposable data and its own sign-in. Keep personal volumes, backup destinations and production secrets out of it. Without a persistent volume at `/data`, a restart or deployment can lose the preview library and resume positions. Configure these runtime variables in the same service and environment. Never copy values into source files, build arguments or support messages.

| Variable | Purpose | Check |
| --- | --- | --- |
| `TMDB_API_TOKEN` | Sealed TMDB API Read Access Token for anime search and episode identity | Search for a new title and open its season guide. Local library search alone does not prove catalog access. |
| `CELBOUND_CINEMA` | Set to `1` to opt into playback | Leave unset for tracking only. |
| `CELBOUND_CINEMA_ORIGIN` | Full canonical HTTPS origin, without a path or trailing slash | Open that exact address after deploying. |
| `REAL_DEBRID_API_TOKEN` | Sealed personal API token for the private mode below | Look for the private server notice in Settings before connecting. |

**Only for your own single-user installation.** You must be the sole Real-Debrid account holder and the only person able to sign in to Celbound. Anyone with a signed-in session can connect, add transfers and spend your allowance. Never enable this on a shared site, a public demo or a service running untrusted code. Real-Debrid [warns against private tokens in public applications](https://api.real-debrid.com/). Its [terms](https://real-debrid.com/terms) prohibit sharing accounts or generated links and require **Remote Traffic** for cloud use. Check availability, remaining allowance and the extra cost beyond your subscription before enabling it.

1. Confirm the service, environment, release and exact HTTPS address. Keep `CELBOUND_CINEMA=1` and the matching `CELBOUND_CINEMA_ORIGIN` above. Disconnect playback in every tab. If you saved a browser token, use [Forget this device](playback.md#disconnect-erase-or-disable) in each profile before switching.
2. In that service’s **Variables** tab, add `REAL_DEBRID_API_TOKEN` with your own private API token as its value. Use the token alone, without a Bearer prefix. Keep a secure recovery copy. Never paste this secret into Celbound, a shell command, Git, a build argument or a support report.
3. Open the variable’s three-dot menu and choose **Seal**. [Railway sealing](https://docs.railway.com/variables#sealed-variables) hides the value from later dashboard and API reads. Builds and deployments still receive it. Restrict who can deploy code or read logs. Keep request bodies and authorization headers out of logs.
4. Review and deploy the staged changes. Reload the exact site. Under **Settings → Playback**, look for **Connect to the Real-Debrid account configured on this private server.** If you see a token field, **Remember this device** or **Reconnect Real-Debrid**, stop and check the deployment. A saved browser token can also hide the token field.
5. Choose **Connect Real-Debrid** in each tab you want to use. Look for **Disconnect** to confirm the connection. Each tab connects for up to two hours. Reconnect explicitly after a reload.

Allow outbound HTTPS to `api.real-debrid.com` for account checks, authorized transfers and link requests. Episode lookups send the public IMDb series ID, season and episode numbers to `torrentio.strem.fun` without the Real-Debrid token. Neither the anonymous index response nor the [official account API](https://api.real-debrid.com/) gives Celbound a global cache status. A lookup alone never starts a transfer.

- **Play** uses an exact match verified as ready in your account. Celbound checks for ready files first. If a file becomes unavailable, **Play** never starts a transfer.
- [**Prepare & play**](playback.md#prepare-an-episode-on-private-railway) can appear for up to three exact matches if no ready file qualifies and at least five seeders are reported. The count may be undated. Confirm only if you have permission to copy and play the episode. The server rechecks your account, reuses a matching active transfer when available or adds one transfer and selects only that file if needed. Watch the progress for about two minutes. A timeout or closed dialog can leave the transfer running.

Both paths request a link with [`remote=1`](https://api.real-debrid.com/) only after verifying the exact ready file. Celbound never retries a transfer automatically, switches to another release on failure or deletes a transfer. Check Real-Debrid before taking another account action. The optional [research records](recommendation-research.md#cinema-playback) distinguish search results, offered options and playback. They cannot establish global cache availability.

Allow outbound HTTPS for the [delivery check](playback.md#private-railway-link-check). The server sends a HEAD request to the generated `*.download.real-debrid.com` URL without cookies or the API token. It accepts at most one HTTP 302 to another permitted Real-Debrid download URL and checks that target with HEAD. The final response must report the expected file size and byte-range support. Keep both URLs out of logs. The server returns the final URL to your device, which downloads video directly. Railway carries no episode video data.

A matching, ready MKV file still needs [native browser support](playback.md#browser-compatibility) for its video, audio and subtitle tracks on the viewing device. The header check cannot verify decoding. Celbound never transcodes media or retries a link request automatically. If playback fails, choose **Where to watch**. Check the account before trying again because a failed attempt can still leave link history or consume allowance.

**What the preview proved.** The server connected to a live account. One episode lookup found no qualifying release. Another returned matches but no verified ready file. Both offered **Where to watch** without starting a transfer or requesting a link. A separate trial resolved a redirect and played an open film. Live preparation, full episode playback and playback of a provider-hosted MKV remain unverified.

**Before disabling playback**, close the player and let any progress save. If you want to [erase saved positions](playback.md#disconnect-erase-or-disable), do so while connected. Disconnect each tab. In browser mode, use **Forget this device** in each profile with a saved token.

- **Return to browser mode.** Remove only `REAL_DEBRID_API_TOKEN`, deploy and reload. Confirm that the private server notice has disappeared.
- **Disable playback entirely.** Remove `CELBOUND_CINEMA` and `CELBOUND_CINEMA_ORIGIN`. In the same change, remove `REAL_DEBRID_API_TOKEN` if configured. Deploy and reload. Confirm that **Settings → Playback** is absent.

Disabling playback leaves Real-Debrid transfers and link history intact. Check any outstanding transfers and Remote Traffic usage in your account. Disconnecting leaves the Railway secret in place. Removing the variable does not revoke the provider token. Revoke it at Real-Debrid if exposed. On a persistent volume, disabling playback preserves watch history, remaining positions and [research data](recommendation-research.md#cinema-playback). Research has separate controls for stopping collection and deleting records. Check historical deployment variables before restoring an earlier release.

### Optional integrations

Leave private measurement and evaluation options unset on a normal installation. See [variables and secrets](../README.md#variables-and-secrets).

Review each provider’s terms and data use before enabling it. Existing watch tracking works without these integrations.

- **AniList** is off by default. Only set `ANILIST_ENABLED=1` after confirming permission to use AniList for Discover recommendations and airing times.
- **MyAnimeList** uses `MAL_CLIENT_ID` for eligible edition scores.
- **Claude** uses `Claude_API_KEY` for optional paid ranking when Discover is enabled. Review usage limits and costs first.
- **Direct series links** require a dedicated public HTTPS project contact in `WIKIDATA_CONTACT_URL`. See [Wikidata setup](wikidata.md). Without it, regional guides and supported episode searches remain available.

## Protect the library

**Check your plan.** On Hobby, confirm that you can create and restore a snapshot before relying on it. If snapshots are unavailable, test an independent backup before upgrading. For a new installation, [local Docker Compose](../README.md#quick-start) supports [SQLite checkpoints](recovery.md#save-a-checkpoint). The Compose helper cannot back up a Railway volume.

- **Back up.** If available, enable a schedule in **Backups** and create a manual snapshot after the first mark. Confirm it completed and check its timestamp. [Railway backups](https://docs.railway.com/volumes/backups) restore within the same project and environment. Wiping the volume removes its backups.
- **Upgrade.** Finish edits. Record the current release, volume, service, a recent mark and the time of a verified pre-upgrade backup. Keep the volume and sign-in values. Upload the clean new release to the same target with its version label. Reload open tabs, check the build and health, then verify the mark after a restart.

If an upgrade fails, stop edits. [Deployment rollback](https://docs.railway.com/deployments/deployment-actions) can bring back an earlier image and variables. It cannot undo database migrations. Check for old secrets, replica settings and database compatibility before rolling back. If the previous image cannot read the upgraded database, use the matching release and verified pre-upgrade backup together. Stop if you cannot verify the combination before startup.

### Restore a Railway snapshot

1. Practice on a disposable installation. Back up one mark, change it and stop edits. If you haven’t added a show yet, confirm that Library says **Your library is empty** before taking the snapshot. Use **Clear filters** if you see **No matching shows**. Before restoring a real library, take a current backup. Changes since the chosen snapshot will be absent.
2. **Isolate the replacement before it starts.** Keep private recovery copies of your settings. In the staged service configuration, remove all four R2 variables together and leave optional integrations off. Remove `REAL_DEBRID_API_TOKEN`, `CELBOUND_CINEMA` and `CELBOUND_CINEMA_ORIGIN`. Remove `TMDB_API_TOKEN` because the metadata job checks for updates at startup. A restored database connected to the old replica could send older data to that bucket.
3. Select the earlier snapshot, choose **Restore** and review **Details** for the intended replacement volume at `/data`, matching release and sign-in settings. Verify that the replacement deployment excludes all four R2 variables and optional providers. Before choosing **Deploy**, follow the [research recovery precautions](recovery.md#back-up-and-recover-celbound) with the writer stopped. If you cannot exclude the enrollment marker from the restored volume or verify the settings, stop.
4. Check health, sign in and confirm the mark you backed up. Expect an empty library only if it was empty at backup. Restart and check again. Repeat an empty rehearsal with a known mark once you have one. If anything differs, stop edits and keep both volumes. Keep the detached volume until verified. Only then reconnect the integrations you need. For replication, keep the old replica isolated. Create a fresh empty bucket and a new key scoped to that bucket. Follow the [off-site setup](#optional-off-site-copy) with all four matching values.

### Optional off-site copy

The image also supports Litestream replication to a dedicated private R2 bucket. Review [R2 costs](https://developers.cloudflare.com/r2/pricing/) and use a [bucket-scoped Object Read & Write key](https://developers.cloudflare.com/r2/api/tokens/). Start with an empty bucket. Set `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` together. Use the [R2 S3 endpoint](https://developers.cloudflare.com/r2/get-started/s3/) with no bucket suffix. A partial set prevents startup.

After deploying those settings together, check the logs for Litestream errors. After a known change, confirm fresh objects under `tracktv/` in the intended bucket. A healthy app alone cannot confirm uploads. Keep a separately tested backup and treat replication as unverified until you see new objects. Only a restore can verify the backup contents.

The default command attempts recovery from that bucket when the local database is missing. Keep recovery credentials separately. [Check the replica with a separate read-only key](recovery.md#check-a-replica-without-starting-celbound). Never run two writers against the same bucket. The replica path is fixed at `tracktv` within each bucket.

[Local recovery](recovery.md) uses a standalone SQLite checkpoint created by the Compose helper. For a Railway snapshot, use the steps above. The local helper cannot import a hosted snapshot or read an R2 bucket.

## If startup fails

Check the volume mount, `DATA_DIR`, both generated values and port 3000. Leave the start command blank. If the library unexpectedly appears empty, stop edits and check the attached volume before initializing anything else. For a lost passphrase or to revoke existing sessions, follow **Set up sign-in** with a fresh private directory. After confirmed success, replace both sign-in values and deploy them together. Preserve the existing volume and verify known progress after unlocking.
