---
type: map
title: Harness selection in the CLI versus harness logic in the skill runtime
description: >-
  init/update only validate and record --harnesses; harness-specific behavior
  lives in the skill runtime under src/skill-scripts/.
tags:
  - architecture
  - harness
  - skills
kk_schema_version: 3
kk_id: map-cross-harness-code-abstraction-centralized-in-54-lines-across-3-locations
kk_derived_from: []
kk_relates_to:
  - map-skills-are-auto-loaded-by-intent-matching-not-slash-command-prefix
kk_depends_on: []
kk_confidence: high
---
The CLI (`init`, `update`) writes no harness-specific files; it only writes the shared `.ai/strikethroo/` workspace. `--harnesses` is parsed and validated against `SUPPORTED_HARNESSES` (`src/types.ts`) by `parseHarnesses`/`validateHarnesses` (`src/utils.ts`), resolved against the saved selection by `resolveInitHarnesses` (`src/resolve-init-harnesses.ts`), and persisted as `harnesses` in `.ai/strikethroo/.init-metadata.json`. Skills reach each harness through `npx skills add e0ipso/strikethroo` or a package manager, not through `init`.

Harness-specific behavior lives in the skill runtime under `src/skill-scripts/`: discovery and availability probing (`shared/harness-discovery.ts`, `shared/harness-availability.ts`), per-harness CLI contracts for dispatch (`shared/external-dispatch.ts`), and routing and code review (`route-task-execution.ts`, `code-review.ts`). The `st-*` skill prompts stay harness-agnostic.

<!-- kk:related:start -->
# Related

- Related: [map-skills-are-auto-loaded-by-intent-matching-not-slash-command-prefix](map-skills-are-auto-loaded-by-intent-matching-not-slash-command-prefix.md)
<!-- kk:related:end -->
