# Change entries

Every pull request that changes how the crew behaves adds **one new file here** and leaves `VERSION` and
`CHANGELOG.md` alone. Those two files used to be edited by nearly every pull request (96% and 87% of
them), so any two that waited together conflicted, and Patch was sent to merge main in for nothing.

## The file

`changes/<a-few-words>.md`, a name of your own that no other entry has (the pull request's subject in
lower case with hyphens works). Its content is what the changelog will say, as bullets:

```markdown
bump: minor

- **Scout retries a seed that failed once.** Why it changed and what is different now, in the style of
  the entries in CHANGELOG.md.
```

- `bump:` is optional. Leave it out for a fix or a small change (a patch release, 1.16.1 → 1.16.2). Write
  `bump: minor` for a new capability (1.16.1 → 1.17.0).
- A change nobody running the crew would notice (a test, a comment, this folder's docs) needs no entry,
  and releases nothing.
- Never edit an entry that is already on main: add a new one.

## What happens when it lands

`.github/workflows/release.yml` runs on main. `scripts/release/assemble.mjs` finds the entries added since
the last version's tag, raises the version by the largest bump among them, and writes `VERSION` and
`CHANGELOG.md` into a release commit on top of main. The workflow tags that commit `v<version>` and moves
`v1` to it. Entries that land together are released together.

A pull request opened before entries, which raises `VERSION` and adds its own `## x.y.z` section to
`CHANGELOG.md`, still releases when it lands: any bullet main's `CHANGELOG.md` has that the last release's
doesn't is taken as an entry (a minor one when its section is numbered `x.y.0`), and goes under the new
version rather than the number it was written with, which may already be taken.

The release commit belongs to its tag: main is not written (its ruleset takes pull requests only). So on
main `VERSION` is the last version set by hand and `CHANGELOG.md` stops at 1.16.1. To read the current
changelog, open `CHANGELOG.md` at the `v1` tag.

## A major release

Raise `VERSION` on main by hand in a pull request (say to `2.0.0`). A `VERSION` higher than the last
release is released as written, with whatever entries came with it.
