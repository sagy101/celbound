# Host your own Celbound library

## Quick start

Choose one host for your library. Your phone and laptop connect to the same server. Run one instance with a persistent SQLite volume at `/data`.

| Host                         | What you need                                                                                            | How you connect                                                                                 |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [Docker Compose](compose.md) | A computer with a local Docker engine, BuildKit enabled and Compose 2.30 or newer                        | Localhost on that computer. For a phone, add a trusted HTTPS proxy and private access controls. |
| [Railway](railway.md)        | A Railway account and budget. Manual setup uses the Railway CLI. The alpha installer uses Git and pnpm.  | Railway provides an HTTPS domain. The installer can create the service and volume.              |

Both routes build from source. Use Bash and Node.js 24.24.0 on your computer. The first build downloads dependencies. Review [monthly costs](#provider-costs) before deploying.

To add shows, get your own [TMDB API Read Access Token](#connect-the-catalog) and allow the server to reach the anime ID map on GitHub. You can unlock an empty library without catalog accounts.

- **Recommended for your library.** Choose [Compose](compose.md) or [manual Railway setup](railway.md#manual-install). [Unpack the source](#unpack-the-source) and record its identity before building or uploading.
- **[Guided Railway setup](railway.md#guided-install) (alpha).** Try it on a disposable project from a verified Git tag. The installer still needs a full live installation and R2 restore test.
- **Existing library.** Review [backups and recovery](#backups-and-recovery) before an upgrade.

**Other Docker hosts are untested.** The first-install script supports Compose only. On another host, use the [local credential helper](railway.md#set-up-sign-in) to generate a fresh sign-in pair. Keep the default start command, persistent `/data` and one writer. Use a trusted HTTPS proxy forwarding to the container’s HTTP port 3000. Preserve the public host and request origin.

## Unpack the source

Choose a version on [Releases](https://github.com/sagy101/celbound/releases). Keep the source ID below for recovery. Use the publisher’s version as your installation label if supplied. Otherwise, use the source ID.

**Downloaded archive.** Download the source archive for that version. In the download directory, run this command with your archive’s filename.

```sh
sha256sum source.tar
```

The source ID is the full 64-character hexadecimal digest. Copy only those characters. Compare it with the separately supplied digest for that archive when available. **Stop on a mismatch.** A local digest alone cannot authenticate the publisher. The included `SHA256SUMS` covers third-party notices and licenses only. Keep the original archive and extract it into a new empty directory, including hidden files.

**Git clone.** In a clean clone of [sagy101/celbound](https://github.com/sagy101/celbound), check out that version’s tag. Compare the complete commit ID from `git rev-parse --verify HEAD` with the commit linked from the published release. **Stop if they differ.** For Compose or manual Railway setup, run this in Bash at the clone’s root. It exports only committed files, excluding local edits and untracked files.

```bash
(
  set -eo pipefail
  commit="$(git rev-parse --verify 'HEAD^{commit}')"
  release="$(mktemp -d "$HOME/celbound.XXXXXXXX")"
  git archive --format=tar "$commit" | tar -xf - -C "$release"
  printf '%s\n' "$commit" "$release"
)
```

Stop on any error. The first line is your source ID, the full commit hash. The second is the clean release directory. Use that directory for builds and uploads.

**Both paths.** Open the clean release folder containing `compose.yaml` and `Dockerfile`. Keep credentials outside the release and all Git repositories. Both setup tools reject a private file if its directory or any parent contains a `.git` entry or a `Dockerfile`. If refused, choose a fresh private directory outside those trees and follow the recovery instructions for your host.

Continue with **[Docker Compose](compose.md)** or **[manual Railway setup](railway.md#manual-install)**. For an existing library, use the [upgrade and recovery instructions](#backups-and-recovery) before changing releases.

## Connect the catalog

Check that you have permission to use [The Movie Database (TMDB)](https://developer.themoviedb.org/docs/faq) and the [anime-lists ID map](https://github.com/Fribb/anime-lists). Allow outbound HTTPS from the server to `api.themoviedb.org` and `raw.githubusercontent.com`. A valid token alone cannot verify a show if the map is unavailable. Titles without a verified match may be missing.

In your TMDB account settings, open **API** and request access if needed. Once approved, copy the [API Read Access Token](https://developer.themoviedb.org/docs/authentication-application). Skip the separate **API Key**. Use the token alone for `TMDB_API_TOKEN`, without quotes or `Bearer`. Before editing settings, follow the instructions for [Compose](compose.md#check-the-installed-image) or [Railway](railway.md#save-a-first-episode).

### Check your first watch

1. In **Search**, type at least two characters. Choose a show whose first two regular episodes have past air dates. Check the year, choose **Add**, select **Nothing watched** and confirm **Add to library**.
2. After watching episode one on your service, open **Library → All anime → Spines**. Select **Watch S01E01** beside the title. If it’s missing or shows a different number, open **Episode guide → Season 1** and use **Mark S01E01 watched** beside episode **01**.
3. Refresh and check that **01** is still marked. Look for episode two in **Up Next**. The [viewer guide](using-celbound.md) covers starting mid-series and undoing a mark.

If episode 1 is missing, leave the other episodes unchanged and try another title. With **Air date TBA**, verify the mark in **Episode guide**. With only that mark the show stays in **Plan to watch** and out of **Up Next**.

If **Search** says **No shows found**, try another spelling or title. If the catalog is unavailable, check the token and both outbound connections, then select **Retry search**. Use the **Settings** gear beside **Search** for viewing preferences and Discover privacy. Keys stay on the server.

## Variables and secrets

Use the generated `instance.env` for Compose or **Service → Variables** for Railway. `.env.example` is a development reference. Enter values literally, including every dollar sign in the hash. Never source a generated file in a shell. Keep private files out of Git and builds, and save a secure recovery copy before sealing secrets. Never set the sign-in passphrase as an environment variable. Celbound needs no streaming passwords or GitHub deployment token to run.

### Sign-in, storage and catalog

| Purpose               | Names                                                   | Value                                                                                                                                 |
| --------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Required sign-in pair | `APP_PASSPHRASE_HASH`, `SESSION_SECRET`                 | **Private.** Generate a fresh pair per install. Compose first install does this for you. Railway uses the local credential helper.    |
| Container             | `DATA_DIR`, `PORT`                                      | Compose supplies `/data` and `3000`. Set both on Railway and mount the volume at `/data`.                                             |
| Release               | `APP_VERSION`                                           | Set the label on each manual upload. The alpha installer uses the verified tag. See [version labels](#version-labels).                |
| Compose shell only    | `CELBOUND_ENV`, `COMPOSE_PROJECT_NAME`, `CELBOUND_PORT` | Absolute path to the private file, unique project name and unused host port. The default example uses `celbound` and `3000`.          |
| Required to add shows | `TMDB_API_TOKEN`                                        | **Private.** Your TMDB read token enables remote search, adding shows and metadata updates. The anime ID map needs no key.            |

### Optional connections

Leave unused settings out. Check each provider’s terms, [what data you share](architecture.md#privacy) and [what it costs](#provider-costs) first.

| Purpose                                                       | Names                                      | When to use                                                                                                                                                                                |
| ------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Discover and airtimes                                         | `ANILIST_ENABLED`                          | Off by default. Use `ANILIST_ENABLED=1` only with permission to use AniList. Discover also needs the anime ID map. With TMDB and AniList enabled, Up Next may prefetch public season data. |
| [Release scores](using-celbound.md#scores-and-content-labels) | `MAL_CLIENT_ID`                            | With AniList enabled, supply your MyAnimeList app’s client ID alone. Check a visible Discover card, story and saved season.                                                                |
| Paid ranking and setup help                                   | `Claude_API_KEY`                           | **Private.** Use an Anthropic key with this exact variable capitalization. Omit for local ranking.                                                                                         |
| [Direct series links](wikidata.md)                            | `WIKIDATA_CONTACT_URL`                     | With TMDB connected, supply a public HTTPS project contact page. Celbound shares that address with Wikidata. Without it, regional guides and supported searches remain available.          |
| R2 destination                                                | `R2_ENDPOINT`, `R2_BUCKET`                 | Cloudflare R2 S3 endpoint without a bucket suffix and a dedicated empty private bucket for this installation.                                                                              |
| R2 credentials                                                | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | **Private.** Use a bucket-scoped Object Read & Write key.                                                                                                                                  |

Set **all four R2 values together** or leave them all unset. A partial set prevents startup. The default command attempts a restore from that bucket if the local database is missing. **Never start a second instance against that bucket to test recovery.** Read the [R2 recovery limits](recovery.md#r2-recovery-limits) and keep a separately tested backup.

[My shortcuts](using-celbound.md#my-shortcuts) needs no key or restart. Opening **Where to watch** checks saved sites automatically by default. Disable **Look up shortcuts automatically** in Settings and save to check manually.

[Recommendation research](recommendation-research.md) requires owner opt-in under **Settings → Recommendation research**. Shortcut diagnostics require separate consent. Leave private measurement and evaluation options unset. Old measurement and pilot variables no longer start recording.

[Private inbox](./inbox.md) delivery is optional. Leave `VITE_FEEDBACK_ORIGIN` unset for local previews and downloads only. To offer sending, set it when building the web client. Choose a host you trust with the reports, logs and snapshots. Use the inbox’s HTTPS origin with a lowercase public hostname and no port, path, trailing slash or query. The value is public, so keep credentials out of it. Changing it requires a rebuild.

## Provider costs

**Monthly examples in USD, 22 December 2026.** These are illustrative inputs before taxes. Check actual usage, plan limits and current rates before enabling a service.

| Service                                                                                 | Example          | Assumptions and calculation                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing computer                                                                       | $0 extra hosting | You already have the hardware and connection. Excludes electricity, internet, backup media and any HTTPS or domain costs.                                                                                                                                                                                                                                        |
| [Railway Hobby](https://docs.railway.com/pricing/plans)                                 | $6.20            | One service for a month in an otherwise empty workspace. Average 0.5 GB RAM × $10 + 0.05 vCPU × $20 + 1 GB volume × $0.15 + 1 GB outbound × $0.05. The $5 minimum includes the first $5 of usage. [Snapshot storage](https://docs.railway.com/volumes/backups) adds usage at the volume rate. [Check availability](railway.md#protect-the-library) on your plan. |
| [TMDB](https://developer.themoviedb.org/docs/faq)                                       | $0               | Assumes permitted noncommercial use with attribution. The anime ID map is a public download.                                                                                                                                                                                                                                                                     |
| [Cloudflare R2 Standard](https://developers.cloudflare.com/r2/pricing/) · optional      | $0               | Assume 1 GB-month, 10,000 Class A and 100,000 Class B requests. Stay within the account’s free 10 GB-month, 1 million Class A and 10 million Class B requests. Storage and operations above those allowances cost extra.                                                                                                                                         |
| [Claude Haiku 5.5](https://platform.claude.com/docs/en/about-claude/pricing) · optional | $0.015           | Assume uncached prompts of at most 100,000 tokens each. Monthly total of 100,000 input tokens × $0.10 per million + 10,000 output tokens × $0.50 per million. With the key omitted, Celbound makes no paid AI requests.                                                                                                                                          |

**Discover ranking.** When Discover is enabled, your server ranks picks locally by default. Setting `Claude_API_KEY` allows paid ranking requests to Anthropic. For seasonal picks, each library gets at most one Claude ranking attempt per hour across all devices. Failed attempts count. Another visit can reuse the last successful order even after a restart or an hour away. New releases, changes in taste, updated catalog data or a new ranking configuration can justify a fresh request. Titles you add or dismiss leave the eligible pool immediately. The requests include weighted preferences, candidate traits and a numeric quality signal. These inputs can reveal your tastes. Leave the key unset unless you have permission to send that data and have reviewed spending limits.

**Shortcut setup.** The same key can enable **Try paid AI** when a site has several possible search forms, even with Discover off. Each tap can make one Claude Haiku 5.5 request at high effort, charged separately from the ranking cooldown. Celbound sends Anthropic only predefined form hints and numbered choices. Site names, URLs, page text and viewing history stay out of this request. Ordinary shortcut setup and episode matching run without AI.

## Version labels

A nonempty `APP_VERSION` overrides the default, including a value supplied when building the Docker image. From RC10 onward, a production build with an empty or unset value reports the release tag embedded in the source. Outside production it falls back to the package version (`0.0.0`). Set a distinct label for modified builds. A label alone cannot verify the code or the database.

From RC10, open [Settings → Updates](using-celbound.md#updates) to review new releases. Checks never install code. For RC9 and earlier or a custom label such as `dev` or a commit ID, compare versions on [GitHub Releases](https://github.com/sagy101/celbound/releases). After upgrading, finish edits, reload older tabs and compare **Loaded version** with the server’s `/health` version and your release record.

## Backups and recovery

Keep a tested backup before upgrading with [Compose](compose.md#upgrade-an-existing-library) or [Railway](railway.md#upgrade-an-existing-library). If you collect signals, read [upgrading a research library](recommendation-research.md#upgrading-a-research-library) before rolling back.

**Railway.** See [Protect the library](railway.md#protect-the-library) for snapshot availability by plan, upgrades and restore. Lost your passphrase? Follow [If startup fails](railway.md#if-startup-fails) to replace both sign-in values together.

**Compose only.** Keep one writer per library and preserve the SQLite volume. Before upgrading, [prepare your shell](compose.md#select-the-compose-file), stop the Compose service and save a backup outside the project. Keep its checksum, credentials and matching image separately.

[Practice recovery](recovery.md) on an empty volume with providers and replication off. For an isolated restore, block external traffic from both the browser and server while keeping the local app reachable. Compare the restored library with your notes from backup, including any known watch mark. If you started with an empty library, repeat the drill after recording progress.

Lost your passphrase? If the library is intact, use **Generate credentials only** in the [Compose guide](compose.md#generate-credentials-only). Restoring an older backup could lose recent progress.
