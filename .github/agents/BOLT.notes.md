- **Never edit `VERSION` or `CHANGELOG.md`.** A change to how the crew behaves adds one new file under
  `changes/` (format in `changes/README.md`): the changelog bullets, with `bump: minor` on the first line
  for a new capability and nothing for a fix. The release workflow works out the version and writes the
  changelog when the pull request lands. A task that says "raise the patch number in VERSION" means this.
- There is no package.json: nothing to install or type-check. `commands.test` in `crew.json` is the check
  (a syntax check of every shell script, then Node's test runner). A new `*.test.mjs` under a folder that
  command doesn't name is not run: add the folder to the command.
