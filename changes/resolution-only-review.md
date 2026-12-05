bump: minor

- **After a conflict fix, Iris reads the resolution only.** When Patch merges the base branch in to
  resolve conflicts on a PR Iris had approved, `scripts/run/patch.sh` now tells Agent HQ which files
  conflicted (`conflicted` on its `fixed` report, from `agent-out/conflicts.txt`), and HQ sends Iris with
  instructions that start `Conflict resolution only.`. Her brief makes that the whole review: the merge
  commit (`git show --cc HEAD`, plus `git diff HEAD^2 HEAD` so a side the resolution dropped still shows)
  and the named files, not the PR again and not the base's commits. Before,
  every such merge got a full review of a PR whose own change had not moved: 187 of her verdicts were on a
  head whose only new commit was a merge of main. An HQ that doesn't know the field ignores it.
