# Cognera: detailed maintainer handoff for Claude

## Read this first

The owner wants Claude to take over development of Cognera. This handoff is a map of the public repository and its documentation, not a transcript of previous conversations. **The previous ChatGPT conversation was unavailable**, so its instructions, decisions, unfinished work, and acceptance criteria are unknown. Ask the owner for the relevant conversation or their next priority. Do not invent continuity.

The inspected repository is [niravgill4/LearnHarness](https://github.com/niravgill4/LearnHarness), default branch `main`. The earlier code snapshot was `79e4942495929957977c1476e64b8d4d71d7cc8e` (2026-11-22); the initial handoff was merged in `a0f72b024714633cda45bf60598c6a31d7fa3c40`. Recheck the current head, branch, worktree, pull requests, and CI before relying on this document. Repository facts below were inspected on 2026-12-23, not continuously verified.

The handoff itself does not authorize accessing private learning records, running real provider calls, deploying, publishing releases, enabling billing, changing credentials, or changing the product direction. Obtain the owner's authorization for consequential actions.

## First session: concrete checklist

1. Clone or open the actual repository. Run `git status --short --branch`, inspect remotes, current commit, nearby changes, open PRs and issues. Preserve all uncommitted changes. This handoff was produced through GitHub; no application checkout, live system, deployment, or private account was inspected.
2. Read [AGENTS.md](../AGENTS.md), [CONTRIBUTING.md](../CONTRIBUTING.md), and any more-specific instructions. Repository instructions require design questions and an approved plan before implementation; apply the owner's current instructions where they take precedence. The repository also requires reading the relevant installed Next.js documentation under `node_modules/next/dist/docs/` before framework-facing changes.
3. Read [README](../README.md), [PRODUCT](../PRODUCT.md), [development](development.md), [architecture](architecture.md), and the relevant feature documentation and implementation. Distinguish existing behavior, dated audits, and unimplemented proposals.
4. Ask the owner for the desired next task and missing conversation if needed. Explain any material unknowns. Avoid making broad architectural, UX, storage, provider, or paid-service choices on the owner's behalf.
5. Use a disposable workspace and synthetic data for exploration. Follow [safe local work](development.md#safe-local-work). Establish a baseline, implement a focused change only after scope is clear, and run checks proportional to risk.
6. Report concrete behavior, exact checks and failures, limits of verification, and any decisions needing the owner. Do not represent a simulated, planned, or unverified feature as tested in production.

## Product and experience

Cognera is an adaptive AI learning workspace derived from [LearnHarness](https://github.com/amosblomqvist/learnharness), licensed AGPL-3.0. Its public repository and npm package retain the LearnHarness name in several identifiers; the user-facing documentation calls the product Cognera. See [README](../README.md), [PRODUCT](../PRODUCT.md), [DESIGN](../DESIGN.md), and [LICENSE](../LICENSE).

The documented main journeys are:

- **Teach:** begin with a topic or learning materials, set time preferences, choose teaching methods, undergo probing, review a plan, then learn through explanations and checks.
- **Practice:** solve problems with feedback and optionally submit drawings. The solution appears when a problem concludes; the learner requests the next problem.
- **Notebook:** create organized notes with typed content and vector ink; use a page or notebook as the source for practice.
- **Knowledge / learning atlas:** inspect and navigate linked ideas, sources and sessions. Import and extraction are separate from a session's local-file path attachment.
- **Providers and settings:** configure a connection and Strong, Cheap and Vision model slots. No default model selections are promised. Provider use can incur charges or use subscription quotas.
- **Plugins:** optional capabilities hosted as trusted local code, with core and community packages using the same host contracts.

The owner pinned five ASCII Magic halftone landscapes as the visual direction in [PRODUCT](../PRODUCT.md). That document asks maintainers to retain existing functional layouts and workflows while respecting floating navigation, inset reading surface, unified composer, unboxed assistant replies and neutral learner bubbles. Read actual design files and UI before changing them. The [teaching methodology](teaching-methodology.md) documents the owner's theory, not a clinical or measured learning-outcomes claim.

[Teaching-method selection](teaching-method-selection-plan.md) describes an integrated setup flow and eight method options, while expressly separating future UI concepts such as enforced timers and automatic overlays from the initial integration. Verify the present code and tests before asserting a specific method or interface works.

## Architecture and boundaries

The canonical overview is [architecture.md](architecture.md). At the inspected snapshot:

| Area | Starting points and responsibility |
| --- | --- |
| HTTP and pages | `app/`, including `app/api/chat/route.ts`, `app/api/chats/`, `app/api/notebook/`, and graph/settings/auth routes. |
| Interface | `components/`, notably `chat.tsx`, `session-core.ts`, `graph-view.tsx`, and `components/notebook/`. |
| Runtime composition | `src/server/`, including `chat-handler.ts`, `turn-service.ts`, `turn-runs.ts`, `jobs.ts`, and `stores.ts`. |
| Agent and tools | `src/agent/teacher-agent.ts`, `models.ts`, `tools.ts`, `tools/`, `subagents/`, `prompts/`, and provider integrations. |
| Domain and contracts | `src/core/` contains record projections, graph, input events, settings, questions, plugins and related contracts. |
| Persistence | `src/store/` contains filesystem adapters; `lib/supabase/` contains cloud-related code; `supabase/migrations/` contains schema changes. |
| Desktop and packaging | `electron/`, `electron-builder.yml`, `scripts/build-server.mjs`, [desktop release guide](desktop-release.md). |
| Plugins | `plugins/`, `core-plugins.json`, `src/server/plugin-*.ts`, `src/core/plugin-*.ts`, and [plugin architecture](plugin-architecture.md). |
| Tests and CI | `tests/`, including `tests/browser/`; [.github/workflows/ci.yml](../.github/workflows/ci.yml). |

The server owns agent execution, persisted conversations, background jobs and filesystem storage; the client projects these into UI. The saved record, provider-facing native-message projection and UI view are distinct representations. Read [conversations and turns](architecture.md#conversations-and-turns) before changing transcript or agent behavior.

Important documented invariants include writing learner input before inference, handling partial output and failures without pretending a save succeeded, distinguishing browser disconnect from explicit abort, and reconciling uncertain submissions before resending. Streaming and recovery have their own contracts; avoid replacing them with a client-only transcript. Side questions, compaction and main-turn admission have nuanced persistence and replay rules described in [architecture](architecture.md#side-questions) and [compaction/accounting](compaction-accounting.md). Inspect implementation and regression tests before changes.

Teaching and practice share the turn and persistence path. The architecture document describes prober, teacher and practitioner tools, delayed question results, plan graphs and practice solutions. These are runtime contracts, not merely UI choices. Prompt sources and opt-in user overrides are documented in [prompt composition](../src/agent/prompts/README.md); do not silently overwrite user customizations.

## Storage, privacy, and threat boundaries

Read [development configuration](development.md#configuration), [architecture storage](architecture.md#storage-and-notifications), and [SECURITY.md](../SECURITY.md) before touching data.

- `LH_DATA_DIR` selects the mutable local data root; the documented default is repo `data/`. `LH_AUTH_FILE` selects the auth file; its default is outside that data directory at repo root. Packaged Electron uses separate locations under `userData`.
- Saved local auth uses restrictive filesystem permissions but is **plaintext**, not an encrypted vault. Environment credentials can override saved ones. Never print or commit secrets.
- In web/dev mode, subscription credential files live alongside the auth file; the docs describe process-local refresh coordination and recommend one server per credential directory.
- A scratch data root and empty scratch auth file isolate application records and saved keys, but **are not an OS or credential sandbox**. Ambient environment keys, CLI profiles, broad local file access and external calls may still be available. Use fake providers and synthetic files.
- Browser-only local mode has no login: anyone who can reach it may read or change shared records/settings and start agent turns. Same-origin and host checks are not user authentication. Keep the server local or use a separately designed access gate.
- File tools are read-only but can read broadly under the server user's permissions, subject to path guards. A path attachment is not a guarantee that content stays on-device; agent-read material can go to the configured provider. Do not expose personal files or provider credentials to experiments.
- Plugins are trusted local code, not sandboxed untrusted extensions. Backend code runs in the Node server and frontend code in the application page. Do not treat plugin host contracts as filesystem/network isolation.
- Do not commit actual chats, learning records, course materials, screenshots containing private data, provider traffic, API keys, auth files, or debug captures. Use synthetic fixtures.
- Security issues should be reported privately using the procedure in [SECURITY.md](../SECURITY.md), not in a public issue or PR.

## Providers, model behavior, and costs

[Getting started](getting-started.md#connect-models), [custom providers](custom-providers.md), [Claude Code](claude-code.md), and [accounting](compaction-accounting.md) describe supported setup. The documented choices include provider API keys, subscription connections for ChatGPT/GitHub Copilot/Grok, an OpenAI-compatible endpoint, and an optional external Claude Code CLI. Subscription routes are documented as not silently falling back to API-key billing. Verify current product behavior and provider terms before changing this.

The external Claude Code integration is **not** the same as Claude taking over development. The application launches a separately installed CLI, controls its own tool loop, and uses a token-protected local MCP bridge. CLI authentication, routing and billing are external. The documented minimum version check establishes only a version, not authorization, quota, policy compliance, or successful inference. CLI aliases are not pinned underlying models. Do not bypass admission checks or claim guaranteed subscription-only billing.

Strong/Cheap/Vision selections and role overrides are settings, not a promise that every model supports every modality. Notebook handwriting or embedded images require an image-capable conversation model for meaningful practice. Dictation uses Deepgram token minting and sends audio from the browser to that service. Research/search may use external services; review the user's configuration and authorization before actual calls.

Debug flags can save provider events or background request/results containing private material under the data root. They are off by default according to the development guide; do not enable them against real content without informed authorization.

## Notebook: entry points, persistence and recovery

Start with [notebook setup](notebook-setup.md), `app/notebook/`, `app/api/notebook/`, `components/notebook/`, and `lib/notebook*.ts`. The route and documentation describe typed notes, vector handwriting, an expandable canvas, zoom/pan, local drafts, backups, print/PDF and practice from note snapshots. The earlier [notebook plan](notebook-plan.md) and [canvas proposal](notebook-infinite-plan.md) contain intended acceptance checks and additional ideas; do not treat every proposal as shipped.

The documented modes are distinct:

- **Local:** without Supabase configuration, notebook records use the local data root and do not sync across devices.
- **Cloud:** apply the existing notebook migrations and authenticate; notebook assets use a private bucket and ownership policies. The guide describes versioned page saves. Check actual migrations and target environment; a repository migration is not proof it was applied to a live project.
- **Recovery:** browser IndexedDB drafts are scoped to the local workspace or signed-in account, but browser storage can fail or fill. Stale versions should be refused rather than overwriting newer work. Back up a retained local draft before replacing it.
- **Export:** backups are structured and include editable ink and image content; restore replaces the current notebook library after confirmation. Treat restore and deletion as destructive operations requiring explicit user authorization.

Focused tests include `tests/notebook.test.ts`, `notebook-database.test.ts`, `notebook-camera.test.ts`, `notebook-practice.test.ts`, and browser scripts in `tests/browser/`. See the setup guide for commands and test prerequisites. Test ownership, conflicts, reload/recovery, image policies and negative/expanded coordinates as relevant. Synthetic browser pointer events do not establish real Apple Pencil/palm-rejection behavior; validate separately on physical iPad/Safari when required.

## Cloud, migrations, and readiness

Cloud-related code lives under `lib/supabase/`, `app/api/internal/cloud-worker/` and associated routes. The snapshot includes migrations:

1. `20261113000000_cloud_migration.sql`
2. `20261114000000_full_cloud_storage.sql`
3. `20261116000000_notebook.sql`
4. `20261118000000_cloud_runtime.sql`
5. `20261118010000_account_graph.sql`
6. `20261122000000_notebook_page_saves.sql`

Treat these filenames as a navigation index, not permission to apply migrations. Inspect dependencies and deployment state; never reset a database or change production configuration without authorization. `scripts/cloud/` includes isolation, graph recovery, lease, reconnect, queue and production verification scripts. **Read every script before running it**: names do not prove that it is read-only, synthetic, harmless, or free of provider costs.

[Cloud test readiness](cloud-test-readiness.md) is an audit dated 2026-11-17 that explicitly did not approve multi-account public testing and identified isolation, settings, graph, streaming, background-job, persistence and end-to-end concerns. Later history includes a commit named “Complete durable cloud workers and reconnect recovery” and later migrations. This handoff did not determine which audit findings were resolved. Compare actual code, tests and deployment before making any current readiness or isolation claim.

For changes involving cloud identity or storage, verify authorization on reads, writes, updates, deletion, background work, streams and media with separate synthetic accounts, plus failure, conflict and reconnect paths. Do not infer isolation from authentication alone. Do not publish real account data or secrets in issue reports or logs.

## Plugins and extensions

[Plugin architecture](plugin-architecture.md), [authoring](plugin-authoring.md), [contracts](plugin-api/), and `examples/plugins/` are the authoritative starting points for a particular checkout. At the snapshot, `core-plugins.json` selects Flashcards, Coding Questions, Drawing Pad and Rich Code Blocks. New core and community plugins start disabled, with choices stored separately. Core code and writable user data live in different locations.

`npm run plugins:setup` prepares local SDKs and installs locked source-plugin dependencies. Supported `dev` and `build` scripts stage core bundles; raw Next invocations do not automatically provide that preparation. Plugin changes may require rebuild and server restart. Avoid editing generated SDKs, bundles, `node_modules`, or copied runtime output as the source of truth. Keep domain-specific behavior in plugins where the architecture intends it; preserve host-owned identity, persistence, admission and native session contracts.

## Setup, checks and operating safely

The [development guide](development.md) and CI use Node 26:

```sh
npm ci
npm run plugins:setup
npm run dev
```

No provider key is required to open the interface, but model-driven sessions require configured connections and model slots. For desktop development, the documented command is `npm run desktop:dev`. Production build uses `npm run build`, which stages plugins before Next. Use a dedicated synthetic data root and auth file; see the guide's platform-specific environment syntax. Commands using `NODE_ENV=test ...`, inline environment variables, `rm -rf` or Bash expansion may not work in PowerShell without adjustment. Avoid executing destructive cleanup on a workspace with user data.

Core validation commands:

```sh
npm run typecheck
npm test
npm run lint
npm run build
```

Select focused tests for the actual change, then broaden for shared behavior or risk. CI's quality job runs typecheck, tests and lint on Ubuntu after setup. Its standalone matrix runs native renderer tests, builds, provider-runtime smoke checks, server assembly and Electron smoke checks on macOS arm64, Windows x64 and Linux x64. Review the actual workflow for current commands. Real-device, real-provider and multi-account verification are separate from synthetic automated tests.

### CI observations at handoff

On 2026-12-23, the [CI run for the inspected code head](https://github.com/niravgill4/LearnHarness/actions/runs/45071703270) showed failure overall. Its standalone jobs for Linux, macOS and Windows were successful; the quality job passed typecheck, its test step was marked cancelled, and lint was skipped. This does not establish why the test step was cancelled or whether tests/lint would pass. Runs on the later documentation branch and merge commit were queued when inspected. Check current Actions and job logs before drawing conclusions; no checks were run locally for this handoff.

## Releases and deployment

The [desktop release guide](desktop-release.md) distinguishes development, local packages, manual rehearsal, and tag-driven draft releases. At the snapshot, macOS releases require signing and notarization, Windows installers are unsigned, and Linux produces AppImage and deb packages. Target-specific builds must run on their respective OS because Next traces native dependencies. Review the release guide and workflow rather than assuming `npm run desktop:dist` is portable; it is documented as the signed macOS local path and removes generated build directories.

Manual workflow dispatch is documented as an unsigned rehearsal; tag workflows prepare draft releases rather than publishing automatically. Verify current workflow, secrets, artifacts, update metadata and user approval before any external release or deployment. A smoke test or successful build alone is not proof of real provider use or production safety.

## Recent history and known gaps

- `79e4942`: “Improve Notebook Pencil input and page saves.”
- `723aefb`: “Rebrand GitHub documentation for Cognera.”
- `e275e6e`: “Fix cloud model settings after onboarding.”
- `22589d2`: “Complete durable cloud workers and reconnect recovery.”
- Earlier history includes teaching-method selection and Cognera onboarding work. Commit messages describe intent; inspect diffs, source and tests before asserting results.
- At the original handoff snapshot, connected GitHub search returned no open issues or pull requests. The handoff PR was subsequently created and merged; check current open work.
- Unknown: previous conversation and pending task; any local work on other machines; current production build and migration state; live provider accounts/billing; physical device results; whether old cloud-audit concerns are resolved.
- No deployment, account access, migration, release, provider inference, code execution, application test, or local build was performed while preparing this expanded handoff.

## Suggested prompt for the owner to send Claude

> Read `docs/claude-handoff.md`, the repository instructions and relevant architecture/development documentation. Inspect the current branch, uncommitted work, latest CI and source. Give me a concise assessment of the current state and ask me what I want to work on first. Preserve existing work, use synthetic data, and do not deploy, access private records, change billing or run production migrations without my permission.
