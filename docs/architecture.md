# How Celbound works

One viewer can use the same library in a desktop browser, an Android browser or the installed Android web app. Each device needs a connection to the server. A watch mark made on your phone is available on the laptop the next time it loads your library.

## One server, one library

One Celbound instance writes to SQLite on a persistent volume at `/data`. Replacing the container preserves your library when you retain the volume. Keep one writer per library. The solid lines show the core library and catalog. Dotted lines show optional connections.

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

You can sign in without any provider accounts. **Adding shows requires TMDB and the anime ID map.** With TMDB connected, Celbound checks for catalog updates on startup and hourly. Ongoing shows are due for a refresh after a day. Ended or canceled shows are due after a week.

Discover uses AniList and the anime ID map for picks and airtimes. The server ranks candidates locally unless you enable paid ranking. MyAnimeList can supply scores. Wikidata can supply identifiers for direct series links.

Litestream can copy SQLite changes to a private R2 bucket. You can also [back up locally](./recovery.md). Keep recovery copies private, including any saved shortcuts and research records.

## From a watch mark to an episode link

1. **Choose a target.** The episode guide knows which episodes you marked watched. Where to watch uses the next unwatched aired episode or your selection. With no clear episode to look up, it looks for the series.
2. **Check regional listings.** TMDB supplies JustWatch listings for your viewing country. Celbound highlights your services. A series or season listing alone cannot guarantee access to a particular episode.
3. **Check saved sites.** With automatic lookup enabled, the server can also read public pages on a saved site. It checks the series, season and episode before offering an episode link. Conflicting numbers may call for your review. See [matching and fallbacks](./using-celbound.md#my-shortcuts).
4. **Open the destination.** Only your tap takes the browser to the external service. After watching there, return to Celbound to mark the episode watched. The site cannot update your progress through the shortcut.

## Privacy

Your library and watch history live in SQLite on your server. Keep backups private and use a trusted browser. Sessions can last 90 days. To sign out on a shared device, clear this site’s data.

### Catalogs and recommendations

- **Catalogs.** With TMDB connected, Search can send text to TMDB as you type, even when you’re looking for a saved show. TMDB also receives show IDs during metadata updates. The server downloads the anime ID map from GitHub.
- **Artwork.** Even without a TMDB token, your browser can request posters, backdrops and episode stills for saved shows from `image.tmdb.org`. When Discover is enabled, your browser can also load covers and banners directly from image hosts specified by AniList. External image requests can reveal the show or episode.
- **Discover.** Discover is off by default. Check that AniList permits your use of a tracker before setting `ANILIST_ENABLED=1` for seasonal picks, archive suggestions and new airtime lookups. AniList can receive release IDs for shows you’ve watched, their sequels and seasons you open in Library. Calendar still shows regular air dates with Discover off.
- **Scores.** With `MAL_CLIENT_ID`, visible Discover cards, opened Discover and Search stories and saved seasons can send release IDs to MyAnimeList. Scrolling a card into view can trigger a lookup even with research off. A recent verified Discover score can influence [later recommendations](./recommendation-research.md#how-scores-affect-picks).

### Update checks

[Release checks](./using-celbound.md#updates) are manual by default. Your browser stores the daily option, release channel and any skipped or deferred release. During a check, Celbound compares this tab’s version with your server’s. If the check fails, the tab can ask your server’s `/health` endpoint for its version.

Your server asks GitHub for up to 100 public releases. GitHub sees the server’s IP address. The request omits library data, installation IDs, version and channel. The server shares cached results across devices, including failures. Daily checks reuse results up to 24 hours old. Manual checks reuse them for one minute. Opening a release link connects your browser directly to GitHub.

### Research records

[Recommendation research](./recommendation-research.md) starts off on new installations and upgrades from versions without research. Existing research choices carry forward. You can choose to save recommendation history and viewing changes for 90 or 180 days. Archive views, navigation and media actions, provider details and shortcut diagnostics each require a separate choice. Stop collection or erase its records in Settings. Normal watch history and votes remain available. Detached exports and backups have their own lifetimes.

### Local reports

[Feedback](./using-celbound.md#local-reports) drafts stay in the tab. Celbound uses the issue type to find matching incidents on your server. It rechecks selected diagnostics and [research summaries](./recommendation-research.md#research-summary) there before download or sending. Preparing reports never enables collection or extends retention.

Your browser sends a report to the displayed inbox only after your final confirmation. Celbound checks the address format but cannot verify who operates the receiver or how they handle data. Send only if you trust the host. It can see your IP address, browser details and your Celbound site’s origin.

In the standard Celbound inbox, only the signed-in owner can read and delete reports through the interface. The inbox stores readable JSON. Reports expire after 30 days. The host controls access to storage, logs and snapshots, which can outlive that period. Clearing local research leaves delivered reports and downloads intact.

### Location and streaming services

- **Location.** With TMDB connected, choose **Settings → Viewing country** and **Save changes** to skip location access. If you choose **Use my location**, Celbound estimates your country on this device and discards the coordinates. It reuses the country code for up to 24 hours. After that, the code and timestamp can remain in browser storage until the next check. TMDB receives the country code for service lists.
- **Viewing.** JustWatch listings via TMDB can point to a series without confirming a particular episode. Choosing to play a trailer connects to YouTube. Watch progress is independent of streaming accounts.
- **Links.** For [direct series links](./wikidata.md), configure TMDB and set `WIKIDATA_CONTACT_URL` to a public HTTPS contact page for your project. The server sends Wikidata that address and a series identifier. Leave it unset to skip Wikidata requests. Guides and supported searches remain available. Following a **Search Google** link shares the title and service domain with Google. Episode searches also include the season and episode numbers.

### Personal shortcuts

Your server stores names, addresses, search templates and icons in the library database. They travel with your backups and stay out of research exports.

Automatic lookups are on by default for saved shortcuts. Opening Where to watch can send show and episode details to those sites, which can also see your server’s IP address. You can disable this in Settings. Optional research about match results starts off and requires a separate decision. Even a title-only search can lead the server to request specific episode pages. Testing a search or opening a link connects your browser directly to the destination.

### Optional paid requests

With Claude enabled, Discover can send weighted preferences, candidate traits and a numeric quality signal to Anthropic. These can reveal your tastes. Separately, **Try paid AI** can send predefined search form hints and numbered choices when configuring a shortcut. That request excludes site names, URLs, page text and viewing history. See [when each request can run and what it costs](./self-host.md#provider-costs).

[Setup and configuration](./self-host.md) · [Using Celbound](./using-celbound.md) · [Project overview](../README.md)
