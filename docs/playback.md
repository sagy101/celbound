# Optional browser playback

**Celbound starts as a tracker.** Fresh installs and upgrades need no playback settings. Skip this guide to keep using the episode guide, watch circles, trailers and **Where to watch** listings.

**Already using a hosted installation?** Open its exact HTTPS address in a [compatible browser](#browser-compatibility) on your private device. If **Settings → Playback** is available, [test the player in that tab](#connect-and-test-the-player). You need no Docker installation on the viewing device. Only the operator needs to [enable setup](#enable-setup-on-the-server).

**Playback is experimental. Full episode playback through a live hosted installation remains unverified.**

In a separate Remote Traffic trial, the private server issued one link for an authorized open film that was already available. The player initially blocked a redirect. After the server checked the destination, two Chromium profiles decoded 1080p video and audio directly from the provider. The second resumed at the saved position after a server restart. Seeking past 85% left the episode unwatched. This trial paired real media with a fictional episode in a disposable library. It does not establish availability for any series.

## Browser compatibility

Try a current Chromium browser. The table covers six offline runs on Linux through a local HTTPS proxy with simulated providers. Each browser played a four-second WebM, paused, sought within the buffered video, resumed and saved the second pause position to the library.

| Chromium build (headless) | Desktop | Emulated Pixel 7 with touch |
| --- | --- | --- |
| 160.0.8195.19, headless shell | Passed | Passed |
| 156.0.8078.4, headless shell | Passed | Passed |
| 156.0.8078.4, full browser | Passed | Passed |

We didn’t test physical Android or iOS devices, Google Chrome, Microsoft Edge, Safari, Firefox or WebKit in these runs. The results cover buffered WebM playback only. In a separate local HTTPS rehearsal, Chromium played a permitted 1080p MP4 and resumed after a server restart. That rehearsal used a real media link with simulated catalog and account responses. These runs did not verify speaker output.

**Native MKV playback.** MKV is a container. Your browser and device must decode the video and audio codecs inside it. Subtitle display and track selection depend on which tracks the browser supports and exposes. Celbound does no transcoding. A ready file can still fail to play or lack usable audio or subtitles.

In a separate offline test, Chromium 160.0.8195.19 played a local MKV sample with VP9 video and Opus audio on desktop and in Pixel 7 emulation. Both runs confirmed audio decoding, pause, seek and resume. Both rejected an invalid MKV. We didn’t test a physical phone, audio track selection, subtitles or provider delivery in this trial.

**Browser-mode account check.** In Chromium on a Railway preview, the Real-Debrid API response to the browser’s preliminary request lacked the required cross-origin permission (CORS). A separate check using a second Railway origin also lacked that header. The browser stopped before sending the token. Changing tokens cannot fix this response. Keep browser protections enabled. Use **Where to watch** or review [private Railway mode](railway.md#private-railway-mode) if you operate your own single-user installation.

**Private Railway account check.** The preview server connected to Real-Debrid. One episode lookup stopped before checking account files because no release passed the search filters. Another found matches but no verified ready file. Both offered **Where to watch**. Neither started a transfer or requested a link. The separate film trial above did not test preparation or MKV delivery.

**Test player** uses a separate 12-second clip bundled with Celbound. A successful sample or account connection cannot confirm that a provider file will play.

## Before connecting an account

- Use only files you have permission to play. You need your own active Real-Debrid subscription. Preparing an episode also requires permission to copy it. Celbound includes no subscription, episodes or viewing rights.
- Review the [provider’s terms](https://real-debrid.com/terms), account limits and charges. Generating a link or playing a file can use your allowance and leave account history. Keep account tokens and playback links private.
- [Connect TMDB](../README.md#connect-the-catalog) for episode identification. A deliberate lookup sends public identifiers to TMDB. Once TMDB confirms the series and episode mapping, Celbound sends the IMDb series ID, season and episode number to Torrentio. It never gives the index your Real-Debrid token. These requests can reveal what you want to watch.

### Choose how to connect

| Mode | Where the account token goes | What happens on Play |
| --- | --- | --- |
| Browser | Enter it in your trusted Celbound tab. The browser checks your account directly with Real-Debrid. | The browser requests the link. The Celbound server receives neither the token nor the generated link. |
| [Private Railway](railway.md#private-railway-mode) | Seal the private token in Railway. The server checks your account. Celbound never sends the API token to your browser. | If needed, [prepare one file](#prepare-an-episode-on-private-railway) with explicit permission. Once the file is verified ready, the server requests a link with [`remote=1`](https://api.real-debrid.com/). It [checks the delivery headers](#private-railway-link-check) and returns the final URL to your device. |

In either mode, your device downloads video directly from the delivery host. The host sees your IP address and the requested link. Celbound receives file identifiers and playback progress and never relays video.

**Private Railway mode is for the account owner alone.** Any signed-in session can use your allowance. Never enable it on a shared site. The [provider’s terms](https://real-debrid.com/terms) require Remote Traffic for cloud use at extra cost beyond the subscription. Check your allowance before playing. A link request can affect account history even if playback fails.

### Private Railway link check

After **Play** or a successful **Prepare & play**, the server briefly handles the signed link. It sends a HEAD request to the generated HTTPS URL on `*.download.real-debrid.com`. If the host replies with HTTP 302, the server validates the destination against the same HTTPS download-host rule and sends one more HEAD request. It rejects a redirect back to the same URL, a different redirect status or a second hop.

Each HEAD request uses a signed URL without an API token, cookies or a referrer. The delivery hosts see the server’s IP address and the requested URLs. The final HEAD response must return HTTP 200, a `Content-Length` matching the selected file’s byte count and `Accept-Ranges: bytes`. Only then does the server return the final URL. Your browser downloads the episode directly. Keep the URLs private.

## How the browser opens video

Celbound checks the selected file against the provider’s filename and byte count. Chromium’s video element loads the HTTPS link in a separate frame inside the player. No script requests the first byte separately. The file must support seeking. Progress starts when the browser reports a frame through `requestVideoFrameCallback` and confirms that its timestamp falls within a played interval. A paused preview or a jump forward earns no watched time.

The player requires `Cross-Origin-Embedder-Policy: credentialless` to omit cookies on cross-origin video requests and `Referrer-Policy: no-referrer` to suppress the referring page. Its Content Security Policy restricts `media-src` to the final delivery origin. Once the browser starts the video request, it blocks redirects to any other origin. A redirect to another path on the same origin can still play, so you must trust the delivery host. Page scripts cannot inspect the final response headers for this video request or prove that the returned bytes match the selected file.

Use only a Celbound installation and operator you trust. The site supplies the player code and can handle sensitive account data. A proxy that rewrites the frame’s response headers can defeat these protections. Before requesting a link, Celbound checks the player’s policy headers, opens a sandboxed screen and verifies its address and document marker. The browser must support moving the screen without reloading it (`moveBefore`). A separate header check cannot detect an intermediary that changes only the final navigation response.

## Enable setup on the server

For tracking only, leave `CELBOUND_CINEMA`, `CELBOUND_CINEMA_ORIGIN` and `REAL_DEBRID_API_TOKEN` unset. The two setup values below are nonsecret. Set `CELBOUND_CINEMA=1` to enable setup. Without `CELBOUND_CINEMA_ORIGIN`, only `localhost` and `127.0.0.1` on the server computer qualify. Use one hostname throughout.

For hosted playback, set both values and replace the example with your site’s exact HTTPS origin. Use `https://` followed by the lowercase hostname you sign in to. Omit any port (even `:443`), trailing slash, path, query or fragment. Hosted playback requires the standard HTTPS port. Only the configured origin qualifies. An invalid setting disables playback even on localhost.

```dotenv
CELBOUND_CINEMA=1
CELBOUND_CINEMA_ORIGIN=https://celbound.example
```

With no server token, these settings enable browser mode. [Private Railway mode](railway.md#private-railway-mode) additionally requires the secret `REAL_DEBRID_API_TOKEN` and a matching hosted HTTPS origin. Keep the secret out of Compose files, browser settings and source control. On Compose, use the steps below. For remote access, first configure [private HTTPS access](compose.md#first-sign-in).

### HTTPS proxy requirements

Keep the app’s HTTP listener private. Only let a trusted proxy forward requests from the public site. At the proxy that terminates HTTPS, strip client-supplied forwarding headers before setting trusted values.

| Header sent to Celbound | Required behavior |
| --- | --- |
| `Host` | Preserve the configured public hostname, such as `celbound.example`. Omit the port, including `:443`. Rewriting it to the internal host breaks setup. |
| `Forwarded` | Omit this header entirely. Even a matching value disables hosted playback. |
| `X-Forwarded-Proto` | For an HTTP connection to the app, send one lowercase value, `https`. Lists are rejected. |
| `X-Forwarded-Host` | Omit it or send the same public hostname without a port. |
| `Origin` and `Sec-Fetch-Site` | Preserve the browser’s values when present. Playback commands require the exact HTTPS origin. Stripping same-origin fetch metadata can cause a 403. |

Preserve the response headers on **both HEAD and GET** for `/cinema-screen`, including `Cross-Origin-Embedder-Policy: credentialless`, `Referrer-Policy: no-referrer`, `Content-Security-Policy` and `Cache-Control: private, no-store`. A health check and the bundled sample both skip this screen. During authorized episode playback, the signed-in browser should receive 200 for both requests. Keep any request traces private.

### Docker Compose

1. Complete the [ordinary installation](../README.md#quick-start) first. On an existing installation, use a release that includes this guide. Follow the [upgrade procedure](recovery.md#upgrade-or-troubleshoot) before changing versions.
2. [Select the Compose file](compose.md#select-the-compose-file) and restore your original project, port and private file settings. [Check the installed image](compose.md#check-the-installed-image). Stop if the image IDs differ.
3. Edit the private `instance.env` named by `CELBOUND_ENV`. Add the flag for local use or both lines above for hosted playback. Keep both sign-in values intact. The installer leaves these settings out. Exporting them in your shell has no effect on the supplied Compose service.
4. Recreate the service from its installed image. A simple restart keeps the old environment.

   ```bash
   docker compose up --detach --force-recreate --wait --no-build --pull never celbound
   ```

5. [Check health](compose.md#check-and-restart) on the server. Sign in from the viewing browser at the configured address. Open **Settings → Playback**. A healthy server confirms the tracker started. The account is still disconnected.

## Connect and test the player

Before connecting, open **Settings → Playback** and skip the connection controls. No catalog or Real-Debrid account is required. Select **Test player** to open the bundled sample. Press **Play**. Over 12 seconds the screen changes from blue through red and green to orange. Each color has a higher tone and a matching English caption. Try mute, pause, seek and resume. Switch **Subtitles** to **Off**, then close the player. This test uses a bundled WebM and a caption file. It creates no watch marks, resume positions, research events or provider activity.

For episodes, use the instructions for your setup.

- **Private Railway mode.** Choose **Connect Real-Debrid** in this tab. You should see neither a token field nor **Remember this device**. If a token field appears, stop and check the [service configuration](railway.md#private-railway-mode). Never enter the server secret in Celbound.
- **Browser mode.** Continue only where the provider permits direct browser access. On a device you control, locate your personal API token at [Real-Debrid](https://real-debrid.com/). Enter it in the masked **Real-Debrid API token** field. Leave **Remember this device** unchecked for tab-only use, or [save the token in this browser](#remember-this-device) on your private device. Choose **Connect Real-Debrid**.

You can choose **Cancel connection** while waiting. On success, language settings and **Disconnect** appear. Each connection lasts up to two hours. Closing or reloading the tab loses its connection, but the server can retain the session until it expires. Use **Disconnect** before closing the tab to release it promptly. Connect explicitly in each tab even if you stay signed in to Celbound.

To change defaults, choose **Audio** or **Subtitles**, then **Save playback**. Japanese, English and Hebrew depend on available tracks. You can also select **Original** audio or **Off** for subtitles. **File audio** means the browser can use the file’s default audio without confirming its language.

The player offers only tracks the browser exposes. In our Chromium test, the browser played a file with multiple audio tracks and embedded subtitles but offered only **File audio** and **Off**. Review the warning and press **Play** if that works for you. Default choices persist. An episode override lasts for this tab’s connection.

The setup screens below show browser mode with a simulated account. The bundled clip tests captions and sound independently of the tracks that a provider file may offer.

| Start in Settings | Test the bundled clip | Optional connection |
| --- | --- | --- |
| ![Test player, empty API token field, unchecked Remember this device and Connect Real-Debrid button](media/playback-empty.png) | ![Playback test paused on the red frame with an English caption](media/playback-sample.png) | ![Audio and subtitle defaults with Test player and Disconnect](media/playback-connected.png) |

## Remember this device

This option applies only to browser mode. With **Remember this device** checked, a successful connection saves an encrypted copy of your token in this browser profile for this exact site. After reopening Celbound or when your connection expires, choose **Settings → Playback → Reconnect Real-Debrid**. Celbound waits for that action before using the saved token. If you clear site data, use a different profile or change the site address, you may need to enter the token again.

If a saved token is rejected, use **Forget this device** to return to the token field.

If browser storage is unavailable, you can still connect for this tab. A previously saved token may remain on the device.

The browser encrypts the token using AES-GCM and stores the ciphertext and a non-extractable key in IndexedDB. Code running on the same origin can still use the key to decrypt the token. Anyone who can access your signed-in browser profile could reconnect. Leave the box unchecked on shared devices. [Forget the saved token](#disconnect-erase-or-disable) before giving up control of the browser or site. If you lose the device or suspect exposure, revoke the token in your Real-Debrid account.

## Find and resume an episode

Celbound checks ready MP4 and WebM files before ready MKV files, even when the MKV is smaller. It checks details for at most three downloads per lookup. An unsuitable multi-file download can use one of those checks, so the list may omit a ready file.

When several ready files qualify, **Choose a release** shows up to three verified options for the same episode. Select one, check the permission box, then press **Play**. If none is ready, private Railway mode can offer [**Prepare & play**](#prepare-an-episode-on-private-railway) for a release that still needs verification. Switching releases clears that permission. Selecting a row never creates a transfer or marks the episode watched.

The speaker and caption icons reflect your audio and subtitle choices for this episode, including any override.

- A **green check** means this browser offered that language on this release.
- A **yellow question mark** means unverified. Expect this on first lookup. Some browsers play audio without reporting its language.
- A **red cross** means the browser reported losing that language during playback.
- A **gray slash** means you turned subtitles off.

Celbound checks tracks when you open a release with permission. It never opens other releases to fill in the icons. The last observations stay in memory for up to 24 releases on this connection. Disconnecting clears them. The player rechecks tracks on every launch.

Celbound checks MP4, WebM and MKV files against the same identity rules. It requires a verified series and season mapping, the episode code and either the correct release year or a distinctive matching episode title. Unknown release labels, conflicting details and unsafe filenames block a match. If there is no confirmed match, use **Where to watch**.

In a fictional library, episode 6 of _Rooftop Post_ is halfway through. The watch circle and playback control act separately.

| What you want | What to do |
| --- | --- |
| Check episode 6 | Use the magnifier in the episode row, or open **Where to watch** for **S01E06** and choose **Find a stream for S01E06**. Verify the title and episode. For a ready file you have permission to play ad-free, confirm and select **Play**. Repeat the lookup after reconnecting. |
| Change tracks for this episode | Start the lookup from **Where to watch**. When a match appears, close the confirmation to reveal **Celbound player**. Set audio and subtitles, then choose **Play** or **Resume** and confirm. Review any missing-language prompt before playing. |
| Continue at 09:42 | Choose **Resume S01E06 at 09:42**. Celbound resumes only the same file edition with matching duration. Another cut starts fresh. |
| Watch episode 4 again | Pick episode 4 in the episode guide and use **Replay** when available. Replaying a watched episode adds no second mark. |
| Correct a mark | Select **Undo** on the completion message, or use the usual watch circle. A later attempt must earn completion again. |

A lookup checks for a ready file. It never starts a transfer. If no ready file qualifies, private Railway mode may offer [**Prepare & play**](#prepare-an-episode-on-private-railway). If you are unsure, use **Where to watch**. Browser mode still requires a recent seeder measurement for preparation. An undated index report cannot qualify a file in that mode.

Tap the picture or use the button beside the timeline to pause or play. Celbound marks an episode watched once it measures **85% unique played time** for that cut. It checks at periodic checkpoints during playback and when you pause, stop or reach the end. It never estimates completion from the playhead position alone. Repeated sections count once across sessions. Jumping to the credits leaves the skipped section unwatched. If there are more than 256 separate ranges for the same cut, Celbound retains the longest, which can undercount playback.

**If the picture freezes**, pause and check the last scene you saw. Your resume position can follow the audio clock while the picture stays still. Celbound counts played time supported by video frames and allows up to one second after the last reported frame. When frames return, a longer gap stays unwatched until you play it again. Seek back to the last scene you saw. If the video plays without sound, check the audio track promptly. The player can count displayed video even if you hear nothing.

**Optional research.** Playback and resume work with research off. Under **Settings → Recommendation research**, **Include Cinema playback and search diagnostics** starts unchecked. To opt in for everyone using this server, select it, choose **Collect signals**, review the disclosure and confirm **Start collecting**. Navigation and media consent alone leaves Cinema off. Existing playback-only consent leaves search and selection diagnostics off.

With this [research option](recommendation-research.md#cinema-playback) on, a lookup can create a record before you choose **Play** or **Prepare & play**, even if nothing matches. It includes the show and episode IDs, season and episode numbers, lookup type, outcome and counts. For up to five results in provider order, it records the container, resolution category and acceptance or rejection reason. It omits search text, filenames, links, hashes and credentials. Acceptance means the release passed the matching rules. It doesn’t prove the file was ready or selected.

In private Railway mode, the expanded opt-in also covers the menu and your confirmed choice. It can include up to three unnamed options with file container, resolution and reported seeder count when available. It also records the action, number of ready choices and selected position if known. Global cache status stays unknown. A selection cannot prove that playback started. Playback events are recorded separately.

**Trailers.** While Cinema is connected, select **Watch on YouTube** to open a trailer externally. The ordinary tracker retains its inline trailer option when Cinema is disconnected or disabled. [YouTube can serve ads in privacy-enhanced embeds](https://support.google.com/youtube/answer/171780?hl=en). A trailer never counts as episode playback.

## Prepare an episode on private Railway

**Experimental.** The packaged player passed a test with simulated providers, including a restart and resume in a second browser. In the live Railway trial, search found a matching release, but preparation stopped before playback. Keep **Where to watch** available while evaluating this feature.

**Check for a ready file first.** Celbound looks for an exact match in your Real-Debrid account. The [official Real-Debrid API](https://api.real-debrid.com/) documents no global cache lookup. The anonymous Torrentio results used here include no cache status either. An empty ready list says nothing about the global cache.

If no ready file qualifies, Celbound may offer up to three exact matches with **at least five seeders**. Seeders are peers reported to have the complete file. Celbound accepts a measurement up to 15 minutes old or, when no measurement exists, an undated index report. An undated report can be stale. Neither count guarantees availability, speed or a playable file.

1. Check the show and episode. If there are multiple releases, choose one. If you have permission to copy and play this ad-free episode, check the permission box and choose **Prepare & play** once. That action authorizes both preparation and a playback link when ready.
2. Celbound rechecks your account for the exact file. It can use the file if already ready, reuse a matching active transfer or add one transfer and select just that file. It never switches to another release automatically.
3. Keep the dialog open for playback. Celbound checks progress for about two minutes. It rejects transfers with multiple videos or conflicting file details. Once the provider reports the file ready, Celbound verifies the selected file before requesting the [Remote Traffic link](#private-railway-link-check). Video goes directly to your device.

**Closing the dialog or reaching the time limit can leave a transfer running.** Celbound never deletes the transfer or automatically retries the request. Check your Real-Debrid transfers, link history and allowance before trying again. Use **Where to watch** to leave without authorizing another account action.

## When playback fails

**If playback locks during preparation**, check your Real-Debrid transfers and link history before reconnecting in **Settings → Playback**. Celbound blocks further writes on that connection. You can still use **Where to watch**.

Private Railway mode translates recognized [Real-Debrid error codes](https://api.real-debrid.com/) into short messages about file restrictions, unavailable files, invalid transfers, network access, transfer limits or traffic limits. Celbound discards the provider’s message. When the result is uncertain, a transfer or link may already exist. Check your account before taking another action.

If a stream is missing or the player fails, choose **Where to watch**. From Up Next or the guide, this checks the same episode against your library before showing regional listings. From an open directory it returns to your existing selection. Opening listings never requests another playback link.

| Symptom | Next step |
| --- | --- |
| No Playback section | Check the release, flag, exact HTTPS origin and [proxy headers](#https-proxy-requirements) with the operator. A different hostname will not match. Without an origin, use `localhost` or `127.0.0.1` on the server computer. Apply changes and reload. |
| Browser isolation unavailable | Use a current Chromium browser and check that the host preserves the player security headers. Celbound checks isolation support before requesting a link or starting a transfer. Leave browser protections enabled and use **Where to watch** if the check fails. |
| Browser couldn’t complete the account check | The browser may have lost connectivity or the provider may have blocked access from your site. Keep the token private. Try the sample and use **Where to watch**. |
| Private Railway connection or link request failed | Check the active release, exact origin, sealed variable, subscription and Remote Traffic allowance. Review provider history before retrying. Keep the token out of the player and support reports. |
| No episode Play action | Connect in this tab and request a lookup for an aired regular episode. Use **Where to watch** if the identity or edition is uncertain. |
| No saved connection | Check that you’re using the same browser profile and site. If the saved token is unavailable, connect with your token again. |
| Expired or denied access | Check your account and subscription directly with the provider. Reconnect privately when authorized. |
| No confirmed stream | The episode mapping may be missing, no release may have passed the matching rules, or no file may qualify for playback or preparation. Choose **Where to watch**. A seeder count cannot establish readiness. |
| Missing language | Review the tracks exposed by your browser. Choose an acceptable track or leave the player. |
| Preparation stalled or timed out | Review the transfer in Real-Debrid. The seeder report can be out of date. Avoid starting a duplicate. Use **Where to watch**. |
| A link or transfer may already exist | Stop and check your Real-Debrid transfers and link history before reconnecting. Closing the dialog or restoring a backup cannot undo a provider request. |
| Connected, but no first frame | The link may have failed the header check, the player may have blocked a further redirect or the browser may have failed to decode the file. Check your Real-Debrid history before requesting another link. Use **Where to watch**. |
| Unsupported file, stalled video or seek failure | Choose **Where to watch** for the same episode. Celbound never retries the link request automatically. Check your saved position and provider history before requesting another link. |
| Provider unavailable or rate limited | Wait before another lookup. Check account history before requesting another link. |
| Progress is stale | Close the older player, reload the latest library state and open the exact episode again. A newer session or manual edit can invalidate an earlier save. |

Use the message at the failed action to diagnose playback. Keep browser request traces, screenshots containing account details and generated links private.

## Disconnect, erase or disable

These controls leave provider transfers and link history intact. Check outstanding transfers in your Real-Debrid account.

- **Erase resume data.** While connected, choose **Erase saved positions** and confirm **Erase positions**, or cancel with **Keep positions**. This clears saved positions, played intervals and playback sessions for the library. Ordinary watch history and language defaults remain. [Recommendation research](recommendation-research.md) has separate consent and erasure controls.
- **Disconnect this tab.** Close the player and choose **Settings → Playback → Disconnect**. With unsaved changes, choose **Discard playback edits and disconnect**. This ends the current tab’s connection. Disconnect separately in every other open tab. The Railway secret and remembered browser tokens remain in place. In browser mode, the tab clears its in-memory token even if server sign-out fails. Reloading does not retry server cleanup. The server grant expires two hours after issue. Its hash and timestamp may remain until the next cleanup.
- **Forget this device.** In browser mode, after disconnecting, choose **Settings → Playback → Forget this device**. Look for **Saved token removed from this browser.** The token field returns empty for this site and browser profile. Other open connections continue until you disconnect them or they expire. To revoke the token itself, use your Real-Debrid account. Check any existing transfers or account history there.
- **Disable setup.** Disconnect every tab first. In browser mode, forget saved tokens in each profile before disabling setup. Remove `REAL_DEBRID_API_TOKEN` if configured, along with `CELBOUND_CINEMA` and `CELBOUND_CINEMA_ORIGIN`. Removing only the secret on Railway returns you to browser mode after deployment. To disable setup entirely, recreate the Compose service or deploy the Railway change, then reload. Watch marks, paused or dropped shows, votes, service settings and any retained positions survive. Backups keep their own copies. Review [recovery](recovery.md) before restoring one.
