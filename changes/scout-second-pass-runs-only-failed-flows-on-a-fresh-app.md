- **Scout's second recorded run now repeats only the flows that failed, on a fresh `next dev`.** On
  SmogSupport (23 flows, 4 GB runner, `next dev` heap capped at 1638 MB), `next dev` restarted itself for
  memory partway through the first run, and three flows failed under it. `record.sh` then ran the whole
  set again on the same server. That compiled every route again and hit the same heap limit at about the
  same point, so the run was reported as "Scout couldn't test this" although the PR's own flows all
  passed. Now the second run starts a fresh `next dev` with `start-app.sh` first (an empty heap and warmed
  pages), even when the app still answers. It then runs only the flows that failed in the first run, all
  of them and not only the unreachable ones, narrowed further by `SCOUT_ONLY_GREP` when HQ set one. Its
  results are merged over the first run's (`second-pass.mjs`), so flows that passed the first time stay
  passed in the PR comment. A flow that fails again on an app that stayed up is still reported as failed,
  and a second run where the app goes down again is still reported as broken.
