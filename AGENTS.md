# Strikethroo

Read and follow the skill instructions in `./AGENTS.local.md` (git-ignored).
In a Cursor Cloud VM, also read [the cloud instructions](.cursor/cloud-instructions.md).
Before editing, start at [kenkeep](.ai/kenkeep/ENTRY.md) and read each relevant branch index and applicable leaves.

The CLI (`init`, `update`, `export profile`, `serve`, `validate`) and seven harness-agnostic `st-*` skills turn work orders into plans, task blueprints and verified execution. See [user docs](docs/) and the [glossary](docs/glossary.md).

Evaluate my claims on their merits. Push back when the evidence warrants it, and explain why.

## Editing rules

- Never edit `skills/` (release only) or `dist-test/` (local build output).
- Before editing `src/skill-scripts/` or `src/skill-prompts/`, read the [design thesis](.ai/kenkeep/nodes/code-review/practice-design-thesis-markdown-is-negotiable-guarantees-are-compiled.md). For prompts, also read [AUTHORING.md](src/skill-prompts/AUTHORING.md).
- Keep negotiable configuration in Markdown. Enforce guarantees in TypeScript, never in hooks.
- `src/skill-scripts/` must never import from `src/validation/` or `src/serve/`. Those two directories may import from `src/skill-scripts/shared/` sparingly and deliberately. `src/web/` must never import from `src/skill-scripts/`.
- Keep frontend libraries in `devDependencies` and `js-yaml` in `dependencies`.
- Bump `CURRENT_WORKSPACE_SCHEMA_VERSION` in `src/metadata.ts` only for incompatible workspace shape changes.
- A Strikethroo profile is a setup package. `execution_routing.profiles` defines routing categories.
- Reserve “phase” for a group of parallel blueprint tasks. Call workflow stages “steps”.
- Document only current behavior except in [the migration guide](docs/migration.md).
- Never bypass Git hooks with `--no-verify`. Pre-commit runs the full suite. Commit messages must omit AI attribution trailers.

## Commands

Build before testing. Integration and e2e tests use compiled output.

```bash
npm run build          # TypeScript, SPA type-check and build, skill bundles and prompts
npx playwright install --with-deps chromium  # once per environment
npm test               # Vitest then Playwright
npm run lint:fix
npm run security:check # CI audit gate
npm run dev            # TypeScript watch mode. Viewer also needs dev:serve and dev:web.
node dist/cli.js init --harnesses claude --destination-directory /tmp/test
```

## kenkeep branches by source

- `src/cli.ts`, `src/index.ts`, `src/update.ts`, `src/profiles.ts`, `src/validation/` → `cli/`
- `src/skill-scripts/` → `skills/` (routing, dispatch, containment)
- `src/skill-scripts/code-review.ts` → `code-review/`
- `src/skill-prompts/` → `skills/prompts/`
- `src/serve/` → `serve/` (including security)
- `src/web/` → `web/` (viewer SPA)
- `.github/workflows/`, `.releaserc.json` → `release/` and `tooling/`
- `src/__tests__/` and fixtures → `testing/`

<!-- >>> kenkeep:kk-index >>> -->
You are required to load [.ai/kenkeep/ENTRY.md](.ai/kenkeep/ENTRY.md), the small curated entry catalog for this repo. Enter there and descend using progressive disclosure principles.

> kenkeep navigation: the injected body above is the root index node, the top-level catalog of branches and root-level leaves. Do not expect the whole knowledge base here; descend on demand. Read the root index node, pick one or more branches whose intent and tags match your task (several branches can be relevant), and read those branch `index.md` nodes. Descend further only where the task needs it, opening only the leaves you have confirmed are relevant. Follow each leaf's `relates_to` and `depends_on` cross edges to reach related leaves in other branches. You decide how deep to go per branch.
<!-- <<< kenkeep:kk-index <<< -->
