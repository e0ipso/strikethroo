---
type: map
title: Strikethroo profiles
description: >-
  Portable setup packages that seed a workspace config/ tree once, through init
  or update --profile, and that export profile produces.
tags:
  - profiles
  - configuration
  - cli
kk_schema_version: 3
kk_id: map-strikethroo-profiles
kk_derived_from:
  - '01a1d485-7c7a-76f1-8bb2-6c2b68220c53:map:0'
kk_relates_to:
  - practice-strikethroo-profile-packages-tolerate-inert-package-root-extras
  - practice-init-refresh-kept-file-keeps-its-old-baseline
  - >-
    map-cli-exposes-only-init-and-serve-commands-all-visualization-management-commands-removed
kk_depends_on: []
kk_confidence: high
---
A strikethroo profile is a setup package: a `profile.yaml` manifest plus a sparse `config/` tree that mirrors `.ai/strikethroo/config/`. `src/profiles.ts` allows only `hooks/`, `templates/`, and `shared/` (flat `*.md` files) and the root files `config.yaml` and `STRIKETHROO.md` under `config/`.

`init` and `update` take `--profile <value>`. The value resolves in a fixed order: an existing directory, then a GitHub `<user>/<repo>` shorthand, then a verbatim git URL. Remote sources are shallow-cloned. `export profile` packages the current workspace `config/` (without the CLI-owned `schemas/`) and validates it against the same contract.

An import seeds the workspace once. The CLI does not fetch the source again on a later refresh; `.init-metadata.json` records only the profile name, source, and the files it supplied.

A strikethroo profile is not an execution profile. Execution profiles live under `execution_routing.profiles` in `config/config.yaml` and select a task's dispatch target.

<!-- kk:related:start -->
# Related

- Related: [practice-strikethroo-profile-packages-tolerate-inert-package-root-extras](../serve/practice-strikethroo-profile-packages-tolerate-inert-package-root-extras.md)
- Related: [practice-init-refresh-kept-file-keeps-its-old-baseline](practice-init-refresh-kept-file-keeps-its-old-baseline.md)
- Related: [map-cli-exposes-only-init-and-serve-commands-all-visualization-management-commands-removed](../skills/map-cli-exposes-only-init-and-serve-commands-all-visualization-management-commands-removed.md)
<!-- kk:related:end -->

<!-- kk:citations:start -->
# Citations

[1] 01a1d485-7c7a-76f1-8bb2-6c2b68220c53:map:0
<!-- kk:citations:end -->
