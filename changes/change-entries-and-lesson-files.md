bump: minor

- **Pull requests no longer edit `VERSION` or `CHANGELOG.md`.** 96% of the crew's pull requests here
  edited `CHANGELOG.md` and 87% `VERSION`, so any two that waited together conflicted and Patch was sent
  to merge main in. A pull request now adds one file under `changes/` with its changelog bullets
  (`changes/README.md`). When it lands, the release workflow finds the entries added since the last
  version's tag, raises the version by the largest `bump:` among them (patch unless one says `minor`),
  writes `VERSION` and `CHANGELOG.md` into a release commit on top of main, tags it and moves `v1`. Main
  is not written, so the release commit belongs to its tag: read the current changelog at `v1`. A
  `VERSION` raised by hand above the last release is still released as written (a major release). A pull
  request from before this that wrote its own `CHANGELOG.md` section still releases: its bullets go under
  the next version.
- **One file per lesson.** Patch's and Rocket's lessons were appended to `.github/agents/LESSONS.md`, the
  one file every repo's pull requests then fought over (11% to 26% of them touched it). A lesson is now
  saved as its own file in `.github/agents/lessons/`, and every brief reads that folder along with
  `LESSONS.md`, which keeps what it already holds and is never added to. Nothing to change in a repo.
