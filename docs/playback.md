# Optional playback on one computer

**Celbound starts as a tracker.** Fresh installs and upgrades need no playback settings. Skip this guide to keep using the episode guide, watch circles, trailers and **Where to watch** listings.

This experimental option is for one viewer using a private browser on the Docker host. Open Celbound at `localhost` or `127.0.0.1`. Use the same hostname throughout. Railway, cloud servers, custom domains, LAN addresses and phones connecting to another computer are unsupported. Leave playback off there.

The walkthrough was tested in Chromium with simulated providers. The setup clip uses original color frames, quiet tones and English captions. Other browsers, multi-track playback and live cross-origin access need separate verification. A phone or installed app pointing at another host stays in tracking mode. Live browser delivery from a personal Real-Debrid account remains unverified. After connecting, you can check the player with a local sample that uses no provider media. Even a successful connection cannot guarantee a playable episode.

## Before connecting an account

- Use only files you have permission to play. You need your own active Real-Debrid subscription and a matching, ready file already in your account. Celbound includes no subscription, episodes or viewing rights.
- Review the [provider’s terms](https://real-debrid.com/terms), account limits and charges. Generating a link or playing a file can use your allowance and leave account history. Keep account tokens and playback links private.
- [Connect TMDB](../README.md#connect-the-catalog) for episode identification. A deliberate lookup sends public identifiers to TMDB and the IMDb series ID, season and episode number to Torrentio. These requests can reveal what you want to watch.
- Your browser contacts Real-Debrid directly. It checks account access and file availability, then obtains a temporary link for a matching file. Video travels from the delivery host to your browser. The Celbound server receives playback progress. It needs no Real-Debrid token.

## Enable setup on local Compose

1. Complete the [ordinary installation](../README.md#quick-start) first. On an existing installation, use a release that includes this guide. Follow the [upgrade procedure](recovery.md#upgrade-or-troubleshoot) before changing versions.
2. [Select the Compose file](compose.md#select-the-compose-file) and restore your original project, port and private file settings. [Check the installed image](compose.md#check-the-installed-image). Stop if the image IDs differ.
3. Edit the private `instance.env` named by `CELBOUND_ENV`. Add the following nonsecret setting on its own line. Keep both sign-in values intact. The installer leaves this setting out. Exporting the flag in your shell has no effect on the supplied Compose service.

   ```dotenv
   CELBOUND_CINEMA=1
   ```

4. Recreate the service from its installed image. A simple restart keeps the old environment.

   ```bash
   docker compose up --detach --force-recreate --wait --no-build --pull never celbound
   ```

5. [Check health and sign in](compose.md#check-and-restart) on this computer. Open **Settings → Playback**. A healthy server confirms the tracker started. The account is still disconnected.

## Connect and test the player

1. In a private browser session, sign in to [Real-Debrid](https://real-debrid.com/) and locate your personal API token. It grants access to your account. Paste it only into the masked **Real-Debrid API token** field in **Settings → Playback**. Never put it in an environment file, build argument, chat, URL or support report.
2. Choose **Connect Real-Debrid** or **Cancel connection** while waiting. Look for **Real-Debrid is connected in this tab**. The tab holds the token in memory for at most two hours. Reloading or closing the tab clears it sooner. Your provider token can remain valid independently.
3. Select **Test player** to open the local sample. Press **Play**. Over 12 seconds the screen changes from blue through red and green to orange. Each color has a higher tone and a matching English caption. Try mute, pause, seek and resume. Switch **Subtitles** to **Off**, then close the player. This test uses a bundled WebM and a caption file. It creates no watch marks, resume positions, research events or provider activity.
4. Choose **Audio** and **Subtitles**, then **Save playback**. Japanese, English and Hebrew depend on available tracks. You can also select **Original** audio or **Off** for subtitles. **File audio** means the browser can use the file’s default audio without confirming its language.

The player offers only tracks the browser exposes. In our Chromium test, the browser played a file with multiple audio tracks and embedded subtitles but offered only **File audio** and **Off**. Review the warning and press **Play** if that works for you. Default choices persist. An episode override lasts for this tab’s connection.

The setup screens below use a simulated account. The bundled clip tests captions and sound independently of the tracks that a provider file may offer.

| Connect in Settings | Check the connection | Test the local clip |
| --- | --- | --- |
| ![Empty API token field and Connect Real-Debrid button](media/playback-empty.png) | ![Audio and subtitle defaults with Test player and Disconnect](media/playback-connected.png) | ![Playback test paused on the red frame with an English caption](media/playback-sample.png) |

## Find and resume an episode

In a fictional library, episode 6 of _Rooftop Post_ is halfway through. The watch circle and playback control act separately.

| What you want | What to do |
| --- | --- |
| Check episode 6 | Use the magnifier in the episode row, or open **Where to watch** for **S01E06** and choose **Find a stream for S01E06**. Verify the title and episode. If the file is ready and you have permission for ad-free playback, confirm and select **Play**. Repeat the lookup after reconnecting. |
| Change tracks for this episode | Start the lookup from **Where to watch**. When a match appears, close the confirmation to reveal **Celbound player**. Set audio and subtitles, then choose **Play** or **Resume** and confirm. Review any missing-language prompt before playing. |
| Continue at 09:42 | Choose **Resume S01E06 at 09:42**. Celbound resumes only the same file edition with matching duration. Another cut starts fresh. |
| Watch episode 4 again | Pick episode 4 in the episode guide and use **Replay** when available. Replaying a watched episode adds no second mark. |
| Correct a mark | Select **Undo** on the completion message, or use the usual watch circle. A later attempt must earn completion again. |

Tap the picture or use the button beside the timeline to pause or play. Opening a player or jumping to the credits cannot mark an episode by itself. This player uses measured completion and needs **85% unique played time**. Repeated sections count once across sessions for the same cut. Above 256 separate ranges the longest are retained, which can undercount playback. Only a future integration known to report position alone can earn **estimated** completion on a confirmed pause, stop or end at 85% or later, including after seeking. Missing measurements on a measured player never trigger this estimate.

**Trailers.** While Cinema is connected, select **Watch on YouTube** to open a trailer externally. The ordinary tracker retains its inline trailer option when Cinema is disconnected or disabled. [YouTube can serve ads in privacy-enhanced embeds](https://support.google.com/youtube/answer/171780?hl=en). A trailer never counts as episode playback.

## When playback fails

If a stream is missing or the player fails, choose **Where to watch**. From Up Next or the guide, this checks the same episode against your library before showing regional listings. From an open directory it returns to your existing selection. Opening listings never requests another playback link.

| Symptom | Next step |
| --- | --- |
| No Playback section | Check the local hostname, release and exact flag in the private file. Recreate the container and reload. |
| No Play action | Connect in this tab and request a lookup for an aired regular episode. Use **Where to watch** if the identity or edition is uncertain. |
| Expired or denied access | Check your account and subscription directly with the provider. Reconnect privately when authorized. |
| No ready match or uncertain source health | Use service listings. Celbound skips automatic preparation of uncached files. A seeder count cannot establish readiness. |
| Missing language | Review the tracks exposed by your browser. Choose an acceptable track or leave the player. |
| Unsupported file, stalled video or seek failure | Only trusted direct MP4 or WebM files with compatible codecs and seeking are candidates. Use the listings if your browser cannot play the file. |
| Provider unavailable or rate limited | Wait before another lookup. Check account history before requesting another link. |
| Progress is stale | Close the older player, reload the latest library state and open the exact episode again. A newer session or manual edit can invalidate an earlier save. |

Use the message at the failed action to diagnose playback. Keep browser request traces, screenshots containing account details and generated links private.

## Disconnect, erase or disable

- **Erase resume data.** While connected, choose **Erase saved positions** and confirm **Erase positions**, or cancel with **Keep positions**. This clears saved positions, played intervals and playback sessions for the library. Ordinary watch history and language defaults remain. [Recommendation research](recommendation-research.md) has separate consent and erasure controls.
- **Disconnect this tab.** Close the player and choose **Settings → Playback → Disconnect**. With unsaved changes, choose **Discard playback edits and disconnect**. Disconnect every open tab before disabling or restoring. If server sign-out fails, the local token is cleared. Reloading does not retry server cleanup. The server grant expires two hours after issue. Its hash and timestamp may remain until the next cleanup. Revoke the token separately in your Real-Debrid account and check any existing transfers or account history there.
- **Disable setup.** Disconnect first. Remove the `CELBOUND_CINEMA` line from the private file, repeat the recreate command above and reload. Watch marks, paused or dropped shows, votes, service settings and any retained positions survive. Backups keep their own copies. Review [recovery](recovery.md) before restoring one.
