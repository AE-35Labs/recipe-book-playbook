# Recipe Book Playbook

A mobile-first household cookbook that can run in a cloud-hosted Worker, with shared recipes, private access, and an optional AI-assisted publishing API. Adapt this implementation to your own household and preferred assistant. No real household recipes, source credentials or deployed account IDs are included.

## Quick start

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
- Scale ingredient quantities in US customary units, with per-serving and batch nutrition, assumptions, equipment, source credit and notes.
- Cook with readable checklists, step navigation, timers and a supported browser's screen wake lock; record completed cooks.
- Share an individual recipe as content without granting access to the cookbook. Add the PWA to a phone or tablet home screen.
- Household PIN access, two roles and scoped API keys; shared favorites/dislikes and bulk tag editing; recoverable 30-day Archive.
- Manual entry works without an AI provider. Optional trusted webhook intake supports links and uploaded recipe-page photos, multi-recipe selection, idempotent publication and private failure notices. AI recipe extraction itself is an external integration, not bundled.
- Download JSON, Markdown or full ZIP backups with images and recovery metadata. Restore a verified ZIP to an empty deployment.
- Light/dark themes, versioned offline app shell and previously opened recipe support; not all features work offline.

## Rebuild with your preferred AI assistant

Copy [the Quick Start prompt](docs/QUICK-START.md) into your preferred coding assistant and give it access to this repository. It explains how to plan, personalize, build, test, deploy and operate the app without sharing a personal account or private recipes.

## Deploy and maintain

Read [deployment & recovery](docs/OPERATIONS.md) before using the app outside localhost. The Worker uses database binding `DB` (D1-compatible SQL) and private object binding `BUCKET` (R2-compatible storage). A Cloudflare Worker/D1/R2 configuration example is included; a new Sites deployment can also use its supported binding/deploy workflow. Hosting services and external bots are optional providers with independent setup and costs. Verify current hosting instructions and availability; this repository's isolated tests are not a claim of hosted deployment or physical-device verification.

See [the publishing contract](docs/API.md) for a provider-neutral integration. Configure a new deployment and fresh secrets rather than inheriting an existing instance. Keep real collections, deployment IDs, keys and private recovery archives out of public Git history.

## License and attribution

MIT. Published under the neutral AE-35Labs identity. Developed with AI assistance; verify behavior and security before using it with your own data. The original icon is included as a self-contained vector and generated raster variants. Recipe sources and photos require their own usage permission and attribution; the code license does not grant rights to third-party content.
