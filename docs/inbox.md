# Optional private inbox

Celbound works without an inbox. Readers can preview and download reports locally. Connecting an inbox adds a separate confirmation for each submission. It never authorizes automatic uploads. Choose a host you trust. Celbound checks the address format but cannot verify how another receiver handles reports. This guide describes the standard Celbound inbox.

## Run a separate receiver

Use a dedicated project with its own HTTPS hostname, volume and owner passphrase. Give it no tracker database, backup credentials or access to the tracker service. Budget for its compute and storage separately. Run one instance.

1. In a clean checkout with the pinned Node and pnpm versions, run `pnpm install --frozen-lockfile` and `pnpm build:inbox`. Deploy only `dist/inbox/server.mjs` with Node 24.24.0.
2. On your own computer, run `pnpm auth:setup --instance "$HOME/.config/celbound-inbox/owner.env"` once. Use a fresh directory outside Git. Store the generated owner passphrase in a password manager. Copy only the value of `APP_PASSPHRASE_HASH` into the receiver's `INBOX_PASSPHRASE_HASH` secret, preserving literal dollar signs. The receiver needs no session secret. Keep the generated files private.
3. Configure the other values below. Start with `node server.mjs` as an unprivileged user behind HTTPS. Restrict direct access to the HTTP listener. Publish a way for readers to reach you privately with a deletion request.
4. Check that `GET /health` returns 200 and that a signed-out visit to `/` shows only a login form. Sign in at the configured address. Sessions expire after 15 minutes or a restart. Changing the hash and restarting replaces the login.

| Receiver variable | Value                                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| `INBOX_ORIGIN`    | Exact HTTPS origin such as `https://inbox.invalid`. Use a lowercase hostname without a port, path or trailing slash. |
| `INBOX_DATA_DIR`  | Absolute path to a dedicated writable volume. Restrict directory access to the service account.                      |
| `HOST`, `PORT`    | Defaults are `0.0.0.0` and `3000`. For a local reverse proxy, bind to `127.0.0.1`.                                   |

## Connect a tracker

Set the **public build setting** `VITE_FEEDBACK_ORIGIN` to the same HTTPS origin before building the tracker. For Docker, pass it as a build argument. Never put a secret in this value. Rebuild without it to remove sending. A missing or invalid address leaves local reports available.

Use the same release for both services. Verify the receiver before enabling delivery on the tracker.

- **Railway** — Keep the receiver in its own project with its own volume. Complete any guided tracker installation first. Set `VITE_FEEDBACK_ORIGIN` on the tracker service and rebuild from the same reviewed release. Do not copy receiver credentials into the tracker.
- **Compose** — Complete first install, then use the commands below to enable sending. Repeat them for every upgrade after [taking a checkpoint](recovery.md#upgrade-or-troubleshoot). Keep the same Compose project, port and instance file. Replace the example origin with your own trusted address. A plain rebuild drops the one-time build argument. The runtime `instance.env` cannot set it.

```sh
docker compose build --build-arg VITE_FEEDBACK_ORIGIN=https://inbox.invalid celbound &&
  docker compose up -d --no-build --wait celbound
```

Use a fictional report to test. In Settings, open Reports, prepare feedback and inspect the exact data and destination. Confirm one send. Expand the report in the owner view and compare the full **Receipt** with the sender’s reference. Restart the receiver to verify persistence, then delete the report. Local downloads should still work when the inbox is offline.

## Privacy and recovery

The public endpoint accepts feedback or a research summary via JSON POST from any origin. The client creates a reference before sending. A reply with the matching receipt confirms delivery. The receipt alone grants no read access. The browser sends no cookies or referrer to that endpoint. The host can still see the reader's IP, browser details and site origin. Disable request body logging and review your hosting provider's access logs and retention.

The receiver accepts up to 20 submission attempts per minute across the instance, with 250 stored reports of at most 16 KiB each. If delivery is unconfirmed, **Retry send** in the same review reuses the reference. Identical retries preserve the original expiry while the report exists. A new review or a retry after deletion can create a new report. Withdrawing permission blocks retries that require it.

Only the signed-in owner can read and delete reports through the inbox interface. For an early deletion request, ask the sender to share their full reference privately, even if delivery was unconfirmed. The list shows only the first eight characters. Expand the report, compare the entire **Receipt** with the reference, then choose **Delete report → Delete permanently** only if they match. Clearing research on the tracker cannot remove delivered copies.

The standard inbox stores readable JSON. Reports expire 30 days after arrival. The receiver purges expired rows on startup, on access and every minute while running. The host controls storage, logs and snapshots. Those copies can outlive deletion. Keep snapshots disabled unless you can enforce the same retention and honor deletions on restored copies.

If the receiver stops, preserve its dedicated volume and restart the same version with the same settings. Verify owner access and stored receipts before reopening submissions. If you restore a snapshot, isolate it first and repeat any subsequent deletions. Never restore the tracker database into this service.
