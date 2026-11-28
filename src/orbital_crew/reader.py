"""Read-only reader for Claude Code session transcripts ($CLAUDE_CONFIG_DIR/projects, default ~/.claude/projects).

Each session becomes a stream of anonymous events:
    {"t": ms, "a": "lead" | "a1"..., "k": kind of action, "x": file extension or None, "s": tag or None}
plus "n" (short sub-agent description) or "h" (description masked) on arrivals and spawns, "b" on a bug.
Nothing else leaves this module: no message text, prompt, command, path or file name.

The transcript format is not documented and may change. The reader is tolerant by design: unknown fields
are ignored, broken or unexpected lines are skipped, and no input can make it raise.
Compatible with Python 3.9+.
"""
import glob
import json
import os
import re
import time
from datetime import datetime

from . import config as _config

CONFIG = _config.Config()          # replaced by the server with the user's config


def projects_dir():
    base = os.environ.get('CLAUDE_CONFIG_DIR') or os.path.join(os.path.expanduser('~'), '.claude')
    return os.path.join(os.path.expanduser(base), 'projects')


PROJECTS = projects_dir()
TITLE_RE = re.compile(rb'\{"type":\s?"(custom-title|ai-title)",\s?"(?:customTitle|aiTitle)":\s?("(?:[^"\\]|\\.)*")')
TITLE_SCAN = 512000    # titles are rewritten often: look in the end of the file first, then in the beginning
_TITLES = {}           # (path, size) -> title
CWD_RE = re.compile(rb'"cwd":\s?("(?:[^"\\]|\\.){0,4096}")')   # inside message content quotes are escaped: never matched
CWD_CHUNK = 8000000
_CWDS = {}             # path -> [offset scanned, set of working directories]

# "Needs you": a tool call still without a result means a question or a permission prompt is waiting
ASK_TOOLS = ('AskUserQuestion', 'ExitPlanMode')                  # always wait for an answer
LONG_TOOLS = ('Agent', 'Task', 'WebFetch', 'WebSearch', 'Workflow', 'Monitor', 'Skill', 'ScheduleWakeup',
              'mcp__ccd_turn__wrap_up', 'mcp__ccd_session__start_session')   # may run long: never a wait
WRAP_UP = 'mcp__ccd_turn__wrap_up'   # desktop app end-of-turn tool; an "ask" in it is a question to the user
PERM_WAIT = 20000      # a fast tool (Edit, Write, Read, MCP...) still without result after 20 s: permission prompt
BASH_WAIT = 120000     # a command may run long: 2 min before calling it a permission prompt
STALE_WAIT = 3600000   # beyond one hour the call is orphaned

BIG_LINE = 1000000     # above 1 MB a user line is not decoded, only its structure is kept
LIVE_WINDOW = 600      # a session is "live" if one of its files changed in the last 10 min
IDLE_LEAVE = 600       # in live mode a sub-agent silent for 10 min has left
LIVE_TAIL = 4000000    # in live mode only the last 4 MB of a big file are read: history is not replayed

KINDS = ('read', 'search', 'edit', 'write', 'bash', 'web', 'mcp', 'spawn', 'plan', 'misc',
         'error', 'talk', 'think', 'order', 'arrive', 'leave')

EXT_RE = re.compile(r'\.[a-z0-9]{1,6}$')
TYPE_RE = re.compile(r'[^A-Za-z0-9_-]')
ID_RE = re.compile(r'^[A-Za-z0-9_-]{1,100}$')
FIRST_TYPE = re.compile(rb'\{"type":\s?"([\w-]+)"')
LINE_TYPE = re.compile(rb'"type":\s?"(user|assistant)"')
SID_RE = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')

MCP_LABELS = (  # (fragment of the tool name, label shown)
    ('gmail', 'Gmail'), ('calendar', 'Calendar'), ('drive', 'Drive'), ('airtable', 'Airtable'),
    ('notion', 'Notion'), ('figma', 'Figma'), ('canva', 'Canva'), ('slack', 'Slack'), ('github', 'GitHub'),
    ('gitlab', 'GitLab'), ('linear', 'Linear'), ('jira', 'Jira'), ('sentry', 'Sentry'), ('stripe', 'Stripe'),
    ('supabase', 'Supabase'), ('postgres', 'Postgres'), ('crm', 'CRM'),
)


def _id(v):
    """A tool or message id usable as a key, or None (ids from the file are never trusted to be hashable)."""
    return v if isinstance(v, str) and ID_RE.match(v) else None


def _str(v):
    return v if isinstance(v, str) else None


def clean_label(raw, maxlen=40):
    """A displayable work label: one line, short. Returns (label, masked)."""
    if not isinstance(raw, str):
        return None, False
    s = ' '.join(re.sub(r'[\x00-\x1f\x7f]', ' ', raw).split())
    if not s:
        return None, False
    if CONFIG.hidden(s):
        return None, True
    return (s if len(s) <= maxlen else s[:maxlen - 1].rstrip() + '…'), False


def session_title(path):
    """Session title (custom title first, else the automatic one): (title, masked)."""
    if not CONFIG.show_titles:
        return None, False
    try:
        size = os.path.getsize(path)
    except OSError:
        return None, False
    key = (path, size)
    if key in _TITLES:
        return _TITLES[key]
    found = {}
    try:
        with open(path, 'rb') as fh:
            chunks = [(max(0, size - TITLE_SCAN), TITLE_SCAN)]
            if size > TITLE_SCAN:
                chunks.append((0, min(TITLE_SCAN, size - TITLE_SCAN)))
            for off, n in chunks:
                fh.seek(off)
                for m in TITLE_RE.finditer(fh.read(n)):
                    found[m.group(1)] = m.group(2)
                if found:
                    break
    except OSError:
        pass
    res = (None, False)
    for k in (b'custom-title', b'ai-title'):
        if k in found:
            try:
                res = clean_label(json.loads(found[k]))
            except ValueError:
                res = (None, False)
            if res[0] or res[1]:
                break
    if len(_TITLES) > 500:
        _TITLES.clear()
    _TITLES[key] = res
    return res


def file_cwds(path):
    """Every working directory a transcript file mentions, from its first line to its last (scanned once, then
    only what is appended). The hide decision uses all of them, so a session that moves into a hidden directory
    late, or one followed live from its tail only, is still hidden."""
    try:
        size = os.path.getsize(path)
    except OSError:
        return set()
    st = _CWDS.get(path)
    if st is None or st[0] > size:
        st = _CWDS[path] = [0, set()]
        if len(_CWDS) > 2000:
            _CWDS.clear()
            _CWDS[path] = st
    try:
        with open(path, 'rb') as fh:
            fh.seek(st[0])
            while st[0] < size:
                buf = fh.read(CWD_CHUNK)
                if not buf:
                    break
                cut = buf.rfind(b'\n') + 1 if len(buf) == CWD_CHUNK else len(buf)
                if cut <= 0:                   # a single line longer than a chunk: keep its matches all the same
                    cut = len(buf)
                for m in CWD_RE.finditer(buf, 0, cut):
                    try:
                        c = json.loads(m.group(1))
                    except ValueError:
                        continue
                    if isinstance(c, str) and len(st[1]) < 200:
                        st[1].add(c)
                st[0] += cut
                fh.seek(st[0])
    except OSError:
        pass
    return set(st[1])


def session_cwds(path):
    """Working directories of a session: its main transcript and its sub-agent transcripts."""
    out = file_cwds(path)
    for p in glob.glob(os.path.join(glob.escape(path[:-6]), 'subagents', 'agent-*.jsonl')):
        out |= file_cwds(p)
    return out


def tool_label(name):
    """Displayable name of a failing tool: its short name (Bash, Edit...), a known connector label, or None.
    Never an argument nor an error message."""
    if not isinstance(name, str) or not name:
        return None
    if name.startswith('mcp__'):
        kind, label = classify(name)
        return label or ('Browser' if kind == 'web' else 'MCP')
    return TYPE_RE.sub('', name)[:24] or None


# Slips: tool errors the agent fixes by itself (not a bug). The error text is read only for this sorting,
# never sent anywhere.
SLIPS = re.compile(r'<tool_use_error>|File does not exist|does not want to proceed|rejected|requires a prior'
                   r'|read_page tree cached|timed out|not displayed|No preview is open|local file|No element found'
                   r'|may have been removed|page changed during|MCP error -32602|Input validation error', re.I)
BUG_STREAK = 3    # errors in a row (slips excluded) with no successful tool in between: the agent is stuck, a bug


def is_slip(content):
    """Is this error result a harmless slip?"""
    if isinstance(content, list):
        content = ' '.join(str(b.get('text', '')) for b in content if isinstance(b, dict))
    return bool(SLIPS.search(str(content or '')[:600]))


def agent_type_label(raw):
    raw = (raw if isinstance(raw, str) else '').split(':')[-1]
    clean = TYPE_RE.sub('', raw)[:24]
    if CONFIG.hidden(clean):
        return 'agent'                         # a custom agent type that names a hidden keyword
    return clean or 'agent'


def classify(name):
    """(kind, tag) of a tool call, from its name only."""
    n = name if isinstance(name, str) else ''
    if n in ('Read', 'NotebookRead'):
        return 'read', None
    if n in ('Grep', 'Glob', 'LS', 'ToolSearch', 'ListMcpResourcesTool', 'ReadMcpResourceTool'):
        return 'search', None
    if n in ('Edit', 'MultiEdit', 'NotebookEdit'):
        return 'edit', None
    if n == 'Write':
        return 'write', None
    if n in ('Bash', 'BashOutput', 'KillShell', 'KillBash', 'Monitor', 'TaskStop', 'TaskOutput'):
        return 'bash', None
    if n in ('WebSearch', 'WebFetch'):
        return 'web', None
    if n in ('Agent', 'Task'):
        return 'spawn', None
    if n in ('TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'ExitPlanMode',
             'EnterPlanMode', 'Skill'):
        return 'plan', None
    if n.startswith('mcp__'):
        low = n.lower()
        if 'browser' in low or 'chrome' in low:
            return 'web', None
        for frag, label in MCP_LABELS:
            if frag in low:
                return 'mcp', label
        return 'mcp', None
    return 'misc', None


def ext_of(inp):
    if not isinstance(inp, dict):
        return None
    p = inp.get('file_path') or inp.get('notebook_path')
    if not isinstance(p, str):
        return None
    ext = os.path.splitext(os.path.basename(p))[1].lower()
    return ext if EXT_RE.fullmatch(ext) else None


def ts(value):
    try:
        return int(datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp() * 1000)
    except Exception:
        return None


def ev(t, a, k, x=None, s=None, n=None):
    e = {'t': t, 'a': a, 'k': k, 'x': x, 's': s}
    if n is HIDDEN:
        e['h'] = 1          # the description was masked by a hide keyword: the page shows "hidden"
    elif n:
        e['n'] = n          # work label (sub-agent description), only on arrival and on the spawn call
    return e


HIDDEN = object()           # marker of a masked description


def read_json(path):
    try:
        with open(path, 'rb') as fh:
            return json.loads(fh.read(1000000).decode('utf-8', 'replace'))
    except Exception:
        return None


def resolve(cwds):
    """Project of a session from its working directories: {'project', 'skin', 'hidden'}."""
    cwds = [c for c in cwds if isinstance(c, str)]
    if any(CONFIG.hidden(c) for c in cwds):
        return {'project': None, 'skin': None, 'hidden': True}
    p = CONFIG.project_for(cwds)
    return {'project': p['label'] if p else None, 'skin': p['skin'] if p else None, 'hidden': False}


class Session:
    """Reading state of one session: offset per file, events already produced."""

    def __init__(self, path):
        self.path = path
        self.sid = os.path.basename(path)[:-6]
        self.dir = path[:-6]
        self.cwds = set()
        self.files = {}           # path -> state
        self.events = []
        self.agents = {'lead': {'type': 'lead'}}
        self.seen = set()         # tool_use ids and (message id, kind, agent) already emitted
        self.spawn_types = []     # types requested by the main agent, in order (fallback without meta.json)
        self.completed = set()    # Agent tool_use ids reported "completed" in the main transcript
        self.spawn_desc = {}      # Agent tool_use id -> description (fallback if meta.json has none)
        self.pending = {}         # tool_use id -> (tool name, ms): call still without result
        self.streak = {}          # agent -> tools of the errors in a row (slips excluded) since the last success
        self.ask_t = None         # main agent asked a question at the end of its turn: ms, cleared by the next message

    def waiting(self, now_ms=None):
        """Is the session waiting for the user? {'k': 'question' | 'permission', 'since': ms} or None."""
        now_ms = now_ms or int(time.time() * 1000)
        best = None
        for name, t in self.pending.values():
            if name in ASK_TOOLS:
                k = 'question'
            elif name in LONG_TOOLS or now_ms - t < (BASH_WAIT if name == 'Bash' else PERM_WAIT):
                continue
            else:
                k = 'permission'
            if now_ms - t > STALE_WAIT:
                continue                       # orphaned call (session cut off): no alarm for nothing
            if best is None or t < best['since']:
                best = {'k': k, 'since': t}
        if best is None and self.ask_t and now_ms - self.ask_t < STALE_WAIT:
            best = {'k': 'question', 'since': self.ask_t}
        return best

    def _name(self, raw):
        """Sub-agent description (HIDDEN if a keyword masks it), never for a hidden session."""
        if not CONFIG.show_agent_descriptions or resolve(self.cwds)['hidden']:
            return None
        label, masked = clean_label(raw, 32)
        return HIDDEN if masked else label

    # ------------------------------------------------------------ incremental reading
    def _stream(self, st):
        """Complete lines added since the last pass, one at a time (a transcript of several hundred MB is never
        loaded whole). Only user and assistant lines are decoded."""
        try:
            fh = open(st['path'], 'rb')
        except (OSError, TypeError):
            return
        with fh:
            try:
                fh.seek(st['off'])
                if st.pop('cut', False):           # resumed in the middle of a line (tail read): skip it
                    st['off'] += len(fh.readline())
                while True:
                    raw = fh.readline()
                    if not raw.endswith(b'\n'):
                        break                      # end of file or line being written: read it next time
                    st['off'] += len(raw)
                    head = FIRST_TYPE.match(raw)
                    if head and head.group(1) not in (b'user', b'assistant'):
                        continue                   # metadata lines (API calls, titles, queues...): never read
                    m = LINE_TYPE.search(raw)
                    kind = head.group(1) if head else (m.group(1) if m else None)
                    if kind not in (b'user', b'assistant'):
                        continue
                    if len(raw) > BIG_LINE and kind == b'user':
                        # big tool result (image, whole file): not decoded, only its structure is kept.
                        # Inside the content quotes are escaped, so these patterns only hit real keys.
                        yield {'type': 'user', '_big': True, 'isMeta': bool(re.search(rb'"isMeta":\s?true', raw)),
                               'isSidechain': bool(re.search(rb'"isSidechain":\s?true', raw)),
                               'errors': len(re.findall(rb'"is_error":\s?true', raw)),
                               'ids': [m.decode() for m in re.findall(rb'"tool_use_id":\s?"([A-Za-z0-9_]{1,80})"', raw)],
                               'results': bool(re.search(rb'"type":\s?"tool_result"', raw))}
                        continue
                    try:
                        o = json.loads(raw)
                    except Exception:              # broken JSON, invalid UTF-8, nesting too deep: skipped
                        continue
                    yield o
            except OSError:
                return

    def _parse(self, st, lines):
        new = []
        for o in lines:
            if not isinstance(o, dict):
                continue
            try:
                self._line(st, o, new)
            except Exception:                      # unexpected shape: the line is skipped, never a crash
                continue
        return new

    def _line(self, st, o, new):
        main = st['agent'] == 'lead'
        if o.get('_big'):
            for tid in o.get('ids', ()):
                self.pending.pop(tid, None)
            t = st['last']
            if t is not None:
                new += [ev(t, st['agent'], 'error') for _ in range(min(o['errors'], 3))]
                if not o['results'] and main and not o['isMeta'] and not o['isSidechain']:
                    new.append(ev(t, st['agent'], 'order'))
                    self.ask_t = None
            return
        t = ts(o.get('timestamp'))
        if t is None:
            return
        cwd = o.get('cwd')
        if isinstance(cwd, str) and len(self.cwds) < 50:
            self.cwds.add(cwd)
        a = st['agent']
        side = _id(o.get('agentId'))
        if main and o.get('isSidechain') is True and side:
            a = self._agent_for('side-' + side[:40], None, t, new)
        if st['first'] is None:
            st['first'] = t
        st['last'] = max(st['last'] or t, t)
        typ = o.get('type')
        msg = o.get('message') if isinstance(o.get('message'), dict) else {}
        content = msg.get('content')
        if typ == 'assistant' and isinstance(content, list):
            mid = _id(msg.get('id')) or _id(o.get('uuid'))
            for b in content:
                if not isinstance(b, dict):
                    continue
                bt = b.get('type')
                if bt == 'tool_use':
                    tid = _id(b.get('id'))
                    if tid in self.seen:
                        continue
                    if tid:
                        self.seen.add(tid)
                    name = _str(b.get('name')) or ''
                    kind, label = classify(name)
                    inp = b.get('input') if isinstance(b.get('input'), dict) else {}
                    if tid and len(self.pending) < 200:
                        self.pending[tid] = (name, t)
                    if main and name == WRAP_UP and (inp.get('ask') or inp.get('blocked')):
                        self.ask_t = t
                    label_n = None
                    if kind == 'spawn':
                        label = agent_type_label(inp.get('subagent_type') or 'general-purpose')
                        label_n = self._name(inp.get('description'))
                        if label_n and tid:
                            self.spawn_desc[tid] = label_n
                        if main:
                            self.spawn_types.append(label)
                    x = ext_of(inp) if kind in ('read', 'edit', 'write') else None
                    new.append(ev(t, a, kind, x, label, label_n))
                elif bt in ('text', 'thinking'):
                    kind = 'talk' if bt == 'text' else 'think'
                    key = (mid, kind, a)
                    if mid and key in self.seen:
                        continue
                    if mid:
                        self.seen.add(key)
                    new.append(ev(t, a, kind))
        elif typ == 'user':
            res = o.get('toolUseResult')
            if main and isinstance(res, dict) and res.get('status') == 'completed' and res.get('agentId'):
                for b in content if isinstance(content, list) else []:
                    if isinstance(b, dict) and _id(b.get('tool_use_id')):
                        self.completed.add(b['tool_use_id'])
            meta_line = o.get('isMeta') is True or o.get('isSidechain') is True
            if isinstance(content, list):
                has_result = False
                for b in content:
                    if isinstance(b, dict) and b.get('type') == 'tool_result':
                        has_result = True
                        tid = _id(b.get('tool_use_id'))
                        tool = (self.pending.pop(tid, None) if tid else None) or (None, None)
                        if not b.get('is_error'):
                            self.streak.pop(a, None)               # a tool succeeds: the streak restarts
                            continue
                        e = ev(t, a, 'error', None, tool_label(tool[0]))   # where the error comes from
                        if not is_slip(b.get('content')):
                            streak = self.streak.setdefault(a, [])
                            streak.append(e['s'])
                            if len(streak) >= BUG_STREAK:          # the agent is stuck: bug, with the main culprit
                                e['s'] = max(streak, key=lambda x: (streak.count(x), x is not None))
                                e['b'] = 1
                                self.streak.pop(a, None)
                        new.append(e)
                if not has_result and main and not meta_line \
                        and any(isinstance(b, dict) and b.get('type') == 'text' for b in content):
                    new.append(ev(t, a, 'order'))
                    self.ask_t = None
            elif isinstance(content, str) and main and not meta_line:
                new.append(ev(t, a, 'order'))
                self.ask_t = None

    def _agent_for(self, fkey, atype, t, new):
        st = self.files.get(fkey)
        if st is None:
            key = 'a%d' % len(self.agents)
            st = {'path': None, 'off': 0, 'agent': key, 'first': t, 'last': t, 'left': False, 'meta': None}
            self.files[fkey] = st
            self.agents[key] = {'type': atype or 'agent'}
            new.append(ev(t, key, 'arrive', None, self.agents[key]['type']))
        return st['agent']

    @staticmethod
    def _tail(st):
        """Live mode: start from the end of the file (LIVE_TAIL bytes), never re-read the whole history."""
        try:
            size = os.path.getsize(st['path'])
        except OSError:
            return
        if size > LIVE_TAIL:
            st['off'], st['cut'] = size - LIVE_TAIL, True

    # ------------------------------------------------------------ refresh
    def refresh(self, live=True):
        new = []
        if len(self.cwds) < 200:
            self.cwds |= session_cwds(self.path)   # the whole history, even when only the tail is read
        st = self.files.get(self.path)
        if st is None:
            st = self.files[self.path] = {'path': self.path, 'off': 0, 'agent': 'lead',
                                          'first': None, 'last': None, 'left': False, 'meta': None}
            if live:
                self._tail(st)
        new += self._parse(st, self._stream(st))
        subs = []
        for p in glob.glob(os.path.join(glob.escape(self.dir), 'subagents', 'agent-*.jsonl')):
            try:
                subs.append((os.path.getmtime(p), p))
            except OSError:
                continue
        for _, p in sorted(subs):
            st = self.files.get(p)
            if st is None:
                key = 'a%d' % len(self.agents)
                st = self.files[p] = {'path': p, 'off': 0, 'agent': key, 'first': None, 'last': None,
                                      'left': False, 'meta': None}
                self.agents[key] = {'type': None}
                if live:
                    try:
                        if time.time() - os.path.getmtime(p) > IDLE_LEAVE:
                            st['off'] = os.path.getsize(p)    # sub-agent finished long ago: nothing to replay
                        else:
                            self._tail(st)
                    except OSError:
                        pass
            meta = read_json(p[:-6] + '.meta.json')
            if isinstance(meta, dict):
                st['meta'] = {'type': _str(meta.get('agentType')), 'finished': meta.get('finished') is True,
                              'tool': _id(meta.get('toolUseId')), 'desc': _str(meta.get('description'))}
            parsed = self._parse(st, self._stream(st))
            if st['first'] is None:
                continue
            info = self.agents[st['agent']]
            if info['type'] is None:
                if st['meta'] and st['meta']['type']:
                    info['type'] = agent_type_label(st['meta']['type'])
                else:
                    n = sum(1 for k, v in self.agents.items() if k != 'lead' and v['type'] is not None)
                    info['type'] = self.spawn_types[n] if n < len(self.spawn_types) else 'agent'
                meta = st['meta'] or {}
                info['name'] = self._name(meta.get('desc')) or self.spawn_desc.get(meta.get('tool'))
                new.append(ev(st['first'], st['agent'], 'arrive', None, info['type'], info['name']))
                if info['name'] is HIDDEN:
                    info['name'] = None
            new += parsed
        # departures
        now = time.time()
        for p, st in self.files.items():
            if st['agent'] == 'lead' or st['left'] or st['first'] is None:
                continue
            meta = st['meta'] or {}
            gone = (not live) or meta.get('finished') is True or (meta.get('tool') in self.completed)
            if not gone and st['path']:
                try:
                    gone = now - os.path.getmtime(st['path']) > IDLE_LEAVE
                except OSError:
                    gone = True
            if gone:
                st['left'] = True
                new.append(ev(st['last'], st['agent'], 'leave'))
        new.sort(key=lambda e: (e['t'], e['k'] != 'arrive', e['k'] == 'leave'))
        self.events += new
        return new

    def info(self):
        r = resolve(self.cwds | session_cwds(self.path))
        title, masked = (None, False) if r['hidden'] else session_title(self.path)
        return dict(r, id=self.sid, title=title, title_hidden=masked,
                    agents={k: v['type'] or 'agent' for k, v in self.agents.items()})


# ---------------------------------------------------------------- session inventory
def session_path(sid):
    if not isinstance(sid, str) or not SID_RE.match(sid):
        return None
    hits = glob.glob(os.path.join(glob.escape(PROJECTS), '*', sid + '.jsonl'))
    return hits[0] if hits else None


def _head(path, n=40):
    """Session start, working directories and entry point (metadata only, never the content)."""
    first, cwds, entry = None, [], None
    try:
        with open(path, 'rb') as fh:
            for i, raw in enumerate(fh):
                if i >= n:
                    break
                if len(raw) > BIG_LINE:
                    continue
                try:
                    o = json.loads(raw.decode('utf-8', 'replace'))
                except Exception:
                    continue
                if isinstance(o, dict):
                    if first is None and isinstance(o.get('timestamp'), str):
                        first = ts(o['timestamp'])
                    if isinstance(o.get('cwd'), str):
                        cwds.append(o['cwd'])
                    if entry is None and isinstance(o.get('entrypoint'), str):
                        entry = o['entrypoint']
    except OSError:
        pass
    return first, cwds, entry


def list_sessions(scope='replay', limit=80, keep=()):
    """keep: sessions kept in live mode even without recent activity (they are waiting for the user)."""
    now = time.time()
    rows = []
    for p in glob.glob(os.path.join(glob.escape(PROJECTS), '*', '*.jsonl')):
        if not SID_RE.match(os.path.basename(p)[:-6]):
            continue
        try:
            mtime, size = os.path.getmtime(p), os.path.getsize(p)
        except OSError:
            continue
        subs = glob.glob(os.path.join(glob.escape(p[:-6]), 'subagents', 'agent-*.jsonl'))
        times = [mtime]
        for s in subs:
            try:
                times.append(os.path.getmtime(s))
            except OSError:
                pass
        last = max(times)
        if scope == 'live' and now - last > LIVE_WINDOW and os.path.basename(p)[:-6] not in keep:
            continue
        if size < 2000:
            continue
        rows.append((last, p, size, len(subs)))
    rows.sort(reverse=True)
    out = []
    for last, p, size, nsub in rows[:limit]:
        first, cwds, entry = _head(p)
        r = resolve(set(cwds) | session_cwds(p))
        title, masked = (None, False) if r['hidden'] else session_title(p)
        out.append(dict(r, id=os.path.basename(p)[:-6], title=title, title_hidden=masked,
                        # session started without an interface (claude -p, SDK): shown as "headless"
                        auto=entry == 'sdk-cli',
                        start=first or int(last * 1000), last=int(last * 1000), subagents=nsub, size=size))
    return out
