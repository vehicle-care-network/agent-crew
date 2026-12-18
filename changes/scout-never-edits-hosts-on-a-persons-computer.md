- **Scout no longer tries to edit `/etc/hosts` on a person's own computer.** `start-env.sh` blocks a
  repo's `scout.blockHosts` (and the real hosts behind its fakes) by appending to `/etc/hosts` with `sudo`
  whenever `CI` is set. An Agent HQ installed on a computer runs the crew there with `CI` set, so every
  Scout run of a repo with `blockHosts` stopped at `sudo: a password is required`, and HQ heard only that
  Scout broke. Where `sudo` needs no password it was worse: the line stayed in that person's `/etc/hosts`
  after the run. On those runs (HQ gives each its own folder, `HQ_TMP`) the hosts are now left reachable
  and the log says so; the app under test still has no key for them. A runner where `sudo` would ask for a
  password gets a warning instead of a broken run. Sandboxes and GitHub Actions runners block as before.
