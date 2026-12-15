# Optional watch history import

**Manual tracking needs no history files or streaming credentials.** A fresh library starts empty. Celbound never imports viewing history at startup. Only supply exports you own or have permission to use.

## Preview your files

Use the source release with its pinned Node and pnpm dependencies installed. Keep exports, decisions and reports outside Git and the upload directory. Reports contain viewing details.

[Back up the library](recovery.md). Keep the backup intact. Put a separate working copy of the database named `tracktv.sqlite` in a private directory. Set `LIBRARY_COPY` to that directory and `EPISODES_CSV` to your own CSV path. Check both first. A missing database previews as an empty library.

```sh
pnpm import:history --dry-run --data-dir "${LIBRARY_COPY:?}" --episodes "${EPISODES_CSV:?}"
```

Supply at least one UTF-8 CSV. Use `1` or `0` for flags and seconds for playback times.

| Option | Required headers |
| --- | --- |
| `--shows` | `showname,ignored` |
| `--episodes` | `showname,season,episode,status` |
| `--crunchyroll` | `showname,season,episode,fully_watched,playhead,duration` |

Review each watch, drop and skipped row. For ambiguous groups, pass a private JSON array with `--resolutions`. Each entry needs the exact report `key` and an `action` of `ignore` or `match`. A match also requires the TMDB TV `showId`, target `season` and integer `episodeOffset` added to the source number. Verify manually because matching overrides title and date checks.

Only choose `--apply` after previewing the same inputs and target. **Exit code 2 means unresolved rows remain. Applying can still save other changes.** Verify the copy before replacing a library.

## Credentials

- Local matching needs no account credentials. Check your shell environment and local `.env`, which the command loads automatically. Standalone `--search` sends the title to TMDB. Explicit matches for missing shows send their IDs even during preview. Both require your own authorized `TMDB_API_TOKEN`.
- Only `pnpm snapshot:myepisodes` needs your MyEpisodes key. It contacts MyEpisodes using `~/.config/tracktv/myepisodes.key`, an owner-only regular file (mode `600`). Use your own account, specify a new private directory outside Git and the release with `--out`, and check `reconciliation.json` before using exports. This separate command leaves the library unchanged.
