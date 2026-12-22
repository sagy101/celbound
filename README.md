![Celbound. A cat in a red scarf holds an open book above the rooftops.](./docs/media/banner.svg)

# Celbound

**One watch list across streaming services.** Celbound is a self-hosted anime tracker for one viewer. Mark an episode on your phone after the credits roll. Open your laptop the next evening and see what’s ready to watch, even if the next season moved to another service.

[Quick start](#quick-start) · [Variables and secrets](#variables-and-secrets) · [How it works](#how-it-works) · [Catalog setup](#connect-the-catalog) · [First episode](#from-your-first-pick-to-the-next-episode) · [My shortcuts](#my-shortcuts) · [Privacy](#privacy) · [Costs](#provider-costs) · [Recovery](#backups-and-recovery) · [License](#license-and-notices)

## Choose where to run it

| Host                                 | Setup                                                                                                                                                                                     |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Local Docker Compose](#quick-start) | Run the first-install script. It supports Compose only and binds to localhost.                                                                                                            |
| [Railway](./docs/railway.md)         | Guided setup with an HTTPS domain and a persistent volume. Hosting costs apply.                                                                                                           |
| Other Docker hosts                   | Use the generated sign-in pair, one writer, the default start command, persistent `/data` and a trusted HTTPS proxy forwarding to the container’s HTTP port 3000. This route is untested. |

An off-site copy in a private Cloudflare R2 bucket is optional for both Compose and Railway. Use a separate, empty bucket for each installation. Storage and requests may cost extra.

## Your week in anime

**What can I watch tonight?** In this fictional library, you’ve seen six episodes of _Rooftop Post_. **Up Next** has episode 7, _The Wind Letter_, waiting for you. Watch it on your usual service, then check it off here. Celbound doesn’t play episodes or read your streaming accounts.

[![Up Next offers checkmarks for Rooftop Post episode 7, The Wind Letter, and Beacon Blue episode 3, A Second Light. Three episodes air in the next seven days.](./docs/media/queue.png)](./docs/media/queue.png)

**When does the next one air?** Episode 8 lands on Thursday. In **Calendar**, open **Week** and choose a date with an episode count to see what’s airing. Days without episodes show a dash and Tab skips them. Switch to **Month** to plan ahead or choose **Today** to return.

[![Calendar for December 14–20 highlights Wednesday. Kite Club episode 5 airs Wednesday, Rooftop Post episode 8 Thursday and Beacon Blue episode 4 Saturday.](./docs/media/weekly.png)](./docs/media/weekly.png)

**What should I try next?** With Discover enabled, open **For You** for up to three pages of six seasonal picks. Tap an illustrated bookmark to explore a category such as Isekai, Mystery or Sports, including titles beyond For You. Swipe the artwork or use the arrows to turn pages. The same edition travels with you through these pages without another model request. Upcoming releases and older series have their own sections.

## How it works

You can open the same library in a desktop browser, an Android browser or the web app installed on Android. Each needs a connection to your Celbound server. One Celbound instance writes to a SQLite database on a persistent volume. Replace the container and your watch history stays on the volume.

```mermaid
flowchart LR
    desktop["Desktop browser"]
    android["Android browser<br/>or installed web app"]
    desktop --> app
    android -->|HTTPS| app
    app["Celbound server<br/>Scheduled refresh"]
    app --> library[("SQLite volume<br/>/data")]
    app --> catalog["TMDB + anime-lists<br/>Search and add shows"]
    app -.-> picks["AniList<br/>Discover and airtimes"]
    app -.-> scores["MyAnimeList<br/>Release scores"]
    app -.-> ranking["Claude<br/>Paid ranking"]
    app -.-> links["Wikidata<br/>Direct series links"]
    library -.->|Litestream| backup["Private R2 backup"]
    classDef local fill:#F3D459,stroke:#352817,color:#201B13
    classDef service fill:#FDF6E3,stroke:#725F46,color:#201B13
    classDef device fill:#A8DDE4,stroke:#17535F,color:#201B13
    class app,library local
    class catalog,picks,scores,ranking,links,backup service
    class desktop,android device
```

You can sign in without any provider accounts. **Adding shows requires TMDB and the anime ID map.** With TMDB connected, Celbound checks for updates on startup and hourly. Ongoing shows are due for a refresh after a day. Ended or canceled shows are due after a week.

The dotted lines show optional connections. Discover uses AniList and the anime ID map for picks and airtimes. Ranking runs locally unless you enable paid ranking with Claude. Celbound can also look up scores on MyAnimeList and use Wikidata IDs to build direct series links.

For offsite backups, Litestream copies SQLite changes to a private R2 bucket. You can also [back up locally](./docs/recovery.md). See [Privacy](#privacy) for browser connections.

## Quick start

**Celbound ships as source.** For a local installation, use Bash, Node.js 24.24.0 and Docker with BuildKit enabled and Compose 2.30 or newer. The first build downloads dependencies and creates a local image. For hosted setup, follow the [Railway guide](./docs/railway.md) after unpacking.

### Unpack the source

Choose a version on [Releases](https://github.com/sagy101/celbound/releases). Keep the source ID below for recovery. Use the publisher’s version as your installation label if supplied. Otherwise, use the source ID.

**Downloaded archive.** Download the source archive for that version. In the download directory, run this command with your archive’s filename.

```sh
sha256sum source.tar
```

The source ID is the full 64-character digest. Compare it with the separately supplied digest for that archive when available. **Stop on a mismatch.** A local digest alone cannot authenticate the publisher. The included `SHA256SUMS` covers third-party notices and licenses only. Keep the original archive and extract it into a new empty directory, including hidden files.

**Git clone.** In a clone of [sagy101/celbound](https://github.com/sagy101/celbound), check out that version’s tag. From the clone’s root, run this in Bash to export only committed files, excluding local edits and untracked files.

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

**Both paths.** Open the release folder containing `compose.yaml` and `Dockerfile`. On Railway, set `APP_VERSION` to your installation label. For Compose, save the source ID, label and matching image ID with your [first backup](./docs/recovery.md). The default local build reports `dev` at `/health` and `package.json` uses `0.0.0`.

Keep credentials outside the release and all Git repositories. For both Compose and Railway, setup rejects a private file if its directory or any parent contains a `.git` entry or a `Dockerfile`. If refused, choose a fresh private directory outside those trees and follow the recovery steps for your installation.

### Prepare your shell

In each new Bash session, open the project folder on your Docker host. Run these two lines before any Compose command so another project’s settings don’t change the file or volume names.

```sh
unset COMPOSE_COMPATIBILITY COMPOSE_ENV_FILES
export COMPOSE_FILE=compose.yaml COMPOSE_DISABLE_ENV_FILE=1
```

Already installed? Restore your original `COMPOSE_PROJECT_NAME`, `CELBOUND_ENV` and `CELBOUND_PORT` settings. Follow the [Compose guide](./docs/compose.md) to restart or resume an interrupted install.

### Start a new library

Run only one installer at a time per project. Check for a previous installation first.

```sh
docker compose ls -a
docker volume ls --format '{{.Name}}'
```

**Stop if you see `celbound` or `celbound_data`.** Docker can keep a library after its project disappears. For a separate installation, [choose a fresh project, port and private file](./docs/compose.md). Check that the new name and its `_data` volume are both unused.

For a new default installation, make sure port 3000 and the private file path are free. Run these commands once. Stop on any error and [check what setup created](./docs/compose.md) before retrying.

```sh
export COMPOSE_PROJECT_NAME=celbound CELBOUND_PORT=3000
export CELBOUND_ENV="$HOME/.config/celbound/instance.env"
bash scripts/first-install.sh
```

Setup checks for existing data, prints the path to a passphrase file and starts the app. Save the passphrase in a password manager. Keep both files private. Never source `instance.env` in a shell.

Open **localhost on port 3000** on this computer. Enter the passphrase and choose **Unlock**. Check that **Library** is empty before making changes. **Start your library** in Up Next and **Picks are off** in Discover are expected.

To use your phone, set up [private HTTPS access](./docs/compose.md) and open the server’s HTTPS address in the Android browser. The default local port accepts connections only from the Docker host.

In Discover, look below **Browse Library** for **Credits**. You can read the provider credits without enabling AniList or connecting TMDB.

## Variables and secrets

**To sign in, generate the two private values below. To add your first show, bring a TMDB read token.** The anime ID map also needs network access and uses no key. Leave optional services unset until you need them.

For [Compose](./docs/compose.md), keep app settings in the private `instance.env` file. For [Railway](./docs/railway.md), enter them separately under **Service → Variables**. Preserve literal dollar signs in the hash. Keep a secure recovery copy before sealing secrets. Never put the sign-in passphrase in an environment variable or include private files in Git or a build.

| Use                             | Exact names                                             | What to supply                                                                                                                                                        |
| ------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in · required              | `APP_PASSPHRASE_HASH`, `SESSION_SECRET`                 | **Private.** Compose first install generates both. For Railway, run the guide’s local credential helper and copy both values. Use a fresh pair for each installation. |
| Container                       | `DATA_DIR`, `PORT`                                      | Compose supplies `/data` and `3000`. Set the same values on Railway and attach persistent storage at `/data`.                                                         |
| Release label                   | `APP_VERSION`                                           | On Railway, use the recorded version or installation label. Local builds default to `dev`.                                                                            |
| Compose shell only              | `CELBOUND_ENV`, `COMPOSE_PROJECT_NAME`, `CELBOUND_PORT` | Use an absolute path to your private file, a unique project name and an unused host port. Quick start uses `celbound` and `3000`.                                     |
| Catalog · required to add shows | `TMDB_API_TOKEN`                                        | **Private.** Use the TMDB API Read Access Token from your account. See [catalog setup](#connect-the-catalog).                                                         |
| Discover and airing times       | `ANILIST_ENABLED`                                       | Optional. Set to `1` only after confirming permission to use AniList. Discover also needs access to the anime ID map on `raw.githubusercontent.com`.                  |
| Community scores                | `MAL_CLIENT_ID`                                         | Optional. With AniList enabled, add your MyAnimeList app’s client ID for [release scores](#scores-and-content-labels). No client secret is needed.                    |
| Paid ranking and setup help     | `Claude_API_KEY`                                        | **Private.** Optional Anthropic key for Discover ranking and [paid setup help](#provider-costs). Match the capitalization exactly. Omit for local ranking.            |
| Direct series links             | `WIKIDATA_CONTACT_URL`                                  | Optional. With TMDB connected, supply a public HTTPS contact page for your project. Celbound shares this URL with Wikidata.                                           |
| R2 backup destination           | `R2_ENDPOINT`, `R2_BUCKET`                              | Optional. Use the Cloudflare R2 S3 endpoint without a bucket suffix and the name of a dedicated empty private bucket.                                                 |
| R2 backup credentials           | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`              | **Private.** Create a bucket-scoped R2 key with Object Read & Write access.                                                                                           |
| Recommendation research         | **Settings → Recommendation research**                  | Off unless the owner opts in. The old measurement and pilot environment variables no longer start recording.                                                          |

Use the generated settings file. `.env.example` is a development reference. Up Next may prefetch public season data when the catalog and AniList are enabled.

Set **all four R2 values together** or leave all four unset. A partial set prevents startup. When the local database is missing, the default startup command attempts to restore from the configured bucket. Use a separate bucket for each installation. **Never start a second instance against the same bucket to test recovery.** Read [R2 recovery limits](./docs/recovery.md#r2-recovery-limits) and keep a separately tested backup. Celbound needs no streaming account passwords or GitHub deployment token to run.

## Connect the catalog

1. **Check permissions.** Review the [catalog sources](./docs/compose.md) and their terms. To add a show, Celbound needs The Movie Database (TMDB) and the `anime-lists` map on GitHub. Some titles have no verified match and won’t appear. You can leave the other integrations off.
2. **Get the TMDB read token.** Sign in to TMDB and open the API section of your account settings. Request API access if needed. Once approved, copy **API Read Access Token**. Skip the separate **API Key**.

**Railway.** Follow [Save a first episode](./docs/railway.md#save-a-first-episode) to set the token in the service variables and deploy the change.

**Compose only.** In the [prepared shell](#prepare-your-shell), [check the installed image](./docs/compose.md#check-the-installed-image) before editing settings. Open the private `instance.env` file named by `CELBOUND_ENV` in a text editor. On a new line, type `TMDB_API_TOKEN=` and paste the token immediately after the equals sign. Omit quotes and the word `Bearer`. Save the file.

In the same shell, run `docker compose up --detach --force-recreate --wait --no-build --pull never celbound`. Check health, sign in and verify your library before trying **Search**.

If **Search** says **No shows found**, try another spelling or title. If the catalog is unavailable, check your connection and the settings for [Compose](./docs/compose.md) or [Railway](./docs/railway.md#save-a-first-episode). Then choose **Retry search**.

Use the **Settings** gear beside **Search** for viewing preferences and Discover privacy. Keys stay in the server configuration.

To see which release this tab loaded, open **Settings** and look for **Loaded version** at the bottom. After an upgrade, finish any edits and reload the tab to refresh the label.

If you collect signals, see [upgrading a research library](./docs/recommendation-research.md#upgrading-a-research-library) before rolling back to an older release.

## From your first pick to the next episode

1. **Find a show.** In **Search**, type at least two characters. Check the year. For this example, pick a series whose first two regular episodes have past air dates. If you’ve already started a series, choose one with an aired episode left to watch.
2. **Add it.** In the preview, choose **Add to library**. Under **Watched up to**, choose your starting point, then confirm **Add to library**.
   - **Starting fresh?** Choose **Nothing watched** to save the show in **Plan to watch**.
   - **Watched without gaps?** Choose **Through an episode** and select the **Season** and **Episode**. This marks every regular episode through that point, including earlier seasons. You can’t undo those initial marks as a group. Skip to step 4.
   - **Skipped episodes?** Choose **Nothing watched**. After adding the show, open its **Episode guide** and mark only the episodes you’ve seen. Skip to step 4.
3. **Mark your first watch.** After watching episode one on your usual service, open **Library**. Set **Show status** to **All anime**. In **Library layout**, choose **Spines** (the icon with two stacked rows beside the grid). Select **Watch S01E01** beside the title. Or select the checkmark on the show page only if **Next episode** shows **S01E01**. Both record progress without playing video. Use **Undo** to reverse a single mark.
4. **Check Up Next.** For a series marked **Watching**, the queue shows the next unwatched regular episode with an air date of today or earlier. Check it off after watching. If you’re caught up, there’s no episode ready for that show. Specials stay in the show’s episode guide.

If the watch button is missing or shows another episode, open the show’s **Episode guide**. Under **Season 1**, use the checkmark for episode **01** (**Mark S01E01 watched**).

- If episode 1 isn’t listed, leave the other episodes unchanged and try another title.
- If episode 1 says **Air date TBA**, verify the checkmark there. With only that mark, the show stays in **Plan to watch** and out of the **Up Next** queue.

With [Discover enabled](#privacy), you can browse seasonal picks. Once TMDB is connected, open a cover and choose **Plan series** to save it.

## Scores and content labels

With AniList enabled, check a Discover card, open a Discover or Search story or select a season on a saved show. With **MyAnimeList (MAL)** connected, Celbound prefers its verified release score out of 10 and shows the vote count. Select the score to open its source. If Celbound can’t verify a rating, it shows a labeled AniList percentage when available or **Rating unavailable**. A season split across multiple releases can lack a single reliable score.

Swipe the category bookmarks to browse Discover. When the row is too wide, tap the grid at its right edge to open **All categories**. Pick a category from the illustrated index or choose the current one to keep your place.

**For You** and all 13 categories stay in the index. If a category has fewer than two picks, Celbound looks for more matches in this season’s eligible titles, then in the archive. These additions use local ranking. Earlier releases appear under **From earlier seasons**. The same anime can fit more than one category. A category can still have just one pick or an illustrated empty page if nothing else qualifies.

**Ecchi** uses the catalog genre or tag. Discover still excludes adult listings. Separately, **18+ · Nudity** on a Discover card, story or saved season is Celbound’s advisory based on an explicit, spoiler-free catalog tag. It carries no official age classification. A missing warning doesn’t rule out nudity.

## My shortcuts

Missing a service in **Where to watch**? Add up to 12 personal links. They stay available when you change countries or regional listings are empty. Using a shortcut neither confirms availability nor marks an episode watched.

1. Open **Settings → My shortcuts → Add service**. Enter the public HTTPS homepage without a path or sign-in details. Choose **Check site** to look for a name, icon and search box, or **Set up manually** to skip that request.
2. Check the name and icon. To add a search manually, look up `CelboundTest` on the site and paste the public results address into **Search URL**. Use a link on the same host with the search term in a query field such as `?q=CelboundTest`. Never paste a private link. Celbound keeps the search field and drops other query parameters. Leave it blank to keep a site-specific Google search.
3. If the search accepts codes like `S01E07`, select **Include season and episode in search terms**. Check a detected or manual search with **Test search** in a new tab. Choose **Apply shortcut**, then **Save changes**. Return to this list to edit, reorder or remove a shortcut.
4. **Look up shortcuts automatically** is on for new and existing shortcuts. Opening **Where to watch** can share the title and episode details with saved sites before you tap a link. To control each request, turn this off in Settings and **Save changes**. Then choose **Find** on a service to check it.

**Find an episode.** Celbound looks for the next unwatched aired episode or the episode you selected. It can try the original series name in your library. Without a clear episode target it looks for the series. Cancel a lookup while its ticket prints, or wait for the best available action. Nothing opens until you choose it.

- **S01E07** opens the confirmed episode page. Celbound checks the season and follows published links. Where a site demonstrates its episode selector, Celbound can change the number and verify the result, retaining supported subtitle or dub options. Playback still depends on location and subscription.
- **Series** opens a confirmed title when the episode cannot be verified. Some sites list the original alongside a numbered second season. In that case, Celbound checks for a distinctive episode title and matching number in both the episode list and destination before offering a first-season link.
- **Search** uses your saved search. **Google** searches within the site if it has no supported search URL. Google only receives this search when you open it. Even without a search URL, Celbound can check a featured title on the homepage when your library has one regular season and the site confirms its catalogue ID.

**Check the numbers before opening a link.** A direct episode match needs the series, season and episode number. If the numbering differs, a distinctive episode title can suggest a link for you to review. Celbound ignores common numbering prefixes and punctuation when comparing names. It discounts short names, common labels like _Pilot_ and names repeated in the saved guide. It can show up to three choices, a series link or a search instead of guessing.

No new environment variable is required. Automatic checks need public DNS and outbound HTTPS from your server. They stay on the same host and read public pages without signing in or running site scripts. If the site requires a login, redirects elsewhere or uses an unsupported search form, use the search action or visit the site directly.

## Privacy

Your library and watch history live in SQLite on your server. Keep backups private and use a trusted browser. Sessions can last 90 days. To sign out on a shared device, clear this site’s data.

- **Catalogs.** With TMDB connected, Search can send text to TMDB as you type, even when you’re looking for a saved show. TMDB also receives show IDs during metadata updates. The server downloads the anime ID map from GitHub.
- **Artwork.** Even without a TMDB token, your browser can request posters, backdrops and episode stills for saved shows from `image.tmdb.org`. When Discover is enabled, your browser can also load covers and banners directly from image hosts specified by AniList. External image requests can reveal the show or episode.
- **Discover.** Discover is off by default. Check that AniList permits your use of a tracker before setting `ANILIST_ENABLED=1` for seasonal picks, archive suggestions and new airtime lookups. AniList can receive release IDs for shows you’ve watched, their sequels and seasons you open in Library. Calendar still shows regular air dates with Discover off.
- **Scores.** With `MAL_CLIENT_ID`, visible Discover cards, opened Discover and Search stories and saved seasons can send release IDs to MyAnimeList. Scrolling a card into view can trigger a lookup even with research off. A recent verified Discover score can influence [later recommendations](./docs/recommendation-research.md#how-scores-affect-picks).
- **[Recommendation research](./docs/recommendation-research.md)** starts off on new installations and upgrades from versions without research. Existing research choices carry forward. You can choose to save recommendation history and viewing changes for 90 or 180 days. Archive views, navigation and media actions, provider details and shortcut diagnostics each require a separate choice. Stop collection or erase its records in Settings. Normal watch history and votes remain available. Detached exports and backups have their own lifetimes.
- **Location.** With TMDB connected, choose **Settings → Viewing country** and **Save changes** to skip location access. If you choose **Use my location**, Celbound estimates your country on this device and discards the coordinates. It reuses the country code for up to 24 hours. After that, the code and timestamp can remain in browser storage until the next check. TMDB receives the country code for service lists.
- **Viewing.** JustWatch listings via TMDB can point to a series without confirming a particular episode. Choosing to play a trailer connects to YouTube. Watch progress is independent of streaming accounts.
- **Links.** For [direct series links](./docs/wikidata.md), configure TMDB and set `WIKIDATA_CONTACT_URL` to a public HTTPS contact page for your project. The server sends Wikidata that address and a series identifier. Leave it unset to skip Wikidata requests. Guides and supported searches remain available. Following a **Search Google** link shares the title and service domain with Google. Episode searches also include the season and episode numbers.
- **Personal shortcuts.** Your server stores names, addresses, search templates and icons in the library database. They travel with your backups and stay out of research exports. Automatic lookups are on by default for saved shortcuts. Opening Where to watch can send show and episode details to those sites, which can also see your server’s IP address. You can disable this in Settings. Optional research about match results starts off and requires a separate decision. Even a title-only search can lead the server to request specific episode pages. Testing a search or opening a link connects your browser directly to the destination.

## Provider costs

Budget for hosting, storage and backups. When Discover is enabled, your server ranks picks locally by default. Setting `Claude_API_KEY` allows paid ranking requests to Anthropic. For seasonal picks, each library gets at most one Claude ranking attempt per hour across all devices. Failed attempts count. Another visit can reuse the last successful order even after a restart or an hour away. New releases, changes in taste, updated catalog data or a new ranking configuration can justify a fresh request. Titles you add or dismiss leave the eligible pool immediately. The requests include weighted preferences, candidate traits and a numeric quality signal. These inputs can reveal your tastes. Leave it unset unless you have permission to send that data and have reviewed spending limits.

The same key can enable **Try paid AI** when a site has several possible search forms, even with Discover off. Each tap can make one Claude Haiku 5.5 request at high effort, charged separately from the ranking cooldown. Celbound sends Anthropic only predefined form hints and numbered choices. Site names, URLs, page text and viewing history stay out of this request. Ordinary shortcut setup and episode matching run without AI.

### Try Discover with fictional data

With Node.js 24.24.0 and pnpm 12.29.0, run `pnpm install --frozen-lockfile --ignore-scripts` in the source directory. Installation may download packages. After that, you can replay recommendations, compare ranking policies and score a simulated trial offline.

```sh
pnpm eval:discover --offline
pnpm eval:discover --simulate
pnpm eval:discover --trial-synthetic
```

Each report should show `"apiCalls": 0` and `"costUsd": 0`. You can run these examples without starting Celbound, connecting a library or providing an API key.

## Backups and recovery

**Railway.** See [Protect the library](./docs/railway.md#protect-the-library) for snapshot availability by plan, upgrades and restore. Lost your passphrase? Follow [If startup fails](./docs/railway.md#if-startup-fails) to replace both sign-in values together.

**Compose only.** Keep one writer per library and preserve the SQLite volume. Before upgrading, [prepare your shell](#prepare-your-shell), stop the Compose service and save a backup outside the project. Keep its checksum, credentials and matching image separately.

[Practice recovery](./docs/recovery.md) on an empty volume with providers and replication off. For an isolated restore, block external traffic from both the browser and server while keeping the local app reachable. Compare the restored library with your notes from backup, including any known watch mark. If you started with an empty library, repeat the drill after recording progress.

Lost your passphrase? If the library is intact, use **Generate credentials only** in the [Compose guide](./docs/compose.md). Restoring an older backup could lose recent progress.

## License and notices

Celbound is available under the [PolyForm Noncommercial License 1.0.0](./LICENSE). You can host it for personal use, modify it for permitted purposes and share copies under the license terms. Pass the terms and required notices along when you distribute a copy. The license also covers specific organizations. Read the full terms before using Celbound for an organization.

The Celbound illustrations, interface and fictional examples belong to this project. Third-party material retains its own terms. Provider names and logos identify their services. This product uses the TMDB API but is not endorsed or certified by TMDB. You supply your own credentials and are responsible for having permission to use each service. No account access, anime catalog or streaming rights are included.

Read the [third-party notices](./THIRD-PARTY-NOTICES.md) and keep the accompanying `licenses/` directory and `SHA256SUMS` together. Code, fonts, artwork, data and marks have separate terms.

Inside the container, open `/usr/share/doc/celbound/THIRD-PARTY-NOTICES.md`. The same directory contains `licenses/` and `SHA256SUMS`.

### Motion Lab photo credits

- [Earthrise · AS08-14-2383](https://images.nasa.gov/details/as08-14-2383) · NASA / William Anders, Apollo 8, 24 December 1968.
- [The Blue Marble · AS17-148-22727](https://images.nasa.gov/details/as17-148-22727) · NASA / Apollo 17 crew, 7 December 1972.
