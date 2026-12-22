# Recommendation research

Compare Discover picks with what you later added or marked watched. **Research starts off** on new installations and upgrades from older releases without these controls. Tracking, votes and personalized picks work either way. Your choice covers **everyone using this library on every device**.

## Upgrading a research library

Existing choices carry over. Keep a verified backup before upgrading. **Use RC9 or later to export shortcut decisions and results.** RC8 can preserve those records during rollback but cannot export them. Category supplements require RC8 or later. RC5 cannot read a seasonal ranking that used a verified MyAnimeList (MAL) score, even with provider details off. RC4 also lacks support for expanded rankings, themed pages and newer provider records. If you roll back the app, preserve your data and use a compatible reader on an isolated copy before exporting or analyzing it.

## How scores affect picks

Ranking works with research off. Celbound starts with AniList’s score for each candidate. A verified MAL score from an earlier Discover lookup can replace that signal for the same release and section. The score must be available when selection starts and less than 24 hours old. The server keeps these scores in memory. A new provider consent period can only use scores checked during that period. A new score leaves the current order intact. Ranking never fetches scores in bulk.

For ranking only, Celbound scales the MAL mean to 100 points and applies these adjustments.

| Mean out of 10    | Band    | Points |
| ----------------- | ------- | -----: |
| Below 6           | Poor    |    −15 |
| 6 to below 7      | OK      |     −5 |
| 7 through 8       | Good    |      0 |
| Above 8 through 9 | Great   |     +3 |
| Above 9           | Amazing |     +5 |

Celbound limits the result to 0–100 and blends it with a baseline of 70 worth 1,000 votes. At 1,000 actual votes the two have equal weight. Local picks and optional seasonal model ranking use the same quality signal. The model receives that number without MAL IDs, vote counts or raw means. Archive selection stays local. The displayed score always uses the provider’s own scale.

## Choose what to save

Open **Settings → Recommendation research**. Choose **90 days** or **180 days** and any optional signals. Switch **Collect signals** on, review the choices and select **Start collecting**. Reload Discover to measure new views. Old measurement flags cannot opt you in.

- **Library and seasonal picks** are included together. Celbound saves the series IDs already in your library at the start. It then records adds, removals, votes, dismissals, watch marks, Undo and progress changes. Seasonal records include numeric ranking inputs, hashes, the order served, list changes and qualifying views. For You can hold up to 18 picks. Up to 26 additional seasonal titles can fill gaps across the 13 categories. These carry both `categoryOnly` and `localFill` in exposure records and stay outside the original ranking. Opening a category can record its list even if it has no matches. A view includes the category, page, displayed position and original position. A page turn alone never counts as watching or rejecting a title. The first-six diagnostic covers only the original opening picks in For You. When a new ranking request runs, the app can record elapsed time and token counts reported by the model provider. These counters do not establish a billed charge. Cached results do not count as new requests. Showing more picks or changing a filter can update the list without counting as a view.
- **Include archive picks** extends card and view measurement to the archive. Earlier releases shown in a category keep their archive attribution and include the category name. Their positions count from the first earlier release in that category.
- **Include navigation and media** adds details such as preview and trailer choices, selected search result positions, availability results and which kinds of streaming links you selected. A trailer frame loading, timing out or reopening describes the embedded player. A frame can load an error page. Archive interactions require both options.
- **Include provider details** can add titles, summaries, scores, vote counts and popularity from configured catalogs. For eligible seasonal picks it also saves the selection inputs, including genres, named traits, dated preferences and series mappings. A new ranking may use preferences from before enrollment, including after research deletion. Earlier preferences never count as new viewing activity. Seasonal and archive records can include a premiere date (sometimes just a year or month), explicit animation style tags and main studio IDs. Seasonal records may include staff IDs for original authors, series composition and scripts from the first 12 relevance-sorted credits. Missing credits or tags are unknown. Compare the premiere with the time of a view to measure age at exposure. These extra fields do not change the model request or taste weights. Archive details also require archive picks. Keep provider material private and follow the providers’ terms.

- **Include shortcut diagnostics** is a separate, initially unchecked choice. Each eligible lookup can record the series ID, season and episode when known, search method, number of pages requested, evidence flags, destination type and fallback reason. It measures the link found, never whether you opened it or watched anything.

Existing participants see **Research options changed** until they make a choice. **Review changes** opens Settings without granting permission. **Keep current settings** dismisses the notice and leaves diagnostics off. Change **Shortcut diagnostics** later in Settings. Neither decision extends collection or changes other permissions. Turning it off stops new records, including lookups still running. Earlier records follow the existing expiry and erasure rules.

Lookup and research are independent. Even with all research off, opening Where to watch can share a title and episode details with saved sites. Disable **Look up shortcuts automatically** in Settings and save to check only on request.

Private readiness reports count historical lookups under `shortcutLookups`. The private export includes decisions and results in `events.jsonl`. In `analysis.json`, `shortcutDiagnostics` separates episode requests from series-only lookups and counts destinations and reasons. These results do not enter ranking inputs.

Series IDs and timestamps can reveal your interests and routines. Research excludes search text, passwords, raw prompts, screenshots and streaming playback. Opening **Where to watch** can count as navigation, but names, addresses, templates, icons, page content and clicks on [personal shortcuts](./using-celbound.md#my-shortcuts) stay out of research. Research triggers no extra provider requests, paid experiments or automatic exports. Normal [provider requests and optional ranking](./architecture.md#privacy) still follow your installation settings.

## Feedback diagnostics

In [Prepare feedback](./using-celbound.md#local-reports), **Include diagnostics** appears only when Celbound can distinguish a matching event in the active, unexpired research period. Select one under **Choose your incident**. Times are in UTC and stay out of the file. If you’re unsure, leave diagnostics off. General comments and feature ideas have no diagnostics.

| Issue type                    | What the selected incident can include                                                                                                              |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Incorrect custom episode link | Search method, alias and selector checks, series and episode matches, destination and reason. Requires the current shortcut diagnostics permission. |
| Missing regional listing      | Series or season, listing result and whether any subscription matched. Requires navigation and media permission.                                    |
| Unexpected recommendation     | Ranking mode and fallback, or whether a category or local pick filled a gap. Archive events require archive permission.                             |
| Missing progress or Undo      | Operation and whether watch marks were added, removed, unchanged or a mix.                                                                          |

Celbound checks the selected incident before preview and again before you download or send the report. If permission changes or the event disappears, make a new preview or continue with text alone. Generated diagnostics omit titles, IDs, episode numbers, sites, links and timestamps. Your own words can still identify you.

## Research summary

After 60 days of uninterrupted collection, open **Settings** and choose **Preview research summary** under **Local reports** or **Reports**. The summary covers the first 60 days of the current active period. Stopped or expired periods, detected gaps and a missing starting library record prevent a summary.

Each group counts distinct series. The summary groups eligible first views by how much follow-up was possible within the 60 days. The groups cover under 14 days, 14–29 days and at least 30 days. Watch outcomes require full follow-up for the [first mark within 14 days and second distinct episode within 30 days](#read-the-results). Other groups count additions, dismissals and, with shortcut permission, verified episode pages, verified series pages and searches. A page match cannot establish playback.

**Show exact data** displays ranges of 10–24, 25–49, 50–99 or 100+. Smaller groups appear as `null`. If every group is hidden, there’s no file. **Download summary** rechecks the preview and saves `celbound-summary.json` locally. The file omits titles, IDs and exact dates. Someone familiar with your viewing could still recognize the pattern. Keep downloaded files private and delete them separately.

Collecting research never authorizes sending. Each [report](./using-celbound.md#local-reports) needs separate confirmation. Withdrawing permission blocks retries that rely on it. Clearing local research cannot delete a delivered copy. To request deletion, share the full reference privately with the inbox owner.

## Replaying seasonal rankings

With collection on, Celbound marks seasonal rankings that use MAL with policy `3`. The ranking event omits raw provider scores and votes. **Include provider details** also saves eligible seasonal selection inputs. A `mal-first-v1` snapshot preserves AniList quality alongside the MAL mean, vote count and observation time used for each affected candidate. Older snapshots keep their original ranking behavior, even if they contain MAL observations for comparison.

With **Include provider details** enabled, a visible card or story can trigger a provider record before it qualifies as a view. The lookup may request a synopsis. Archive details also need **Include archive picks** and don’t include a full ranking replay. Checking a season on a saved show adds no Discover score observation.

## Stop or delete

Use **Refresh research status** to check the latest counts and first expiry in UTC. **Incomplete** means the server detected gaps. Missing browser reports can go undetected. Collection can miss events at 50,000 per period or 128 MiB of retained events.

- Switch **Collect signals** off and confirm **Stop collecting**. The original expiry still applies, measured from the start of that period. Starting again opens a separate period without filling gaps.
- Choose **Delete research data** and **Confirm deletion** to stop and erase all research periods from the active database. Your library, watch marks and votes stay. Celbound checks for expired records at startup, hourly and when you refresh status.

**Backups and separate exports can outlive deletion.** Protect [database backups](recovery.md), replicas and snapshots. Manage their retention separately.

Restore the database alone to a fresh data directory. Celbound clears research when the local installation marker no longer matches. Restoring the whole volume in place can bring back both records and authorization. Never copy the old marker. Close old tabs, sign in again and check for **Off** before continuing.

## Read the results

A Discover card counts as viewed when at least half stays visible in the foreground for one second or you use a card control. A deliberate action can count as a view even with optional interaction details off.

Analysis starts at the first recorded view per series in each period. It looks for an individual watch mark within 14 days and a second distinct episode within 30 days of that view. Prior library membership, conflicting evidence, gaps or too little follow-up can leave a result unknown. Stopping ends follow-up. Watch marks cannot establish playback, enjoyment or what caused a choice.

### Try Discover with fictional data

With Node.js 24.24.0 and pnpm 12.29.0, run `pnpm install --frozen-lockfile --ignore-scripts` in the source directory. Installation may download packages. After that, you can replay recommendations, compare ranking policies and score a simulated trial offline.

```sh
pnpm eval:discover --offline
pnpm eval:discover --simulate
pnpm eval:discover --trial-synthetic
```

Each report should show `"apiCalls": 0` and `"costUsd": 0`. You can run these examples without starting Celbound, connecting a library or providing an API key.

## Private reports for the installation owner

Readiness prints aggregate coverage, scopes, gaps, distinct seasonal editions and 14- and 30-day follow-up counts. Times use milliseconds since the Unix epoch. Repeat views can count again. Edition counts are upper bounds on usable cases. Independent groups remain unknown.

Use either method below in Bash with `sha256sum`. A detached database cannot authorize an export. **A full export opens later outcomes across all retained periods**, including stopped ones. For a review that keeps those outcomes sealed, use [project](#review-selection-inputs-only) instead. Use a private, unsynced home directory outside the data directory, Git repositories and Docker build contexts.

### Review selection inputs only

After checking readiness below, choose one unexpired period with provider details and no recorded gaps. Set the shell variable `since` to its exact `since` value from readiness. Run the check for your installation before copying.

`project` checks seasonal inputs against their publication and catalog records without opening outcome payloads. It prints counts and a digest. Missing or contradictory evidence can block review. It selects the first 20 distinct eligible inputs in publication order, checks ties through the twentieth and defers later publications. The 14- and 30-day counts here measure time since publication. Neither elapsed time nor distinct inputs establish starts or independent groups.

Both copy blocks below default to `mode=project`. They save only selection inputs and series mappings in `manifest.json` and `bindings.json`, with checksums in `SHA256SUMS`. Wait for `remaining` to reach zero. **Only for a full export**, change the line to `mode=export` and skip the projection check. No command here sends inputs to a model or runs an experiment.

### Docker Compose

[Select the existing project](compose.md#select-the-compose-file) and verify the running container belongs to your installation. Check readiness first.

```bash
cid=$(docker compose ps --quiet celbound)
docker exec --user node "${cid:?}" node /app/operator/research.mjs readiness /data
```

Check the chosen period with `docker exec --user node "${cid:?}" node /app/operator/research.mjs project /data "${since:?}"`.

To copy, stay in the same shell. This removes the temporary copy inside the container on exit.

```bash
(
  set -euo pipefail
  umask 077
  mode=project
  case "$mode" in
    project) args=(project /data "${since:?}"); files=(manifest.json bindings.json SHA256SUMS) ;;
    export) args=(export /data); files=(events.jsonl analysis.json manifest.json SHA256SUMS) ;;
    *) exit 1 ;;
  esac
  owner=$(mktemp -d "$HOME/celbound-research.XXXXXXXX")
  private=$(docker exec --user node "${cid:?}" mktemp -d /tmp/celbound-research.XXXXXXXX)
  [[ "$private" =~ ^/tmp/celbound-research\.[a-zA-Z0-9]{8}$ ]]
  cleanup() {
    docker exec --user node "$cid" node -e 'require("node:fs").rmSync(process.argv[1],{recursive:true})' "$private"
  }
  trap cleanup EXIT
  docker exec --user node "$cid" node /app/operator/research.mjs "${args[@]}" "$private/out"
  mkdir "$owner/export"
  for name in "${files[@]}"; do
    docker exec --user node "$cid" cat "$private/out/$name" > "$owner/export/$name"
  done
  cd "$owner/export"
  sha256sum --check SHA256SUMS
  pwd
)
```

### Matching source and installed data

Run from the release root as the database file owner with Node.js 24.24.0 and pnpm 12.29.0. Install dependencies once with `pnpm install --frozen-lockfile --ignore-scripts`. Give the actual directory containing `tracktv.sqlite`, without symlinks. If you lack direct access, use Settings for status.

```bash
data=/absolute/path/to/installed/data
node scripts/research.ts readiness "$data"
```

Check the chosen period with `node node_modules/jiti/lib/jiti-cli.mjs scripts/research.ts project "${data:?}" "${since:?}"`.

To copy, continue in the same shell.

```bash
(
  set -eu
  umask 077
  mode=project
  case "$mode" in
    project) args=(node_modules/jiti/lib/jiti-cli.mjs scripts/research.ts project "${data:?}" "${since:?}") ;;
    export) args=(scripts/research.ts export "${data:?}") ;;
    *) exit 1 ;;
  esac
  parent=$(mktemp -d "$HOME/celbound-research.XXXXXXXX")
  node "${args[@]}" "$parent/report"
  cd "$parent/report"
  sha256sum --check SHA256SUMS
  pwd
)
```

### Protect your copy

Both copy blocks print the directory after verification. A full export holds `events.jsonl`, `manifest.json` with opening series IDs, and `analysis.json`. A full export requires saved events or opening series IDs. It cannot restore a library.

The new directories use mode `0700` and files use `0600`. Checksums detect damage. Permissions do not encrypt files. On error, discard incomplete copies, refresh status and check the paths, permissions and release. **You must delete detached copies and derived results yourself.**
