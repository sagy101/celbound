# Recommendation research

Compare Discover picks with what you later added or marked watched. **Research starts off** on new installations and upgrades from older releases without these controls. Tracking, votes and personalized picks work either way. Your choice covers **everyone using this library on every device**.

## Choose what to save

Open **Settings → Recommendation research**. Choose **90 days** or **180 days** and any optional signals. Switch **Collect signals** on, review the choices and select **Start collecting**. Reload Discover to measure new views. Old measurement flags cannot opt you in.

- **Library and seasonal picks** are included together. Celbound saves the series IDs already in your library at the start. It then records adds, removals, votes, dismissals, watch marks, Undo and progress changes. Seasonal records include numeric ranking inputs, hashes, the order served, list changes and qualifying views. When a new ranking request runs, the app can record elapsed time and token counts reported by the model provider. These counters do not establish a billed charge. Cached results do not count as new requests. Showing more picks or changing a filter can update the list without counting as a view.
- **Include archive picks** extends card and view measurement to the archive.
- **Include navigation and media** adds details such as preview and trailer choices, selected search result positions, availability results and which kinds of streaming links you selected. A trailer frame loading, timing out or reopening describes the embedded player. A frame can load an error page. Archive interactions require both options.
- **Include Cinema playback and search diagnostics** starts unchecked in an eligible browser with [Cinema setup enabled](playback.md). This one choice covers future server lookups, offered options, selection details and new playback sessions during the period. Navigation and media consent alone enables neither. Resume and watch progress work with research off.
- **Include provider details** can add titles, summaries, scores, vote counts and popularity from configured catalogs. For eligible seasonal picks it also saves the selection inputs, including genres, named traits, dated preferences and series mappings. A new ranking may use preferences from before enrollment, including after research deletion. Earlier preferences never count as new viewing activity. Archive details also require archive picks. Keep provider material private and follow the providers’ terms.

Series IDs, playback positions and timestamps can reveal your interests and routines. Research excludes search text, passwords, raw prompts, screenshots, media URLs, file names, subscriber credentials and playback in external players. It triggers no extra provider requests, paid experiments or automatic exports. Normal [provider requests and optional ranking](../README.md#privacy) still follow your installation settings.

### Cinema playback

[Remember this device](playback.md#remember-this-device) saves a Real-Debrid token in the browser only after you opt in and connect successfully. Remembering a device and reconnecting leave research preferences unchanged. Research records and exports exclude the token. Deleting research leaves the saved token in place. To remove it, disconnect and choose **Forget this device** in Playback settings.

**Earlier playback consent stays playback-only.** When **Settings → Playback** is available, **Recommendation research** shows **Cinema playback** and **Cinema search diagnostics** separately during active collection. To add search and selection diagnostics, stop collection, choose **Include Cinema playback and search diagnostics** and confirm a new period. Earlier searches stay unrecorded.

**Server searches.** A lookup can leave a record even when nobody chooses **Play** or **Prepare & play**. The server saves the time, show and episode IDs, season and episode number, whether the request targeted a specific episode or the queue, the outcome and counts of total and accepted results. For up to five unnamed results in provider order it saves the rank, file container, resolution category and acceptance or rejection reason. These categories come from provider metadata. The record excludes raw search text, filenames, links, hashes and credentials. The episode IDs can still reveal viewing interests.

An accepted result passed the search filters. That record alone cannot establish account readiness, which result someone chose or whether a transfer or playback began.

**Offered options and selection.** In private Railway mode, only the expanded Cinema opt-in allows selection records. It covers up to three unnamed options in the order offered, with each option’s container, resolution category and reported seeder count. A missing count is `null`. The first record describes the menu, the action and the number of ready options. Its `picked` field is always `null`, even if you choose later. An empty menu can have action `preparable` with zero options. Count offers from the list and never infer abandonment from a null rank. Highlighting a row records no pick. Confirming **Play** or **Prepare & play** can add a second record with the chosen position starting at one. This order can differ from the provider’s search order.

The ready count covers the options verified for this account. Global cache status remains unknown. The record excludes full account inventory, transfer progress, raw search text, filenames, links, hashes and credentials. A recorded choice alone cannot establish that a transfer completed or playback began.

**Provider activity.** In private Railway mode, [**Prepare & play**](playback.md#prepare-an-episode-on-private-railway) can add a transfer to your Real-Debrid account even with research off. Research consent never authorizes a transfer. Stopping or deleting research leaves provider transfers and link history intact.

**Playback events.** Separately, Celbound saves the show and episode IDs, server time, position and duration in seconds, repeat-play status and evidence type for accepted starts, resumes, pauses, seeks, stalls, stops and endings. A track change can save the selected audio and subtitle languages or captions off. Completion can also produce a record during a periodic progress update. Routine updates and raw played ranges stay out of research.

The private full export includes these records in `events.jsonl` under the `cinema` scope. The payload kind is `cinema-search` for lookups, `cinema-selection` for offered options and selection, and `cinema` for playback.

The built-in player measures unique time from played ranges. The export also distinguishes estimates for future position-only integrations. Neither establishes attention or enjoyment. Current watch-mark analysis does not treat these records as manual marks. Corrections involving automatic marks can leave a gap. Readiness counts events without listing episodes or actions. The selection-input projection excludes all three Cinema event types. For later evaluation, match starts to earlier recommendation views by verified series identity and collection period. Use episode IDs to separate a return to an episode from starting a different one. Keep stalls and language changes as context. A gap alone cannot establish that someone dropped a series.

**Rolling back to a playback-only version.** You can still stop or delete research. Search and selection diagnostics pause while you run the older version and resume after upgrading again if the same opted-in period is still active. A single saved search or selection can prevent older tools from reporting on any period. Use the newer reporting tools that support both event types.

If a period expires on the older version, an unused permission marker with a random period ID can remain until the next sweep on this version. It contains no playback or search details and cannot authorize another period.

## Stop or delete

Use **Refresh research status** to check the latest counts and first expiry in UTC. **Incomplete** means the server detected gaps. Missing browser reports can go undetected. Collection can miss events at 50,000 per period or 128 MiB of retained events.

- Switch **Collect signals** off and confirm **Stop collecting**. The original expiry still applies, measured from the start of that period. Starting again opens a separate period without filling gaps.
- Choose **Delete research data** and **Confirm deletion** to stop and erase all research periods from the active database. Your library, watch marks and votes stay. Celbound checks for expired records at startup, hourly and when you refresh status.

**Backups and separate exports can outlive deletion.** Protect [database backups](recovery.md), replicas and snapshots. Manage their retention separately.

Restore the database alone to a fresh data directory. Celbound clears research when the local installation marker no longer matches. Restoring the whole volume in place can bring back both records and authorization. Never copy the old marker. Close old tabs, sign in again and check for **Off** before continuing.

## Read the results

A Discover card counts as viewed when at least half stays visible in the foreground for one second or you use a card control. A deliberate action can count as a view even with optional interaction details off.

Analysis starts at the first recorded view per series in each period. It looks for an individual watch mark within 14 days and a second distinct episode within 30 days of that view. Prior library membership, conflicting evidence, gaps or too little follow-up can leave a result unknown. Stopping ends follow-up. Watch marks cannot establish playback, enjoyment or what caused a choice.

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
