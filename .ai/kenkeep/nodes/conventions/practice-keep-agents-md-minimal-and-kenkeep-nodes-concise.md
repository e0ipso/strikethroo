---
type: practice
title: Keep AGENTS.md minimal and kenkeep nodes concise
description: >-
  AGENTS.md holds only what every task needs. Subsystem knowledge lives in short
  kenkeep nodes that agents load on demand.
tags:
  - documentation
  - kenkeep
  - context
kk_schema_version: 3
kk_id: practice-keep-agents-md-minimal-and-kenkeep-nodes-concise
kk_derived_from:
  - 'f2f219f0-0535-451a-8516-3d58dda94edd:practice:0'
kk_relates_to:
  - practice-keep-comment-prose-terse-and-single-sourced
  - practice-documentation-captures-current-state-only
  - practice-exclude-host-specific-knowledge-from-the-repository-knowledge-base
kk_depends_on: []
kk_confidence: high
---
`AGENTS.md` is loaded into every session, so it holds only what every task needs: commands, rules any change can break, and pointers into the kenkeep knowledge base. Subsystem contracts, rationale, and gotchas go in kenkeep nodes, which agents load on demand.

Keep kenkeep nodes short too. Agents read the nodes they descend into, so a long node costs context on every load. Moving bulk text from `AGENTS.md` into the knowledge base does not remove that cost. Cut it.

<!-- kk:related:start -->
# Related

- Related: [practice-keep-comment-prose-terse-and-single-sourced](practice-keep-comment-prose-terse-and-single-sourced.md)
- Related: [practice-documentation-captures-current-state-only](practice-documentation-captures-current-state-only.md)
- Related: [practice-exclude-host-specific-knowledge-from-the-repository-knowledge-base](practice-exclude-host-specific-knowledge-from-the-repository-knowledge-base.md)
<!-- kk:related:end -->

<!-- kk:citations:start -->
# Citations

[1] f2f219f0-0535-451a-8516-3d58dda94edd:practice:0
<!-- kk:citations:end -->
