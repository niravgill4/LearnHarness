# Cognera: maintainer handoff for Claude

This is a repository-based orientation for the next maintainer. The previous ChatGPT conversation was not available to its author; pending requests, decisions, and context from that conversation are unknown. Obtain them from the owner before treating this as a complete historical handoff.

## Snapshot and purpose

- Repository: https://github.com/niravgill4/LearnHarness (public; default branch `main`).
- Snapshot inspected: `79e4942495929957977c1476e64b8d4d71d7cc8e` (2026-11-22), “Improve Notebook Pencil input and page saves.” Recheck the current branch and uncommitted changes before working.
- Cognera is an AI study workspace derived from LearnHarness. It supports teaching, practice, learner-provided materials, a notebook and a connected learning atlas. See [README](../README.md), [product direction](../PRODUCT.md), and [teaching methodology](teaching-methodology.md). The latter is the owner's theory, not evidence of measured outcomes.
- The owner wants Claude to take over development. This handoff does not authorize deployment, paid services, access to private learning data, or changes to product direction.

## Start here

1. Inspect the actual branch, worktree, recent commits, open issues and pull requests. Preserve uncommitted work. Ask the owner for the previous chat or its outstanding task if the immediate priority is not otherwise clear.
2. Read [repository agent instructions](../AGENTS.md), [contribution guidelines](../CONTRIBUTING.md), and any more specific instructions for the files involved. The repository asks for design questions and an approved plan before implementation; follow the user's current instructions where they take precedence.
3. Read [development](development.md), [architecture](architecture.md), [security](../SECURITY.md), and the relevant feature docs and code. Plans describe proposals and are not proof that features shipped.
4. Establish a baseline with synthetic data and targeted checks before changing behavior. Report what was verified, what failed, and what remains untested.

## Setup and verification

The project uses Node 26 in CI, Next.js/React/TypeScript, and an Electron desktop shell. Supabase is also present for cloud functionality. Install and prepare the repository:

```sh
npm ci
npm run plugins:setup
npm run dev
```

The development guide explains plugin staging, isolated scratch profiles, provider setup, desktop builds, and security limits. Model-driven sessions require a configured provider and model; keys and provider charges are controlled by the user's setup.

Useful scripts from `package.json`: `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and `npm run desktop:dev`. The test and desktop distribution scripts use shell syntax that may require a Unix-compatible shell on Windows. `desktop:dist` is a signed macOS packaging path, not a generic release command. Consult [development](development.md) and [desktop release](desktop-release.md) for current details. No tests or builds were run in preparing this handoff.

## Code and documentation map

- `app/`: Next.js routes, API endpoints and app entry points.
- `src/agent/`: agent runtime, prompts, tools, providers, and background work. Start with [architecture](architecture.md) and [prompt composition](../src/agent/prompts/README.md).
- `src/core/` and `src/server/`: shared contracts, configuration and server-side functionality; inspect architecture and relevant imports before changes.
- `components/`: interface components; `electron/`: desktop shell; `supabase/`: cloud database resources; `plugins/` and `core-plugins.json`: plugin sources and core plugin configuration; `tests/`: automated tests.
- [Documentation index](README.md) links architecture, plugin contracts, guides, and historical material. [Design](../DESIGN.md) and [product](../PRODUCT.md) describe the current visual direction; preserve established workflows during UI work.
- [Claude Code integration](claude-code.md) describes Cognera's optional use of an external Claude Code CLI as a model provider. That integration is separate from using Claude as the project's developer.

## Recent context from Git history

The inspected `main` head improves Notebook Pencil input and page saves. Earlier commits include a documentation rebrand to Cognera, a cloud model-settings fix, and work described as durable cloud workers and reconnect recovery. Commit titles alone do not establish the current behavior or deployment state; inspect their diffs and tests for the task at hand.

The [notebook plan](notebook-plan.md) and [continuous canvas proposal](notebook-infinite-plan.md) describe intended behavior and acceptance checks. Verify implementation and migration status directly. Synthetic pointer tests do not replace physical iPad/Safari and Apple Pencil testing.

## Cloud and security: verify before claiming readiness

The dated [cloud test readiness audit](cloud-test-readiness.md) says multi-account public testing was not approved at the time and lists isolation, persistence, background-job and end-to-end testing concerns. Subsequent commits may have addressed some findings; neither the old audit nor commit titles prove their current status. Review the actual code, migrations, deployed version, and two-account tests before making readiness claims or exposing a deployment.

The local browser-only development mode has no login and shares its server's data and credentials with reachable clients. Keep it on localhost unless an appropriate independent access gate is in place; see [development security notes](development.md). Use scratch data, fake providers and synthetic examples. Do not commit keys, private study materials, session records, or provider logs. Report security issues privately as described in [SECURITY.md](../SECURITY.md).

## Outstanding information

- The last ChatGPT conversation and any unfinished requests, decisions, screenshots, or acceptance criteria were unavailable.
- The live production configuration, migration state, provider entitlements, real-device test results, and current release readiness were not checked.
- No open issues or pull requests were returned by the connected GitHub search during this snapshot; recheck before starting work.
- No next feature or bug should be assumed from this handoff. Ask the owner for the immediate priority or the missing conversation, then investigate and agree on any consequential changes.
