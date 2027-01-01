- **Scout's `next dev` restarts itself before the kernel kills it for memory, and a dead app now says
  why.** In a 4 GB sandbox with no swap, Scout's dev server was killed outright twice in one recorded run
  (no error in its log, just esbuild's "all goroutines are asleep" once its parent was gone), and the run
  was reported as broken. Next caps its own heap at half of the machine's RAM, which ignores a container's
  limit and the Chromium, Firebase emulators and agent running beside it. `start-app.sh` now gives `next
  dev` a heap cap of two fifths of the memory this computer has (the smaller of the RAM and the cgroup's
  limit, `scripts/scout/heap-cap.mjs`), unless the repo's `NODE_OPTIONS` already sets one, so Next
  restarts itself ("approaching the used memory threshold"), which `record.sh` already waits for. When
  the app stays down, `record.sh` now prints how `next dev` ended (its exit status and signal, or that it
  is still running with its server gone), the cgroup's `memory.events` (`oom_kill`), `free -m`, a longer
  tail of `next-dev.log` and any memory-restart line in it.
