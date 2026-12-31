# Recipe Book Playbook

A mobile-first household cookbook that can run in a cloud-hosted Worker, with shared recipes, private access, and an optional AI-assisted publishing API. Adapt this implementation to your own household and preferred assistant. No real household recipes, source credentials or deployed account IDs are included.

## Copy and paste the following prompt into your preferred AI:

Give your preferred AI coding assistant the block below and access to this repository. It will guide you through planning, configuring and testing your own cookbook before you approve deployment.

```text
Use the Recipe Book Playbook repository (https://github.com/AE-35Labs/recipe-book-playbook) as the starting point for my own private household cookbook. Read the README, operations guide, API contract, migrations and tests. Before writing code or deploying anything, ask only for material missing requirements: desired name, dietary/tag preferences if any, household role permissions, preferred cloud hosting, whether optional AI link/photo intake or push notifications are wanted, and backup/recovery plan. Do not invent personal data or reuse demo PINs. Propose a concise implementation and deployment plan and wait for my approval.

Build from the existing source rather than redesigning the working app unnecessarily. Keep the interface warm, clean and mobile-first. Preserve owner/guest separation, private storage, explicit-ID revision-checked updates, duplicate protection, optional runtime-pinned webhook intake, archive recovery, scoped backup/restore and export portability. Manual recipes and the bot publishing endpoint must work even without an external intake service. Do not invent macro values, recipe quantities, source attributions or photos. Label estimates and nutrition coverage; use source images only when authorized. Do not create new catalog tags automatically.

Use a new isolated test deployment and unique bindings; generate fresh secrets in the approved hosting secret store and never put them in Git, browser storage, logs or chat. Run the build, validator and all tests; check owner and guest permissions, bot publishing, archive/restore, duplicate handling, backup ZIP recovery, mobile portrait/landscape and offline limitations. Test real integrations separately if enabled. Preserve data and privacy. Do not publish, send invitations, or change production until I approve. Report what you verified and any untested limitations. Provide a short installation guide and a rollback/backup plan.
```

The same prompt is also available in [docs/QUICK-START.md](docs/QUICK-START.md).

## Local quick start

Requires Node 24 and Bash. The app has no runtime npm dependencies.

```sh
nvm use             # or select Node 24 using another version manager
npm run build
npm run validate
npm test
npm run dev
```

Open **http://127.0.0.1:4173**. Disposable demo-only PINs: owner `654321`, guest `123456`. Never reuse these in production. The local preview uses SQLite in memory and ephemeral photo storage; restarting discards its data. Preview recipe examples and nutrition estimates are entirely synthetic. Production starts empty.

## What it does

- Search and filter a responsive photo gallery or list; sort recipes by time, nutrition, title or recent additions.
- Scale grouped ingredient quantities in US customary units, distinguish active prep/cook from passive waiting, and show elapsed time, per-serving/batch nutrition and source versus estimated values. Label serving-suggestion images separately from generated images.
- Cook with readable checklists, step navigation, timers and a supported browser's screen wake lock; record completed cooks.
- Share an individual recipe as content without granting access to the cookbook. Add the PWA to a phone or tablet home screen.
- Household PIN access, two roles and scoped API keys; shared favorites/dislikes and bulk tag editing; recoverable 30-day Archive.
- Manual entry works without an AI provider. Optional trusted webhook intake supports links and uploaded recipe-page photos, multi-recipe selection, idempotent publication and private failure notices. AI recipe extraction itself is an external integration, not bundled.
- Download JSON, Markdown or full ZIP backups with images and recovery metadata. Restore a verified ZIP to an empty deployment.
- Light/dark themes, versioned offline app shell and previously opened recipe support; not all features work offline.

## Deploy and maintain

Read [deployment & recovery](docs/OPERATIONS.md) before using the app outside localhost. The Worker uses database binding `DB` (D1-compatible SQL) and private object binding `BUCKET` (R2-compatible storage). A Cloudflare Worker/D1/R2 configuration example is included; a new Sites deployment can also use its supported binding/deploy workflow. Hosting services and external bots are optional providers with independent setup and costs. Verify current hosting instructions and availability; this repository's isolated tests are not a claim of hosted deployment or physical-device verification.

See [the publishing contract](docs/API.md) for a provider-neutral integration. Configure a new deployment and fresh secrets rather than inheriting an existing instance. Keep real collections, deployment IDs, keys and private recovery archives out of public Git history.

## License and attribution

MIT. Published under the neutral AE-35Labs identity. Developed with AI assistance; verify behavior and security before using it with your own data. The original icon is included as a self-contained vector and generated raster variants. Recipe sources and photos require their own usage permission and attribution; the code license does not grant rights to third-party content.
