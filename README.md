# Orbital Crew

**A live space-station view of your Claude Code sessions.** Every running session gets its own robot on board, every sub-agent arrives by shuttle, every tool call becomes a gesture: the scanner beam for a read, the welding torch for an edit, the console for a shell command, the antenna for the web. When an agent gets stuck, a bug crawls on the screen. When a session waits for your answer or a permission, a messenger ship comes to get you.

It runs on your machine, reads your transcripts **read-only**, and never shows what you or Claude actually wrote.

![Orbital Crew in demo mode (fake data)](docs/demo-landscape.webp)

<sub>Demo mode, fake data. A portrait layout kicks in on vertical screens: [screenshot](docs/demo-portrait.webp).</sub>

## Privacy first

This is the whole point, so here it is up front.

**Never displayed, never sent to the page:** message text, prompts, Claude's answers, thinking, commands, command output, tool arguments, file paths, file names, error messages, directory names.

**What the page receives:** for each event, the time, the kind of action (read, edit, shell, web, connector...), the type of sub-agent (`Explore`, `general-purpose`...), the file **extension** of a read or edited file (`.py`), the label of a well-known connector (`GitHub`, `Notion`...), and two short work labels: the **session title** (40 characters max) and each **sub-agent's task description** (32 characters max). Both labels can be masked by keyword or switched off entirely (see [Configuration](#configuration)).

**Read-only:** the server only opens transcript files for reading. It writes nothing anywhere: no cache file, no log, no state file (it keeps a small cache in memory only).

**No network:** no outgoing request, no telemetry, no CDN, no web font. The server listens on `127.0.0.1` only and refuses requests whose `Host` header is not a loopback name (DNS rebinding guard). The command line talks to it directly, ignoring any `http_proxy`.

**No dependency:** Python standard library only. The page is plain JavaScript and local images.

## Install and run

You need Python 3.9 or newer.

```sh
# straight from GitHub, nothing installed permanently (uv)
uvx --from git+https://github.com/Aymeric-octf/orbital-crew orbital-crew

# or with pipx
pipx run --spec git+https://github.com/Aymeric-octf/orbital-crew orbital-crew

# or from a checkout, no install at all
git clone https://github.com/Aymeric-octf/orbital-crew && python3 orbital-crew/scripts/orbital-crew.py
```

The browser opens on `http://127.0.0.1:4747`. `Ctrl-C` stops it.

```text
orbital-crew [live|replay|demo]    live (default): sessions active in the last 10 min
                                   replay: pick a past session and watch it at x5, x10 or x20
                                   demo: fake data only; a server started this way never reads your
                                   transcripts, and its page cannot switch to live or replay
  --port N          default 4747 (or $ORBITAL_CREW_PORT)
  --no-open         do not open the browser
  --background      start detached and return; it stops itself 10 min after the last tab is closed
  --config PATH     default ~/.config/orbital-crew/config.json (or $ORBITAL_CREW_CONFIG)
orbital-crew stop   stop a background server
```

`orbital-crew demo` is safe to show or record: its server answers 404 on the session routes and never opens a transcript file. If a normal server is already running on the port, `demo` reuses it (that server already reads your sessions, so its page can still switch to live); a demo-only server is never reused for `live` or `replay`, run `orbital-crew stop` first.

Keyboard: `F` full screen, `Space` pause a replay, `?` button for the legend. Add `#lang=fr` to the address for the French interface.

### As a Claude Code plugin

```text
/plugin marketplace add Aymeric-octf/orbital-crew
/plugin install orbital-crew@orbital-crew
```

Then run `/orbital-crew:station` in any session, optionally with `live`, `replay`, `demo` or `stop`. It starts the server in the background (or reuses the running one) and opens the browser. The plugin runs the bundled code with your `python3`; nothing is downloaded.

### macOS app (optional)

A native window with full screen support, `Cmd-1/2/3` for live, replay, demo, and an `orbital-crew://live` URL. Requires the Xcode command line tools.

```sh
macos/build.sh            # builds macos/build/Orbital Crew.app
macos/build.sh --install  # and copies it to ~/Applications
```

The app carries its own copy of the Python package and starts it with your `python3`, on port 4747 with the default config file. Its server is a normal one (the app switches between live, replay and demo), so for a demo that reads nothing, use `orbital-crew demo`.

## Compatibility

Works with **Claude Code** wherever it writes local session transcripts: the CLI, the Code tab of the Claude desktop app, and the IDE extensions (VS Code, JetBrains). Sessions run with `claude -p` or the Agent SDK show up in the session list as "headless" and stay out of the station.

It does **not** work with claude.ai or the regular desktop chat: those conversations are not stored on your machine.

Transcripts are read from `$CLAUDE_CONFIG_DIR/projects`, or `~/.claude/projects` when that variable is not set. The transcript format is not documented and may change: the reader ignores unknown fields and skips lines it does not understand instead of failing, so an update of Claude Code degrades the view rather than breaking it.

## Configuration

Optional. Without a config file, every session is a generic hologram robot labelled with its session title, and every sub-agent is a robot (light built-in ones like `Explore` and `Plan` fly in as drones).

`~/.config/orbital-crew/config.json` (see [examples/config.example.json](examples/config.example.json)):

```json
{
  "lang": "en",
  "show_titles": true,
  "show_agent_descriptions": true,
  "hide": ["acme-corp", "internal-audit"],
  "projects": [
    { "match": "~/code/assistant*", "label": "Assistant", "skin": "orb" },
    { "match": "*/infra", "label": "Infra", "skin": "engineer" }
  ],
  "agent_skins": { "code-reviewer": "analyst" }
}
```

| Key | Effect |
|---|---|
| `hide` | Case-insensitive keywords. A session that ever runs in a working directory containing one is shown as **hidden**, with no title and no sub-agent descriptions. A title or description containing one is replaced by "hidden", a custom sub-agent type containing one by "agent". Empty by default. |
| `show_titles`, `show_agent_descriptions` | `false` removes those labels everywhere (sessions become "Session A", "Session B"...). |
| `projects` | Glob on the session's working directory (`~` expanded, subdirectories included). First match wins. `label` is shown before the session title, `skin` dresses the session's main agent. |
| `agent_skins` | Sub-agent type to skin. |
| `lang` | `en` or `fr`. |

Skins: `orb` (a gliding robot orb), `engineer`, `analyst`, `creator`, `robot`, `drone`. The config is read once at start (if a server is already running, stop it with `orbital-crew stop` to apply changes). An invalid file, including an unknown or misspelled key, stops the program instead of being ignored, because `hide` is a privacy setting. The page only receives `lang`, `agent_skins` and the list of skin names, never your globs or keywords.

## What each gesture means

| Tool | On screen |
|---|---|
| Read | scans with the beam |
| Grep, Glob, ToolSearch | searches the data bays |
| Edit, Write | welds a panel or a module onto the satellite |
| Bash | types at the console |
| WebSearch, WebFetch, browser tools | aims the antenna |
| MCP connectors | goes to the supply pod |
| TodoWrite, Skill, plan mode | updates the mission at the core |
| Agent / Task | calls a shuttle, a sub-agent arrives |
| tool error | sparks and alarm (a slip the agent fixes by itself) |
| stuck agent (3 errors in a row, no success in between) | a bug crawls on the screen, tagged with the tool at fault; hover for details, click to squash it |
| a session waits for you | a messenger ship arrives: question or permission prompt, and since when |
| new prompt from you | a transmission comes in |

Every 120 bricks welded, a satellite is finished and joins the constellation.

## Development

```sh
python3 -m unittest discover -s tests -v
```

The tests run on fictional fixtures (`tests/fixtures/`) and need no network. `tests/test_nav.py` also checks in a headless Chrome (found automatically, or set `$CHROME`) that no character ever walks off the floor, in both layouts; it is skipped without Chrome. Open `http://127.0.0.1:4747/#demo&debug=nav` to see the floor masks and that check live, and `#demo&film` for a 30 s scripted loop without interface, handy for recording.

Layout: `src/orbital_crew/` (Python: `reader.py` turns transcripts into anonymous events, `server.py` serves them, `config.py`, `cli.py`), `src/orbital_crew/web/` (the page: `engine.js` world and data sources, `station.js` drawing, `bugs.js`, `i18n.js`, `nav.js` floor masks), `skills/station/` and `.claude-plugin/` (the Claude Code plugin), `macos/` (the optional app).

## License

MIT, code and images alike. See [LICENSE](LICENSE). The illustrations were generated with an AI image tool and are distributed under the same license.

"Claude" and "Claude Code" are trademarks of Anthropic. Orbital Crew is an independent project, not affiliated with or endorsed by Anthropic.
