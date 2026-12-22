# Run Celbound on one computer

Only the computer running Celbound needs Docker. On that host, use a clean release directory, a local Docker engine with BuildKit enabled, Docker Compose 2.30 or newer and Node 24.24.0. The first-install command uses Bash. The initial build downloads dependencies. You can sign in, reopen a saved library and record progress offline with a built image. Remote catalogs require internet access.

For a new library, [unpack and verify the source](self-host.md#unpack-the-source). Keep the source ID and installation label. Have your own TMDB API Read Access Token ready to add a show. You can sign in without it.

Already installed? [Select the Compose file](#select-the-compose-file), then [check and restart](#check-and-restart) or [resume an interrupted install](#resume-an-interrupted-first-install). For a new release, follow [Upgrade an existing library](#upgrade-an-existing-library).

## Select the Compose file

Start in the release root on the intended Docker host. In each new Bash session, select the supplied file and default naming mode so other projects’ overrides stay out of these commands.

```bash
unset COMPOSE_COMPATIBILITY COMPOSE_ENV_FILES
export COMPOSE_FILE=compose.yaml COMPOSE_DISABLE_ENV_FILE=1
```

The default project is `celbound`, its volume is `celbound_data` and the host port is 3000. For any existing or interrupted installation, restore the exact `COMPOSE_PROJECT_NAME`, `CELBOUND_ENV` and `CELBOUND_PORT` settings you used. A custom project uses its name followed by `_data`. Check both lists before continuing.

```bash
docker compose ls -a
docker volume ls --format '{{.Name}}'
```

**Stop if you cannot identify the installation.** For a new default install, stop if either `celbound` or `celbound_data` exists. Docker can keep a library after its project disappears.

## First sign-in

Run `bash scripts/first-install.sh --help` to review the settings without starting setup. Run only one installer for each project. Wait until it finishes before any other setup, restore, upgrade or startup involving that project or volume.

Choose **one** of the two examples below. **Stop on any error** and [check what setup created](#resume-an-interrupted-first-install) before retrying. Keep the private file outside the release and Git repositories. Setup checks the file’s directory and all its parents for a `.git` entry or a `Dockerfile`. If it refuses the location, choose a fresh private directory outside those trees.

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

Open [localhost on port 3000](http://localhost:3000) in a browser on this computer. Substitute your chosen port if you changed it. Read the passphrase from the separate `owner-….txt` file at the path printed by setup. Paste it into **Passphrase** and select **Unlock**. Save it in a password manager. Confirm **Library** is empty before making changes. Expect **Start your library** in Up Next and **Picks are off** in Discover. Provider **Credits** appear below **Browse Library** in Discover, even without TMDB or AniList.

Setup creates both files with owner-only permissions outside Git and the release directory. It refuses to replace an existing instance file. Keep both files private and back them up separately from your library. For another installation, choose a different directory and generate a fresh pair. Anyone with Docker administrator privileges can read the service environment.

The published port is bound to IPv4 loopback. Use `localhost` for local sign-in so the browser accepts the Secure session cookie. Keep this port private. Remote access requires HTTPS, a trusted proxy preserving the public host and request origin, and separate access controls. Keep origin checks and secure cookies enabled. Once the proxy is ready, open its HTTPS address in the Android browser.

## Check the installed image

Before connecting the catalog or changing any settings, [prepare your shell](#select-the-compose-file) and confirm the project, volume, port and private file. Compare the image used by the existing container with the local image Compose will use to replace it.

```bash
docker inspect --type container --format '{{.Image}}' "$(docker compose ps -aq celbound)"
docker image inspect --format '{{.Id}}' "${COMPOSE_PROJECT_NAME:?}-celbound:latest"
```

**Continue only if both commands succeed and print the same full image ID.** If the container or image is missing, the IDs differ or you are unsure, stop and see [recovery or upgrade](recovery.md#upgrade-or-troubleshoot).

## Configuration and costs

The generated `instance.env` contains the two required settings, `APP_PASSPHRASE_HASH` and `SESSION_SECRET`. Compose reads the file literally. **Never source this file in a shell.** Leave values unquoted and preserve every literal dollar sign. The app uses a single project volume named `data` mounted at `/data`. Run only one writer.

No provider is required to start. Append optional settings to the private file as plain `NAME=value` lines. Use your own credentials, review each provider’s permissions and pricing, and leave unused settings out.

Before adding shows, confirm permission and outbound HTTPS access to TMDB at `api.themoviedb.org` and the [anime-lists map](https://github.com/Fribb/anime-lists) at `raw.githubusercontent.com`. Sign in to TMDB, open the API section of your account settings and request access if needed. In a private editor, add this line to the file named by `CELBOUND_ENV`. Replace the placeholder with your [TMDB API Read Access Token](https://developer.themoviedb.org/docs/authentication-application). Omit the `Bearer` prefix. Save the file.

```dotenv
TMDB_API_TOKEN=replace-with-your-read-access-token
```

After the [image check](#check-the-installed-image) and your edits, run this command in the same shell.

```bash
docker compose up --detach --force-recreate --wait --no-build --pull never celbound
```

Check `docker compose ps` and [health](http://localhost:3000/health) on your chosen port. Expect a healthy container and `status` set to `ok`. Sign in and verify your library. With the token configured, Search can send text to TMDB as you type. TMDB also receives requests for metadata updates.

### Save a first episode

In **Search**, type at least two characters and find a show whose first two regular episodes have already aired. Choose **Add**, select **Nothing watched** and confirm **Add to library**.

After watching episode one, open **Library**, select **All anime** and choose **Spines**. Select **Watch S01E01** beside the title. Refresh and verify the mark in **Episode guide**. With both air dates in the past, expect episode two in **Up Next**. If the button is missing, shows another episode or the air date is unknown, [check the episode guide](self-host.md#check-your-first-watch) before marking anything.

If **Search** says **No shows found**, try another spelling or title. If the catalog is unavailable, check the token and both outbound connections, then choose **Retry search**.

### Optional integrations

Check [variables and secrets](self-host.md#optional-connections) for AniList, MyAnimeList, Wikidata, paid AI and R2. [Paid shortcut setup](self-host.md#provider-costs) can incur charges even with Discover off. To change settings, repeat the image check, edit and recreate steps above.

Configure [My shortcuts](using-celbound.md#my-shortcuts) in Settings. No key or container restart is required for ordinary shortcuts. Opening Where to watch checks saved sites automatically by default. Disable **Look up shortcuts automatically** in Settings and save to make lookups manual. Shortcut diagnostics require separate opt-in.

**Before enabling R2**, set `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` together. Use the S3 endpoint without a bucket suffix, a new empty private bucket and a bucket-scoped Object Read & Write key. Never share a bucket between installations. A partial configuration prevents startup. Keep the default start command. If the local database is missing, Litestream attempts to restore from this bucket before launching Celbound. Keep all four settings out of isolated restore tests and verify replication independently of the health check. Keep a tested local checkpoint. Read [R2 recovery limits](recovery.md#r2-recovery-limits) before relying on the replica.

Leave private measurement and evaluation options unset on a normal installation.

## Check and restart

In a new shell, [select the Compose file](#select-the-compose-file) and restore your installation settings. Run `docker compose ps` and open [the health check](http://localhost:3000/health). Use the port you selected. Expect a healthy container and JSON with `status` set to `ok`. From RC10 onward the default production image reports the tag embedded in the source. A nonempty [`APP_VERSION`](self-host.md#version-labels) overrides it. Check the version against the intended release. Record the source ID, installation label and matching image ID with your [backup](recovery.md#save-a-checkpoint). Check your actual progress after sign-in too.

Use `docker compose stop` to pause and `docker compose start` to resume. To start or update the service using a local image, run `docker compose up --detach --wait --no-build --pull never`. Compose can reuse an unchanged container. It skips image builds and downloads. Configured catalog and backup services can still connect at startup. The named volume survives replacement. Removing that volume erases the library. Follow [backup, recovery and upgrades](recovery.md) before changing releases.

- **Missing configuration or invalid hash** — Check the absolute path, file permissions and Compose version. Use `docker compose config --quiet` to check the Compose file without displaying credentials. This check can pass with missing or invalid sign-in values or an incomplete R2 configuration. Check the startup error for the affected settings. Preserve every literal `$` in the generated hash.
- **Port in use** — For a failed first launch, [resume with the existing credential pair](#resume-an-interrupted-first-install). For an existing installation, export a free `CELBOUND_PORT`, run `docker compose up --detach --wait --no-build --pull never celbound` and use the selected port in both links.
- **Cannot unlock** — Use the passphrase file belonging to this instance, allow cookies and use the same hostname throughout. After repeated mistakes, wait for the retry interval. For a lost passphrase, [generate credentials only](#generate-credentials-only) and follow the existing-library instructions.
- **Unexpectedly empty library** — Stop and check the project name and volume before writing. A different project gets its own volume. Keep logs private when diagnosing startup with `docker compose logs --tail 50 celbound`.

## Upgrade an existing library

1. Choose the exact release and read its migration notes on [GitHub Releases](https://github.com/sagy101/celbound/releases). This works from RC9 and earlier. From RC10, [Settings → Updates](using-celbound.md#updates) can also show new releases. [Verify the source](self-host.md#unpack-the-source) in a new directory. Keep the original release and private settings.
2. Finish edits. From the original release, [confirm the image](#check-the-installed-image), record a recent watch mark, then [stop the service, save a checkpoint and keep the old image](recovery.md#save-a-checkpoint). Verify the backup before proceeding.
3. With the old writer stopped, enter the new release directory, [select the Compose file](#select-the-compose-file) and restore the same project name, port and private file. Check the existing volume. If you set `APP_VERSION`, update it or remove the override before rebuilding. Follow [Upgrade or troubleshoot](recovery.md#upgrade-or-troubleshoot) to build and start. Never run first install over a library.
4. [Check health](#check-and-restart), the release label and the known mark. Reload open tabs, restart the service and verify progress again. If any check fails, stop edits and the new writer. Recover the pre-upgrade checkpoint with its matching image in a new project. An older build may be unable to read a migrated database.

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
