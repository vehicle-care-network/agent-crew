#!/usr/bin/env bash
# One Scout environment at a time on a computer. Sourced by start-env.sh, start-app.sh and stop-env.sh.
#
# Scout's app and emulators listen on fixed ports (crew.json's scout.port, 8080, 9099) under one emulator
# project. A sandbox or a GitHub runner is made for one run, but an Agent HQ installed on a person's own
# computer runs every mission's Scout there, and two at once can't both have the ports. The second run's
# emulators and `next dev` failed to start, yet "is up" only meant "the port answers", so it went on against
# the first run's app and data: it tested another PR's code, emptied the emulators under the first run's
# flows, both runs' flows changed the same seeded missions, sign-in took three times as long (two browsers
# on one dev server) and timed out, and when the first run stopped its app the second lost it mid-run.
#
# So the environment is taken before anything starts, and given back by stop-env.sh. What is taken is a
# directory (mkdir is atomic), $SCOUT_ENV_LOCK, one per user of the computer:
#   owner  dir=<the checkout it was started from>, run=<pid of the run that started it, when a run's own
#          script did (SCOUT_RUN_PID)>, app= fs= auth=<its ports>
#   pids   what keeps it alive: start-env.sh while it starts, then each server it started
# It is left over, and the next run stops what it lists and takes it, when its run has ended without
# stop-env.sh (it was killed), when its checkout is gone, or when nothing it lists is running any more.
# Anything else on Scout's ports is not Scout's to stop: on a person's computer the run waits for the
# port, anywhere else it ends at once, and either way it says what holds the port and how to free it.

# In /tmp itself, never $TMPDIR: an Agent HQ gives each run a temp folder of its own, and every run on
# the computer has to look in the same place.
SCOUT_ENV_LOCK="${SCOUT_ENV_LOCK:-/tmp/agent-crew-scout-env-$(id -u).lock}"
# Set when the environment was already this checkout's (start-env.sh run again in the same run).
SCOUT_ENV_HELD=""
# Seconds spent waiting so far, so the lock and the ports share one wait.
SCOUT_ENV_WAITED=0

_scout_lock_field() { sed -n "s/^$2=//p" "$1/owner" 2>/dev/null | head -1 || true; }

# Whether the environment is this checkout's.
scout_lock_mine() { [ "$(_scout_lock_field "$SCOUT_ENV_LOCK" dir)" = "$(pwd -P)" ]; }

# Whether a pid is still one of Scout's servers (or start-env.sh itself): a pid written down minutes ago
# may belong to something else by now, and that is never Scout's to stop.
_scout_pid_ours() {
  ps -o command= -p "$1" 2>/dev/null | grep -qE 'emulators:start|cloud-firestore-emulator|next dev|next-server|fakes\.mjs|start-env\.sh'
}

# Adds a server this environment started to what keeps it alive, when the environment is this checkout's.
scout_lock_add() { # pid...
  scout_lock_mine || return 0
  local pid
  for pid in "$@"; do [ -z "$pid" ] || echo "$pid" >> "$SCOUT_ENV_LOCK/pids"; done
}

# The Firestore emulator is a java process in a process group of its own, so stopping firebase's group
# doesn't reach it: when firebase died first (it does, on "An unexpected error has occurred"), the emulator
# stayed up on its port for good, and every later run found the port taken. It is written down by pid.
scout_lock_add_firestore() { # port
  local pids
  pids=$(pgrep -f "cloud-firestore-emulator.*--port $1( |\$)" 2>/dev/null || true)
  # shellcheck disable=SC2086
  scout_lock_add $pids
}

# Stops what an environment lists: each server with its process group, and only while the pid is still
# one of Scout's servers.
scout_lock_stop() { # lock directory
  local pid
  for pid in $(cat "$1/pids" 2>/dev/null); do
    [ "$pid" != "$$" ] && _scout_pid_ours "$pid" || continue
    kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
  done
}

# Stops what an environment lists and waits for it to be gone, so its ports are free for the run that
# comes next: ten seconds to stop by itself, then it is killed. Then up to five seconds more for its ports
# to stop answering, as a server's children can outlive it for a moment. An environment that lists
# nothing running (a start that was refused) is given back at once.
_scout_lock_clear() { # lock directory
  local pid left="" i p ran=""
  for pid in $(cat "$1/pids" 2>/dev/null); do
    if [ "$pid" != "$$" ] && _scout_pid_ours "$pid"; then ran=1; fi
  done
  [ -n "$ran" ] || return 0
  scout_lock_stop "$1"
  for i in $(seq 1 20); do
    left=""
    for pid in $(cat "$1/pids" 2>/dev/null); do
      if [ "$pid" != "$$" ] && _scout_pid_ours "$pid"; then left="$left $pid"; fi
    done
    [ -n "$left" ] || break
    sleep 0.5
  done
  for pid in $left; do kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null || true; done
  for p in $(_scout_lock_field "$1" app) $(_scout_lock_field "$1" fs) $(_scout_lock_field "$1" auth); do
    for i in $(seq 1 10); do _scout_port_busy "$p" || break; sleep 0.5; done
  done
}

# Takes a lock directory away: its two files, then the directory. Never a tree, whatever the path was set to.
_scout_lock_remove() { rm -f "$1/owner" "$1/pids"; rmdir "$1" 2>/dev/null || true; }

# Whether an environment is left over: nobody will stop it, so the next run does.
_scout_lock_left_over() { # lock directory
  local dir run pid
  dir=$(_scout_lock_field "$1" dir)
  # No owner yet: whoever made it writes that next. One that stays that way was cut short.
  if [ -z "$dir" ]; then [ -n "$(find "$1" -maxdepth 0 -mmin +1 2>/dev/null)" ]; return; fi
  run=$(_scout_lock_field "$1" run)
  if [ -n "$run" ] && ! kill -0 "$run" 2>/dev/null; then return 0; fi
  [ -d "$dir" ] || return 0
  for pid in $(cat "$1/pids" 2>/dev/null); do
    if kill -0 "$pid" 2>/dev/null && _scout_pid_ours "$pid"; then return 1; fi
  done
  return 0
}

# Takes the environment for this checkout, waiting up to `wait` seconds for another run to give it back.
# Returns 1, having said why, when it is still another run's after that.
scout_lock_take() { # wait, app port, firestore port, auth port
  local wait="$1" said="" old waited="" missing=0
  while ! mkdir "$SCOUT_ENV_LOCK" 2>/dev/null; do
    # Not made, and not there either: it can't be written here at all (or another run gave it back this
    # instant, hence the second and third try). A run goes on without it, as every run did before.
    if [ ! -e "$SCOUT_ENV_LOCK" ]; then
      missing=$((missing + 1))
      if [ "$missing" -ge 3 ]; then
        echo "::warning::[ScoutEnv] Can't write $SCOUT_ENV_LOCK, so nothing keeps another run on this computer from starting Scout's app and emulators while this one has them"
        return 0
      fi
      continue
    fi
    if scout_lock_mine; then SCOUT_ENV_HELD=1; return 0; fi
    if _scout_lock_left_over "$SCOUT_ENV_LOCK"; then
      old="$SCOUT_ENV_LOCK.left.$$"
      # A rename, so of several runs that find it left over only one takes it apart.
      if mv "$SCOUT_ENV_LOCK" "$old" 2>/dev/null; then
        # Checked again: between the look and the rename another run may have taken it apart and a third
        # made its own, which is then the one renamed. That one goes back.
        if _scout_lock_left_over "$old"; then
          echo "[ScoutEnv] An earlier run left Scout's app and emulators behind ($(_scout_lock_field "$old" dir)); stopping what is left of them"
          _scout_lock_clear "$old"
          _scout_lock_remove "$old"
        else
          mv "$old" "$SCOUT_ENV_LOCK" 2>/dev/null || _scout_lock_remove "$old"
        fi
      fi
      continue
    fi
    if [ "$SCOUT_ENV_WAITED" -ge "$wait" ]; then
      [ "$wait" -gt 0 ] && waited=" (it waited $((SCOUT_ENV_WAITED / 60)) minutes)"
      echo "::error::[ScoutEnv] Another run has Scout's app and emulators up on this computer (started from $(_scout_lock_field "$SCOUT_ENV_LOCK" dir)), and they share ports, so this run can't start its own${waited}. Run Scout again when that run has finished. If nothing of it is running any more, stop it by hand: run .crew/scripts/scout/stop-env.sh in that folder, or remove $SCOUT_ENV_LOCK." >&2
      return 1
    fi
    if [ -z "$said" ]; then
      echo "[ScoutEnv] Another run has Scout's app and emulators up on this computer (started from $(_scout_lock_field "$SCOUT_ENV_LOCK" dir)). They share ports, so this run waits for it to finish, up to $((wait / 60)) minutes"
      said=1
    fi
    sleep 5
    SCOUT_ENV_WAITED=$((SCOUT_ENV_WAITED + 5))
  done
  printf 'dir=%s\nrun=%s\napp=%s\nfs=%s\nauth=%s\n' "$(pwd -P)" "${SCOUT_RUN_PID:-}" "$2" "$3" "$4" > "$SCOUT_ENV_LOCK/owner"
  echo "$$" > "$SCOUT_ENV_LOCK/pids"
}

# Gives the environment back, when it is this checkout's, once what it still lists has stopped: a run
# waiting for it would otherwise find the ports still closing and, at the end of its wait, give up.
scout_lock_release() {
  scout_lock_mine || return 0
  _scout_lock_clear "$SCOUT_ENV_LOCK"
  _scout_lock_remove "$SCOUT_ENV_LOCK"
}

# Started again in the same checkout: its own servers still hold the ports, and a second firebase or app
# can't start there. They are stopped first, and the environment is this run's from then on.
scout_lock_restart() {
  echo "[ScoutEnv] Scout's app and emulators are already up from this checkout; stopping them to start again"
  _scout_lock_clear "$SCOUT_ENV_LOCK"
  echo "$$" > "$SCOUT_ENV_LOCK/pids"
  SCOUT_ENV_HELD=""
}

# Whether a server this run started (by its pid file) is still running: itself, or what is left of its
# process group. Once it isn't, whatever answers on its port is someone else's.
scout_server_alive() { # pid file
  local pid
  pid=$(cat "$1" 2>/dev/null || true)
  [ -n "$pid" ] && { kill -0 "$pid" 2>/dev/null || kill -0 -- "-$pid" 2>/dev/null; }
}

# Whether something answers on a port. curl ends with 7 only when nothing accepts the connection (asked
# directly: through a proxy from the environment, the proxy would answer for every port).
_scout_port_busy() {
  local code=0
  curl -s -o /dev/null --noproxy '*' --max-time 3 "http://localhost:$1" || code=$?
  [ "$code" != 7 ]
}

# The pid that listens on a port, so the message can name it. Empty where lsof is missing.
_scout_port_pid() {
  command -v lsof >/dev/null 2>&1 || return 0
  lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1 || true
}

# Makes sure nothing answers on Scout's ports before it starts its own servers there: what does isn't
# this run's, and a run that went on would test against it. Waits up to `wait` seconds in all (with the
# wait for the environment) for them to be free. Returns 1, having said what holds which port.
scout_ports_free() { # wait, port...
  local wait="$1" said="" busy p pid what
  shift
  while :; do
    busy=""
    for p in "$@"; do if _scout_port_busy "$p"; then busy="$busy $p"; fi; done
    [ -n "$busy" ] || return 0
    if [ "$SCOUT_ENV_WAITED" -ge "$wait" ]; then
      for p in $busy; do
        pid=$(_scout_port_pid "$p")
        what=""
        [ -z "$pid" ] || what="pid $pid: $(ps -o command= -p "$pid" 2>/dev/null | cut -c1-160 || true)"
        echo "::error::[ScoutEnv] Port $p is already in use on this computer${what:+ ($what)}, so Scout can't start its own app and emulators there, and it won't test against someone else's. Stop what is using it${pid:+ (kill $pid)}, or give Scout other ports (SCOUT_APP_PORT, SCOUT_FS_PORT, SCOUT_AUTH_PORT), then run Scout again." >&2
      done
      return 1
    fi
    if [ -z "$said" ]; then
      echo "[ScoutEnv] Port${busy} already in use on this computer, by something that isn't this run's. Waiting for it to be free, up to $((wait / 60)) minutes"
      said=1
    fi
    sleep 5
    SCOUT_ENV_WAITED=$((SCOUT_ENV_WAITED + 5))
  done
}
