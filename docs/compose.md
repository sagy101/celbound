# Run Celbound on one computer

Use a clean release directory, a local Docker engine with BuildKit enabled, Docker Compose 2.30 or newer and Node 24.24.0. The first-install command uses Bash. The initial build downloads dependencies. You can sign in, reopen a saved library and record progress offline with a built image. Remote catalogs require internet access.

If you received a source archive, compare its SHA-256 digest with the release record when available. Stop on a mismatch. Unpack it into a new empty directory, keeping hidden files. Open the directory containing `compose.yaml` and `Dockerfile`. The included `SHA256SUMS` covers third-party notices and licenses only.

## Select the Compose file

Start in the release root on the intended Docker host. In each new Bash session, select the supplied file and default naming mode so other projects’ overrides stay out of these commands.

```bash
unset COMPOSE_COMPATIBILITY COMPOSE_ENV_FILES
export COMPOSE_FILE=compose.yaml COMPOSE_DISABLE_ENV_FILE=1
```

The default project is `celbound`, its volume is `celbound_data` and the host port is 3000. For any existing or interrupted installation, restore the exact `COMPOSE_PROJECT_NAME`, `CELBOUND_ENV` and `CELBOUND_PORT` settings you used. Check `docker compose ls -a` and `docker volume ls --format '{{.Name}}'`. A custom project uses its name followed by `_data`. Stop if you cannot identify the installation.

## First sign-in

Run only one installer for each project. Wait until it finishes before any other setup, restore, upgrade or startup involving that project or volume.

Choose **one** of the two examples below. Keep the private file outside the release and Git repositories. Setup checks the file’s directory and all its parents for a `.git` entry or a `Dockerfile`. If it refuses the location, choose a fresh private directory outside those trees.

**New default installation.** Use this example only if `celbound`, `celbound_data`, port 3000 and the private file path are free. The script checks the project and volume before building, before generating credentials and again before startup. It stops if either is occupied, even if you previously ran `docker compose down` and only `celbound_data` remains.

```bash
export COMPOSE_PROJECT_NAME=celbound CELBOUND_PORT=3000
export CELBOUND_ENV="$HOME/.config/celbound/instance.env"
bash scripts/first-install.sh
```

If the project or volume exists, leave it intact. If setup failed, [resume the interrupted installation](#resume-an-interrupted-first-install). Use [Check and restart](#check-and-restart) for your existing library or [the upgrade guide](recovery.md) for a new release.

**New independent installation.** Choose an unused project, private directory and port. Confirm the matching `_data` volume name is free. Keep those settings for future commands.

```bash
export COMPOSE_PROJECT_NAME=celbound-two
export CELBOUND_ENV="$HOME/.config/celbound-two/instance.env"
export CELBOUND_PORT=3100
bash scripts/first-install.sh
```

Open [localhost on port 3000](http://localhost:3000) in a browser on this computer. Substitute your chosen port if you changed it. Read the passphrase from the separate `owner-….txt` file at the path printed by setup. Paste it into **Passphrase** and select **Unlock**. Save it in a password manager. A new installation opens with an empty library.

Setup creates both files with owner-only permissions outside Git and the release directory. It refuses to replace an existing instance file. Keep both files private and back them up separately from your library. For another installation, choose a different directory and generate a fresh pair. Anyone with Docker administrator privileges can read the service environment.

The published port is bound to IPv4 loopback. Use `localhost` for local sign-in so the browser accepts the Secure session cookie. Keep this port private. Remote access requires HTTPS, a trusted proxy preserving the public host and request origin, and separate access controls. Keep origin checks and secure cookies enabled. Only the server needs Docker.

For [hosted browser playback](playback.md#enable-setup-on-the-server), follow the [HTTPS proxy requirements](playback.md#https-proxy-requirements). Strip untrusted forwarding headers. Forward the public `Host` without a port. Preserve the browser’s `Origin` and `Sec-Fetch-Site` when present. Omit `Forwarded`, set a single `X-Forwarded-Proto: https` on the HTTP connection and omit `X-Forwarded-Host` or match the public hostname exactly. Keep the security headers intact on both HEAD and GET for `/cinema-screen`. Check [browser compatibility](playback.md#browser-compatibility) before connecting.

## Resume an interrupted first install

Check what the failed attempt created. Leave all volumes and private files intact. If the installer reported an existing project or volume after generating credentials, stop. Never use those new credentials to resume a different installation.

- **Build failed before setup.** Fix the build error. If the project, volume and private path are still unused, run `bash scripts/first-install.sh` again.
- **Credential setup failed or completion is unclear.** Stop even if both files exist. Setup writes the passphrase first and can leave a partial instance file. Keep the files private. Fix the cause. If the project and volume are still unused, export a new `CELBOUND_ENV` path in a fresh private directory and repeat first install.
- **Setup confirmed the instance file was created, then launch failed.** Keep the same release, project, passphrase and `CELBOUND_ENV`. Confirm any existing volume belongs to that attempt. Correct the startup error. For a port conflict, choose a free port with `export CELBOUND_PORT=3100`. Resume using the image already built.

```bash
docker compose up --detach --wait --no-build --pull never celbound
```

Check [health and sign-in](#check-and-restart) on the selected port. If ownership or setup completion is unclear, stop before starting any service.

## Generate credentials only

Use this step for a lost login or checkpoint recovery. Keep the original files. Choose an unused absolute path in a private directory you control outside Git and the release directory. Generation leaves the service untouched. The shell selects the new file only if setup succeeds.

```bash
candidate="$HOME/.config/celbound-new-login/instance.env"
node scripts/auth-setup.ts --instance "$candidate" && export CELBOUND_ENV="$candidate"
```

**Stop if the command fails or you miss the confirmation that the instance file was created.** A failed write can leave both files on disk. Keep them private, fix the cause and retry this step with a fresh destination. Do not recreate or restore the service until setup succeeds.

Secure the passphrase file at the printed path and the new instance file. The new file omits all optional providers and replication settings. Choose the matching path below.

- **Lost login for an existing library.** Confirm the original project, volume, port and matching local image. Use the new `CELBOUND_ENV` on that same project. Run `docker compose up --force-recreate --detach --wait --no-build --pull never celbound`. Old sessions expire. Unlock with the new passphrase and verify known progress before re-enabling optional services. A working library needs no checkpoint restore.
- **Restoring a checkpoint.** Stop the original writer first. If its env file is missing, use `docker stop` with the verified original container ID. Leave providers and replication off. Resume at **step 2** of [Restore to an empty project](recovery.md#restore-to-an-empty-project). Create the new target without starting the service. Start it only after verified restoration succeeds.

## Check the installed image

Before changing settings on an existing installation, [prepare your shell](#select-the-compose-file) and confirm the project, volume, port and private file. Compare the image used by the existing container with the local image Compose will use to replace it.

```bash
docker inspect --type container --format '{{.Image}}' "$(docker compose ps -aq celbound)"
docker image inspect --format '{{.Id}}' "${COMPOSE_PROJECT_NAME:?}-celbound:latest"
```

**Continue only if both commands succeed and print the same full image ID.** If the container or image is missing, the IDs differ or you are unsure, stop and see [recovery or upgrade](recovery.md#upgrade-or-troubleshoot).

## Configuration and costs

The generated `instance.env` contains the two required settings, `APP_PASSPHRASE_HASH` and `SESSION_SECRET`. Compose reads the file literally. **Do not source it**, add quotes or escape the dollar signs. The app uses a single project volume named `data` mounted at `/data`. Run only one writer.

No provider is required to start. Append optional settings to the private file as plain `NAME=value` lines. Use your own credentials, review each provider’s permissions and pricing, and leave unused settings out.

Before adding shows, check that you can use TMDB and the [anime-lists map](https://github.com/Fribb/anime-lists). Sign in to TMDB, open the API section of your account settings and request access if needed. Replace the placeholder below with your [TMDB API Read Access Token](https://developer.themoviedb.org/docs/authentication-application). Omit the `Bearer` prefix.

```dotenv
TMDB_API_TOKEN=replace-with-your-read-access-token
```

| Optional settings | Effect |
| --- | --- |
| `TMDB_API_TOKEN` | Search the remote catalog, add shows and refresh metadata. Search terms and metadata requests go to TMDB. |
| `CELBOUND_CINEMA=1` | Enable experimental [browser playback setup](playback.md). Off by default. Without an origin, only `localhost` and `127.0.0.1` qualify. For browser mode leave `REAL_DEBRID_API_TOKEN` unset. |
| `CELBOUND_CINEMA_ORIGIN=https://celbound.example` | For hosted playback, replace the example with your exact public HTTPS origin, without a port or trailing slash. Both playback settings are nonsecret. Remove both and recreate the service to disable setup. |
| `ANILIST_ENABLED=1` | Enable AniList recommendations and airing times only if you have permission. |
| `MAL_CLIENT_ID` | Request MyAnimeList scores for matching releases in Discover. |
| `WIKIDATA_CONTACT_URL` | Use a public HTTPS project support URL for [Wikidata series links](wikidata.md). |
| `Claude_API_KEY` | Allow paid ranking in Discover. This sends preference weights and candidate features to Anthropic. |
| `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Set all four together only for a dedicated private backup destination. Storage and requests may incur charges. Never share a replica between installs. |

**Before enabling R2**, use the S3 endpoint without a bucket suffix, a new empty private bucket and a bucket-scoped Object Read & Write key. A partial configuration prevents startup. Keep the default start command. If the local database is missing, Litestream attempts to restore from this bucket before launching Celbound. Keep all four settings out of isolated restore tests and verify replication independently of the health check. Keep a tested local checkpoint. Read [R2 recovery limits](recovery.md#r2-recovery-limits) before relying on the replica.

**Keep the Real-Debrid token out of this Compose setup.** The [private Railway mode](railway.md#private-railway-mode) gives the server account access. Copying `REAL_DEBRID_API_TOKEN` into a self-hosted environment can expose it to host administrators, container inspection and configuration backups. Anyone with a signed-in session could add transfers to your account and spend your allowance. The hosted [**Prepare & play**](playback.md#prepare-an-episode-on-private-railway) option is separate from this browser-mode setup. Never use a shared installation for this. [Real-Debrid’s terms](https://real-debrid.com/terms) require additional Remote Traffic on a dedicated server, VPS or cloud service. If you copied a Railway configuration, remove the secret before starting Compose. Revoke an exposed token at Real-Debrid.

Leave private measurement and evaluation options unset on a normal installation. See [variables and secrets](../README.md#variables-and-secrets).

After the [image check](#check-the-installed-image) and your edits, run `docker compose up --detach --force-recreate --wait --no-build --pull never celbound`. Check health, sign in and verify your library.

If you enabled playback, open the configured site in the viewing browser. Select **Settings → Playback → Test player**, then **Play**. Check the colors, tones and captions. This [bundled test](playback.md#connect-and-test-the-player) needs no provider token and saves no watch marks, positions or research events. A healthy service or successful sample cannot confirm that the browser can connect to the provider or decode an episode. Playback works with recommendation research off.

After confirming permission to use TMDB and the anime ID map, use **Search** to find a show whose first two regular episodes have already aired. Choose **Add**, select **Nothing watched** and confirm **Add to library**.

After watching episode one, open **Library**, select **All anime** and choose **Spines**. Select **Watch S01E01** beside the title. If both episodes have past air dates in **Episode guide**, look for episode two in **Up Next**.

If the watch button is missing or shows another episode, open the show’s **Episode guide**. Under **Season 1**, use the checkmark for episode **01** (**Mark S01E01 watched**).

- If episode 1 isn’t listed, leave the other episodes unchanged and try another title.
- If episode 1 says **Air date TBA**, verify the checkmark there. With only that mark, the show stays in **Plan to watch** and out of the **Up Next** queue.

If **Search** says **No shows found**, try another spelling or title. Use **Retry search** if the catalog is unavailable.

## Check and restart

In a new shell, [select the Compose file](#select-the-compose-file) and restore your installation settings. Run `docker compose ps` and open [the health check](http://localhost:3000/health). Use the port you selected. Expect a healthy container and JSON with `status` set to `ok`. The default local build reports `dev` as its version, so record the release and matching image ID with your [backup](recovery.md#save-a-checkpoint). Check your actual progress after sign-in too.

Use `docker compose stop` to pause and `docker compose start` to resume. To start or update the service using a local image, run `docker compose up --detach --wait --no-build --pull never`. Compose can reuse an unchanged container. It skips image builds and downloads. Configured catalog and backup services can still connect at startup. The named volume survives replacement. Removing that volume erases the library. Follow [backup, recovery and upgrades](recovery.md) before changing releases.

- **Missing configuration or invalid hash** — Check the absolute path, file permissions and Compose version. Use `docker compose config --quiet` to check the Compose file without displaying credentials. This check can pass with missing or invalid sign-in values or an incomplete R2 configuration. Check the startup error for the affected settings. Preserve every literal `$` in the generated hash.
- **Port in use** — For a failed first launch, [resume with the existing credential pair](#resume-an-interrupted-first-install). For an existing installation, export a free `CELBOUND_PORT`, run `docker compose up --detach --wait --no-build --pull never celbound` and use the selected port in both links.
- **Cannot unlock** — Use the passphrase file belonging to this instance, allow cookies and use the same hostname throughout. After repeated mistakes, wait for the retry interval. For a lost passphrase, [generate credentials only](#generate-credentials-only) and follow the existing-library instructions.
- **Unexpectedly empty library** — Stop and check the project name and volume before writing. A different project gets its own volume. Keep logs private when diagnosing startup with `docker compose logs --tail 50 celbound`.
