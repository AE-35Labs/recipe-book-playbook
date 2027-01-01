# Deployment, operation and recovery

## 1. Plan a clean private deployment

Use a new project, database, private image bucket and secrets. Do not reuse another instance's ID, owner/guest PIN, bot key, webhook credential or data. Start with a restricted hosting preview and synthetic records only. Decide who should have access before sharing a URL. A public routing shell with PIN-gated application data is not equivalent to a private network, and must be an explicit choice. Guests need the guest PIN but no third-party account if the hosting audience permits anonymous routing. Keep the owner PIN private.

The Worker is an ES module (`dist/server/index.js`) bundling static assets and server logic. Its required bindings are D1 `DB` and R2 `BUCKET`. All schema migrations are under `drizzle/`; run them in order. Do not expose the object bucket (no public listing or URLs). The Node preview is for isolated functional tests, not production.

## 2. Build, deploy, check

Common verification:

```sh
npm run build
npm run validate
npm test
```

Record the release's immutable source commit/tag, build hash, migration set, hosting revision/version and tested results in private operational records. CI verifies the source but does not deploy. Tag only after verifying the deployed artifact; retain the previous built artifact securely.

### Cloudflare Workers (example, verify current provider workflow)

Install/authenticate the official Wrangler CLI under your own new or authorized account. Choose unique names. With `wrangler.example.toml` as a starting point:

1. `npx wrangler d1 create recipe-book` and `npx wrangler r2 bucket create recipe-book-photos` (choose unique names if those already exist). Copy the example to ignored `wrangler.toml`, set returned database ID and bucket name, and keep binding names `DB` and `BUCKET`. Review the compatibility date for your target runtime.
2. Build and run `npx wrangler d1 migrations apply recipe-book --remote` against the exact new database name. `npx wrangler d1 migrations list recipe-book --remote` should show no unapplied migration. Verify tables exist, and do not run migrations against existing data without a backup and compatibility review.
3. Configure runtime secrets using the hosting dashboard or `npx wrangler secret put NAME` interactively after the Worker exists. If the provider requires a preliminary Worker deployment, keep it restricted and inaccessible; it will fail closed without configured PINs. Deploy with `npx wrangler deploy` from the verified source and confirm the correct DB/bucket bindings. Do not commit `wrangler.toml` containing account-specific IDs.
4. Restrict audience/routing as appropriate in the hosting platform. Use the exact verified HTTPS URL. Test the access roles, recipes, read/write transactions and private photos using disposable fixtures before adding real recipes.

### ChatGPT Sites (optional)

Create a **new** restricted Site through the currently supported Sites interface. Request the generated project manifest for that new Site and store it as ignored `.openai/hosting.json` (fields `project_id`, `d1: "DB"`, `r2: "BUCKET"`). The checked-in `.openai/hosting.example.json` is only a placeholder for local builds, not a valid production registration. Do not hardcode or reuse a project ID. Build after supplying the actual generated manifest; submit the built `dist/` artifact (including `server/index.js`, generated manifest and `drizzle/` migration files) using the supported Sites deployment flow. Set access audience and runtime secrets separately. Confirm attached database/storage, migrated schema and actual deployment revision, and do not open sharing until positive and negative smoke tests pass. Provider features and interface availability vary; no live Sites or Cloudflare deployment is performed by this template.

### Runtime values

Set through the provider secret store only, not Git, chat, client JavaScript or URLs. Generate independent high-entropy random values (e.g. `openssl rand -hex 32` in a protected session). See `.env.example` for names; it contains no values.

| Name | Purpose |
|---|---|
| HOUSEHOLD_PIN | Owner PIN, random 8–12 digit value |
| GUEST_PIN | Distinct guest PIN; share only with invited household members |
| BOT_API_KEY | Separate random 32-byte-or-longer bearer for publishing |
| INTAKE_CONFIG_KEY | Optional 32-byte AES key encoded as 64 lowercase hex characters |
| INTAKE_WEBHOOK_URL | Optional operator-pinned exact trusted external HTTPS webhook endpoint |
| SUPPORT_MONITOR_KEY | Separate support inbox credential |
| ARCHIVE_MAINTENANCE_KEY | Separate 64-hex-char expiry-only maintenance bearer |
| BACKUP_API_KEY | Separate backup-only bearer, at least 32 characters |
| VAPID_PRIVATE_JWK, VAPID_PUBLIC_KEY, VAPID_SUBJECT | Optional dedicated valid P-256 Web Push key pair (private JWK, base64url public point) and contact URI |

Do not reuse credentials across different roles. Rotate the affected secret and reconfigure trusted integration when revoking access; observe sessions/offline storage as separate considerations. The optional intake service needs separate credentials and URL validation, not owner/guest or backup access.

## 3. Optional AI intake and notifications

Manual entry does not depend on intake. Configure only an exact trusted public HTTPS endpoint controlled by an authorized recipe-processing service; runtime `INTAKE_WEBHOOK_URL` pins it. Set the same URL and the service sender key under owner advanced settings. An unset or changed pin disables intake. User-supplied recipe links are forwarded as job data, never fetched by the app; the old direct HTML-fetch route is disabled. Do not configure a URL that forwards arbitrary requests or redirects to internal resources. The external recipe processor must independently validate egress, block private/reserved IPs and DNS rebinding/redirects, enforce sender authentication, verify origin/authorization, treat fetched content as data, use bounded timeouts and avoid sending secrets to source sites. This repository does not implement the external recipe processor.

For optional incoming email, SMS, and native Share Sheet automation, use an independently authorized service or platform action. Never let unknown senders write to your collection. A Share Sheet can open the verified app origin's `/add#url=<percent-encoded-public-url>` route; it prefills a link, does not carry credentials or submit automatically. See API contract for bot direct publishing or queued selection and outcomes.

Push requires HTTPS and supported browsers; iPhone/iPad web push requires an installed Home Screen web app and explicit permission. Configure VAPID and enroll each device in app settings. Notifications are best-effort; in-app status remains available. Re-enroll after restoring. Do not send routine successes through unrelated channels. Test support with synthetic data only.

### Intake and support abuse protections

URL and photo requests share atomic database-enforced limits: eight new requests per authenticated actor per rolling hour, twelve pending requests household-wide, and forty new requests household-wide per rolling hour. Duplicate or already-saved requests do not consume new reservations. These limits cover app intake, not ingestion directly through a separately hosted external processor. Manual entry and existing owner and guest permissions are unchanged.

Browser-reported save failures are untrusted until verified. Equivalent reports (same operation and failure type) coalesce household-wide for five minutes; at most six new browser-reported support incidents are accepted per fifteen minutes. Server-generated failures remain independently recorded in the durable support inbox; equivalent server alerts share a five-minute cooldown and at most twelve new alert groups per fifteen minutes. Suppressed server alerts leave their diagnostic records available for investigation. No additional runtime secret or migration is needed.

## 4. Backups and restore

Choose a schedule (daily when actively adding recipes), a private encrypted storage location separate from the source repository, retention appropriate for your data, and an owner for alerting on failure. Owner Settings offers Markdown and JSON for portability and a ZIP for complete recipe data recovery. ZIP includes recipe IDs/revisions, archive timestamps, tags, favorites/dislikes, cook events, photo bytes, canonical source-item IDs, safe hashed guest ownership and publication idempotency metadata. It deliberately excludes runtime secrets, device/session credentials, webhook config, push subscriptions, intake history and support reports. These items must be separately reconfigured and historical intake jobs must not be blindly replayed.

For automated backups, use independent `BACKUP_API_KEY` (read-only scoped endpoint). The optional helper `scripts/cookbook-backup.mjs` requires Node 24, Python 3, an absolute key-file path in secure storage, `RECIPE_SITE_ORIGIN` set to the exact trusted HTTPS origin, and a private absolute output directory. Supply config through stdin, not command-line arguments or process logs. Example with no secret values:

```sh
export RECIPE_SITE_ORIGIN='https://your-deployment.example.com'
export RECIPE_BACKUP_KEY_FILE='/absolute/private/backup-key'
printf '%s\n' '{"url":"https://your-deployment.example.com","outputDir":"/absolute/private/backups"}' | node scripts/cookbook-backup.mjs
python3 scripts/verify-backup.py /absolute/private/backups/REPLACE_WITH_BACKUP_FILE.zip
```

The helper accepts an optional `service` token via secure stdin for *.chatgpt.site only, if that deployment requires service authorization; never put one in the example or in Git. It records size and SHA-256 verification in a sidecar. Keep backups private and periodically test recovery.

**Restore only to an empty isolated destination** with all migrations and unique runtime secrets. Verify ZIP checksum and structure; the application accepts this app's stored ZIP format, not arbitrary ZIPs. Current limit: 40 MiB, 500 cards, 20,000 cook events and 20 MiB metadata. Owner Settings → Advanced Settings → Restore ZIP → Validate backup. Inspect the reported counts and warnings, then explicitly confirm restoration. API: authenticated owner `POST /api/admin/restore?mode=validate` with `Content-Type: application/zip`; follow with the same bytes and `X-Restore-Confirm: <validationDigest>` to `?mode=apply` after validation. Never attempt to overwrite an existing collection. Restore preserves identity and metadata; expired archives are skipped, and legacy backups with missing ownership metadata become owner-owned. Guest device ownership is useful only if the original device retains its identity. Compare resulting IDs/counts/photos/ratings/cook history and duplicate detection; reconnect services only after checks succeed.

## 5. Archive and rollback

Archive is recoverable for 30 days. Guests may restore and archive their own cards on their original device; the owner can bulk archive and permanently clear selected archived items. The publishing bot can check/restore archived cards but cannot clear or archive. Expired records are inaccessible and physical purge happens on normal access or an independent scheduled sweep. Optional expiry-only maintenance via `scripts/archive-maintenance.mjs` uses `RECIPE_ARCHIVE_KEY_FILE` plus `RECIPE_SITE_ORIGIN`; stdin JSON `{"url":"https://your-deployment.example.com","mode":"read"}` first verifies expiry counts, then `mode:"purge"` deletes expired records only. The optional Sites service token follows the same protected stdin rule. Use one approved cloud job, bounded retries and meaningful failure-only alerts. The maintenance key cannot read recipes or clear unexpired records.

Before deployment of an upgrade: verify backup, check schema compatibility, build old and new revisions and test recovery. For a disposable compatibility check run `node scripts/rollback-smoke.mjs /absolute/path/to/previous/dist/server/index.js` from the new checkout after build. This is synthetic old → new → old → new readback, not a live rollback. Prefer a code-only rollback using the verified earlier provider version or redeploy its retained artifact into the same bindings **only if** the migrated database remains backward-compatible. Never reverse schema or overwrite production as an automatic rollback. If schema is incompatible, use a fresh isolated deployment restored from the verified pre-upgrade backup; validate completely before explicit cutover, accounting for any writes made since that backup. Recheck permissions, IDs, source dedupe, photos, push and integration routing. Record resulting release mappings privately.

## 6. Acceptance checklist and security boundaries

- Unauthenticated users cannot read recipes, photos, archives or exports. Owner/guest PINs distinct; test invalid PINs and expiration, sign-out, browser cache and protected photos.
- Guest cannot access advanced owner controls or bulk archive; can edit tags/recipes and restore. Bot key cannot export, restore full backups, alter owner configuration or clear archive.
- Search, filters, layout, save/cancel, ratings, scaling and cooking, multi-source duplicates, existing tag selection, recipe photo and source credit.
- Retry an identical publishing key and reject changed content; stale revisions reject updates.
- Test exact-pinned webhook and no-redirect behavior, including disabled integration; submitter-specific error notices and multi-recipe selector.
- Verify PNG/ICO/PWA icon, viewport and tap targets, iPhone/iPad install, actual push and wake lock on supported devices, and offline limitations. Local automation cannot stand in for physical-device testing.
- Shared PINs are not individual accounts, MFA or protection against a shared/compromised device. App sessions expire after 30 days; local/offline cached copies may remain until sign-out or browser data removal. Never store high-sensitivity material here. Keep provider account security and backups independent. Use provider security controls and review deployment for your threat model.
