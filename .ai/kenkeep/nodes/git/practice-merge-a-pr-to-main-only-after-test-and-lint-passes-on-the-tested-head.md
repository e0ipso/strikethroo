---
type: practice
title: Merge a PR to main only after Test and Lint passes on the tested head
description: >-
  Wait for the Test and Lint check, then merge the exact tested commit; confirm
  the branch has no unpushed commits under it.
tags:
  - git
  - github
  - ci
  - merge
kk_schema_version: 3
kk_id: practice-merge-a-pr-to-main-only-after-test-and-lint-passes-on-the-tested-head
kk_derived_from:
  - '8651cd27-45a0-4ed4-86b0-b1b3009c3a46:practice:0'
kk_relates_to:
  - >-
    practice-isolate-concurrent-agent-changes-before-committing-by-excluding-entangled-files
  - >-
    practice-keep-uncommitted-workflow-identifiers-out-of-public-issue-and-pr-text
kk_depends_on: []
kk_confidence: medium
---
To merge a PR into `main` ("merge on green"), wait for the PR's `Test and Lint` check (`.github/workflows/test.yml`) to pass. Then merge that exact commit: `gh pr merge <n> --squash --match-head-commit <sha>`.

Do not rely on `gh pr merge --auto` unless the `main` ruleset lists `Test and Lint` as a required check. Without a required check, auto-merge merges at once.

Before merging, run `git log origin/main..HEAD` and confirm the branch is based on `origin/main` and holds only the PR's commits. A squash merge carries any unpushed commit under the branch into `main` under the PR's title.

<!-- kk:related:start -->
# Related

- Related: [practice-isolate-concurrent-agent-changes-before-committing-by-excluding-entangled-files](practice-isolate-concurrent-agent-changes-before-committing-by-excluding-entangled-files.md)
- Related: [practice-keep-uncommitted-workflow-identifiers-out-of-public-issue-and-pr-text](practice-keep-uncommitted-workflow-identifiers-out-of-public-issue-and-pr-text.md)
<!-- kk:related:end -->

<!-- kk:citations:start -->
# Citations

[1] 8651cd27-45a0-4ed4-86b0-b1b3009c3a46:practice:0
<!-- kk:citations:end -->
