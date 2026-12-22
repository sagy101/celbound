# Using Celbound

Watch on your usual service, then check off the episode in Celbound. Your phone and laptop share one library on the same server. Celbound doesn’t play episodes or read your streaming accounts.

[First show](#from-your-first-pick-to-the-next-episode) · [Where to watch](#where-to-watch) · [My shortcuts](#my-shortcuts) · [Progress and Undo](#progress-and-undo) · [Up Next and Calendar](#your-week-in-anime) · [Discover](#discover) · [Scores and content labels](#scores-and-content-labels) · [Updates](#updates) · [Local reports](#local-reports)

## From your first pick to the next episode

[Connect the catalog](./self-host.md#connect-the-catalog) first. New shows need TMDB and the anime ID map.

1. In **Search**, type at least two characters, check the year and open the preview. Pick a series whose first two regular episodes have aired. Already started? Pick one with an aired episode left to watch.
2. Choose **Add to library**. Under **Watched up to**, pick your starting point below, then confirm **Add to library**.
3. Open **Library** and set **Show status** to **All anime**. Use **Filter by title** to find your show. Open it and check [where to watch](#where-to-watch).
4. Watch on your service, then [check off the episode](#progress-and-undo). After episode 1, look for episode 2 in **Up Next**.

| Your starting point | What to choose                                                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Starting fresh      | **Nothing watched** saves the show in **Plan to watch**.                                                                         |
| Watched in order    | **Through an episode** marks every regular episode through the **Season** and **Episode** you select, including earlier seasons. |
| Skipped a few       | Choose **Nothing watched**. After adding the show, use its **Episode guide** to mark just the episodes you’ve seen.              |
| Caught up           | **Everything aired** marks regular episodes with an air date of today or earlier.                                                |

You can’t undo the initial marks as a group. You can change individual marks in **Episode guide**.

If **Search** says **No shows found**, try another spelling or title. Some shows lack a verified catalog match. If the catalog is unavailable, check your connection and [catalog settings](./self-host.md#connect-the-catalog), then choose **Retry search**.

## Where to watch

With TMDB connected, open the **Settings** gear beside **Search**.

1. Set **Viewing country** to use one country across devices without granting location access. For a device-specific estimate, choose **Automatic** and **Use my location**. Celbound discards the coordinates and reuses the country for up to 24 hours.
2. Select your subscriptions under **My services** and choose **Save changes**. Celbound keeps your choices even where a service is unlisted.
3. Tap the TV icon on a show or preview for **Where to watch**. Check **Next unwatched** if shown. For a rewatch, open a season in **Episode guide**, tap its TV icon and choose an aired episode from **Episode**.

JustWatch listings via TMDB cover a season or series, with matching subscriptions first. Confirm the episode and your plan on the service. If a season has no listings, try **Check series listings**.

Choose **Open TMDB guide** for regional details or **Open series** for a [direct link](./wikidata.md) when available. **Search Google** shares the title and service domain with Google, plus the season and episode numbers for an episode search. **Availability unconfirmed** means you’ll need to check the service yourself.

## My shortcuts

Add up to 12 personal sites to **Where to watch**. They stay available across countries, even when regional listings are empty.

**Automatic lookup is on by default for new and existing shortcuts.** Opening **Where to watch** can send the title and episode details to saved sites before you tap a link. Even a title-only search can lead to requests for episode pages. See [what each site can see](./architecture.md#privacy).

**For manual lookup**, turn off **Look up shortcuts automatically** in **Settings** and choose **Save changes**. Then tap **Find** beside a site. If there’s no saved search and no episode to check, the ticket offers **Google** directly.

### Add a site

1. Open **Settings → My shortcuts → Add service**. Enter the public HTTPS homepage without a path or sign-in details. Choose **Check site** to look for a name, icon and search box, or **Set up manually** to skip that request.
2. Check the name and icon. To supply a search, look up `CelboundTest` on the site and paste the public results address into **Search URL**. Use the same host and a query field such as `?q=CelboundTest`. Never paste a private link. Celbound keeps the search field and drops other query parameters. Leave the field blank for a Google search limited to that site.
3. If the site accepts codes like `S01E07`, select **Include season and episode in search terms**. Use **Test search** to check a detected or manual search in a new tab.
4. Choose **Apply shortcut**, check the automatic lookup setting, then choose **Save changes**. Return to **My shortcuts** to edit, reorder or remove a site.

If Celbound finds several possible search forms, **Try paid AI** may be available. Each tap can incur a [separate charge](./self-host.md#provider-costs). Ordinary setup and episode matching work without AI.

### Choose a result

Celbound looks for the next unwatched aired episode or the episode you selected. It can try the original series name saved in your library. Without a clear episode target, it looks for the series. Choose **Cancel** while the ticket prints to skip to search. Links open only when you choose them. A shortcut neither guarantees availability nor updates your progress.

| Action     | Where it takes you                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------- |
| **S01E07** | The verified page for season 1, episode 7. Playback still depends on your location and subscription.             |
| **Review** | Up to three possible matches. Check the series, season and episode numbers before opening a link.                |
| **Series** | A confirmed title page. Choose the episode on the site.                                                          |
| **Search** | The site’s saved search results.                                                                                 |
| **Google** | A search within the site when there’s no supported search URL. Google receives the search only when you open it. |

### How Celbound checks a match

- **Episode links** require a match on series, season and episode number. Celbound follows published links. If a site shows how it selects an episode, Celbound can change the number and verify the result, keeping supported subtitle or dub options.
- **Different numbering** can trigger **Review** when a distinctive episode title matches. Celbound ignores common numbering prefixes and punctuation. It discounts short names, common labels like _Pilot_ and names repeated in the saved guide.
- **Similar releases** need extra checks. When a site lists the original alongside a numbered second season, Celbound checks for a distinctive episode title and matching number in both the list and destination before offering a first-season episode link.
- **Sites without a search URL** can still yield an episode link from a featured title on the homepage if your library lists one regular season and the site confirms its catalog ID.

Lookups need public DNS and outbound HTTPS from your server. No extra environment variable is required. Celbound reads public pages on the same host without signing in or running site scripts. If a login, redirect to another host or unsupported form blocks a lookup, use the search action or visit the site directly.

## Progress and Undo

Check the episode number, then record your progress in any of three places. These controls never play video.

- In **Up Next**, tap the checkmark on the episode card.
- On the show page, use the checkmark only if **Next episode** matches what you watched. Look for **S01E01** for the first episode.
- In **Library**, set **Show status** to **All anime**. In **Library layout**, choose **Spines** (two stacked rows beside the **Posters** grid). For episode 1, select **Watch S01E01** beside the title.

**Marked the wrong episode?** Choose **Undo** while the confirmation is visible. Later, open **Episode guide**, choose the season and tap the checked episode to mark it unwatched.

**Watched several in a row?** Choose **Mark through…** in the episode guide and review the range, including earlier seasons. Specials stay separate.

**Can’t find the first episode?** If the watch button is missing or shows another episode, open **Episode guide → Season 1**. Use the checkmark for episode **01** (**Mark S01E01 watched**).

- If episode 1 is missing, leave the other episodes unchanged and try another title.
- If it says **Air date TBA**, verify the checkmark there. With only that mark, the show stays in **Plan to watch** and out of **Up Next**.

## Your week in anime

In **Up Next**, the **Continue watching** queue shows one episode per **Watching** series. It’s the next unwatched regular episode with an air date of today or earlier. When you’re caught up, the show leaves the queue. Specials stay in the show’s **Episode guide**.

In this fictional library, you’ve seen six episodes of _Rooftop Post_. Select the show title, then **Where to watch** to find episode 7, _The Wind Letter_. After watching, return to **Up Next** and check it off.

[![Up Next offers checkmarks for Rooftop Post episode 7 and Beacon Blue episode 3. Three episodes air in the next seven days.](./media/queue.png)](./media/queue.png)

**Calendar** shows episode 8, _A Stamp for the Sky_, on Thursday. In **Week**, choose a date with an episode count to see what’s airing. Empty days show a dash and Tab skips them. Switch to **Month** to plan ahead or choose **Today** to return. Regular air dates remain available with Discover off.

[![Calendar for December 14–20 highlights Wednesday. Kite Club episode 5 airs Wednesday, Rooftop Post episode 8 Thursday and Beacon Blue episode 4 Saturday.](./media/weekly.png)](./media/weekly.png)

## Discover

Discover is off by default. Check [AniList permissions and privacy](./architecture.md#privacy) before enabling seasonal and archive picks. You can read **Credits** below **Browse Library** even with AniList and TMDB disconnected.

**For You** offers up to three pages of six seasonal picks. Swipe the artwork or use the arrows to turn pages. Ranking runs locally by default. Even with [paid ranking](./self-host.md#provider-costs) enabled, turning pages or changing categories uses the same edition without another model request.

- **Browse a category.** Swipe the illustrated bookmarks and choose a category such as Mystery, Isekai or Sports. When the row is too wide, tap the grid at its right edge for **All categories**. The index keeps **For You** and all 13 categories available. Choose the current one again to keep your place.
- **Look beyond For You.** If a category has fewer than two picks, Celbound ranks additional matches locally, first from eligible seasonal titles, then from the archive. Older matches appear under **From earlier seasons**. A title can fit several categories. A category can have just one pick or an illustrated empty page.
- **Explore other releases.** Look for **Sequels & new seasons**, **From the archives** and **Upcoming**. AniList lists services worldwide. With TMDB connected, tap the TV icon for regional offers.
- **Open a cover** to read the story. A note below the score may explain why Celbound picked it. With TMDB connected, choose **Plan series** to save it. **Not interested** hides a pick. On completed shows, **More like this** and **Less like this** help shape future picks even with recommendation research off.

The **Trailer** button on a Discover card or **Play trailer** in a preview connects to YouTube. On a saved show, choose **Trailer** to look for an official series trailer. Playing a trailer leaves your episode progress unchanged.

## Scores and content labels

With AniList enabled, check a Discover card, open a Discover or Search story, or select a season on a saved show.

- With **MyAnimeList (MAL)** connected, Celbound prefers its verified release score out of 10 and shows the vote count. Select the MAL score to open its source. If Celbound can’t verify a score, it shows a labeled AniList percentage when available or **Rating unavailable**. A season split across multiple releases can lack a single reliable score.
- **Ecchi** uses the catalog genre or tag. Discover excludes adult listings.
- **18+ · Nudity** is a separate Celbound advisory on a Discover card, story or saved season. It relies on an explicit, spoiler-free catalog tag and carries no official age classification. A missing warning doesn’t rule out nudity.

## Updates

Open **Settings → Updates** and choose **Check now**. Checks are manual by default. **Release channel** starts at **Stable only** for stable versions and **Stable and RCs** for release candidates. Select **Check daily on this device** to check now and daily while the app is open. Your browser remembers these choices. [Release checks](./architecture.md#update-checks) use GitHub and never install anything.

A bookmark on the Settings gear signals a newer release. Choose **Review release** for the full notes, **Remind me tomorrow** to hide the notice for 24 hours or **Skip this release** to hide it for that version. **Show release** brings the card back. Back up your library and review migration notes before upgrading with [Compose](./recovery.md#upgrade-or-troubleshoot) or [Railway](./railway.md#protect-the-library).

**Loaded version** shows the version label this tab received. If a check finds that the server is running a different version, finish your edits and choose **Reload**. For an unrecognized build, use **Compare releases** to check manually. If a release check fails, try again in a minute.

## Local reports

In **Settings**, choose **Prepare feedback** under **Local reports** (or **Reports** with a private inbox). Select an **Issue type**, fill in **Expected result** and **Actual result**, and optionally add a comment. Text alone works even with research off. For recognized releases you can choose **Include app version**. [**Include diagnostics**](./recommendation-research.md#feedback-diagnostics) is a separate choice. Both start unchecked.

Leave out personal details and private links. Celbound blocks likely credentials and warns about possible contact details. Choose **Preview feedback → Show exact data** to inspect the file. **Edit** lets you revise the message and clears any incident selection. **Download feedback** saves the reviewed file as `celbound-feedback.json`. **Cancel** discards the draft.

**Preview research summary** is a [separate report](./recommendation-research.md#research-summary). You can preview and download either report locally. Celbound never sends reports in the background.

If **Review private send** is available, check the destination and exact data. Send only if you trust the [inbox host](./architecture.md#local-reports). It can see your IP address and browser details. Reports in the standard Celbound inbox expire after 30 days. The host’s logs and snapshots can last longer. Choose **Send feedback** or **Send summary** to confirm.

**Report received** confirms delivery. If delivery is unconfirmed, **Retry send** reuses the same reference in this review. Withdrawing research permission blocks retries that need it.

Save the full reference before editing or closing, even if delivery is unconfirmed or you’ve withdrawn permission. To request deletion, share it privately with the inbox owner. It matches the **Receipt** in their view. Canceling or clearing local research can’t recall a delivered report.

The **open a public GitHub issue** link opens a blank form. Anyone can see your GitHub name and post. Use text only and keep report files and diagnostics private.
