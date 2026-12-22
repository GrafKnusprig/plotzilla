# Keep the README feature list up to date

Update the [`README.md`](README.md) `# Features` section whenever a user-visible feature is added, changed, or removed. Keep descriptions short and use the exact labels shown in the UI. Give each image effect and SVG conversion algorithm one short sentence explaining what it does.

## Feature entries

- Group features under `##` headings such as `## Machine settings`.
- Give every feature a `###` heading with its support range, such as `### Custom print area (v1.0.0 - latest)`. Use the full version in `package.json` for new features, including the patch component even when it is zero (`1.1.0` becomes `v1.1.0`). Keep the original introduction version on an existing feature's heading unless correcting an error.
- List user-facing controls in concise bullets, with control names in backticks. Use `latest` while a feature is supported. If a feature is removed in a new version, keep its entry and close its support range at the version where support ends.

## When to record history

- **No version change:** Update the current description in place. Do not add a history bullet or change the current behavior's version tag. Preserve any older history already recorded.
- **A version change introduces new behavior:** Tag the changed bullet with the new version and `latest`. Move the previous description to a nested italic bullet under it, with its previous version range ending at the new version. The transition version is where the old behavior stops and the new behavior starts. Keep older entries underneath, newest first. Leave unchanged bullets alone.
- **A feature is new:** Add its heading and current description. Do not add a history bullet for behavior that never shipped.

Example, when path smoothing changes in `v2.5.0`:

```markdown
### Path smoothing (v1.0.0 - latest)

- `Intensity` smooths jitter using an adjustable window in millimeters. (v2.5.0 - latest)
    - *(v1.0.0 - v2.5.0) Reduces jitter in imported or traced SVGs while keeping sharp turns. Set it to 0% to restore the original paths.*
```
