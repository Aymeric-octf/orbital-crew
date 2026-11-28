---
name: station
description: Open Orbital Crew, a live space-station view of the user's Claude Code sessions, in the browser. Local and read-only. Only when the user runs this command.
disable-model-invocation: true
argument-hint: "[live|replay|demo|stop]"
allowed-tools: Bash(python3 *)
---

!`python3 "${CLAUDE_PLUGIN_ROOT}/scripts/orbital-crew.py" $ARGUMENTS --background`

The command above started Orbital Crew (or reused the one already running) and opened it in the browser, or stopped it if the argument was `stop`. Reply in one or two short lines: the address it printed, and that the server stops by itself 10 minutes after the tab is closed (or right away with this command and the `stop` argument). If it printed an error instead, show the error and suggest running `python3 "${CLAUDE_PLUGIN_ROOT}/scripts/orbital-crew.py" --help` in a terminal. Do nothing else.
