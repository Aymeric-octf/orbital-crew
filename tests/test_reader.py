"""Reader tests on fictional fixtures (tests/fixtures/projects): privacy, tolerance, sub-agents, waits, bugs.
Run: python3 -m unittest discover -s tests -v
"""
import json
import os
import re
import shutil
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'src'))
from orbital_crew import config, reader  # noqa: E402

FIX = os.path.join(ROOT, 'tests', 'fixtures', 'projects')
SECRET = 'FIXTURE-SECRET'
MCP = {label for _, label in reader.MCP_LABELS}
NORMAL = os.path.join(FIX, '-home-demo-acme-app', '11111111-1111-4111-8111-111111111111.jsonl')
WEIRD = os.path.join(FIX, '-home-demo-weird', '22222222-2222-4222-8222-222222222222.jsonl')
HIDDEN = os.path.join(FIX, '-home-demo-clients-globex', '33333333-3333-4333-8333-333333333333.jsonl')


def check_event(test, e):
    test.assertTrue({'t', 'a', 'k', 'x', 's'} <= set(e) <= {'t', 'a', 'k', 'x', 's', 'n', 'h', 'b'}, set(e))
    if 'b' in e:      # bug: only on an error
        test.assertEqual((e['k'], e['b']), ('error', 1))
    if 'h' in e:      # masked description: only on arrival or spawn, never with a label
        test.assertIn(e['k'], ('arrive', 'spawn'))
        test.assertNotIn('n', e)
    if 'n' in e:      # work label: only on arrival or spawn, short
        test.assertIn(e['k'], ('arrive', 'spawn'))
        test.assertLessEqual(len(e['n']), 32)
    test.assertIsInstance(e['t'], int)
    test.assertRegex(e['a'], r'^(lead|a\d+)$')
    test.assertIn(e['k'], reader.KINDS)
    if e['x'] is not None:
        test.assertRegex(e['x'], r'^\.[a-z0-9]{1,6}$')
    if e['s'] is not None:
        test.assertTrue(e['s'] in MCP or re.fullmatch(r'[A-Za-z0-9_-]{1,24}', e['s']), e['s'])


def line(**o):
    return json.dumps(o) + '\n'


class WithConfig(unittest.TestCase):
    cfg = {}

    def setUp(self):
        self.saved = reader.CONFIG, reader.PROJECTS
        reader.CONFIG = config.Config(self.cfg)
        reader.PROJECTS = FIX
        reader._TITLES.clear()

    def tearDown(self):
        reader.CONFIG, reader.PROJECTS = self.saved
        reader._TITLES.clear()


class Privacy(WithConfig):
    def test_events_are_anonymous(self):
        s = reader.Session(NORMAL)
        s.refresh(live=False)
        dump = json.dumps(dict(s.info(), events=s.events))
        self.assertNotIn(SECRET, dump)
        self.assertNotIn('/home', dump)
        self.assertNotIn('acme', dump)            # the directory name never leaves the reader
        for e in s.events:
            check_event(self, e)
        kinds = [(e['a'], e['k'], e['x'], e['s']) for e in s.events]
        for k in [('lead', 'order', None, None), ('lead', 'read', '.md', None), ('lead', 'spawn', None, 'Explore'),
                  ('lead', 'mcp', None, 'GitHub'), ('a1', 'arrive', None, 'Explore'), ('a1', 'write', '.tsx', None),
                  ('a1', 'leave', None, None), ('lead', 'error', None, 'Bash')]:
            self.assertIn(k, kinds)
        info = s.info()
        self.assertEqual(info['title'], 'Fix the CSV parser')
        self.assertEqual((info['project'], info['skin'], info['hidden']), (None, None, False))
        arrive = [e for e in s.events if e['k'] == 'arrive'][0]
        self.assertEqual(arrive['n'], 'Map the parser')

    def test_extension_only(self):
        self.assertEqual(reader.ext_of({'file_path': '/x/secret plan.PY'}), '.py')
        self.assertIsNone(reader.ext_of({'file_path': '/x/.env.local-' + SECRET}))
        self.assertIsNone(reader.ext_of({'file_path': 42}))

    def test_types_and_tools(self):
        self.assertEqual(reader.agent_type_label('plugin:code-reviewer'), 'code-reviewer')
        self.assertEqual(reader.agent_type_label('rm -rf /; echo'), 'rm-rfecho')
        self.assertEqual(reader.agent_type_label(['x']), 'agent')
        self.assertEqual(reader.classify('mcp__claude_ai_Gmail__search_threads'), ('mcp', 'Gmail'))
        self.assertEqual(reader.classify('mcp__Claude_Browser__navigate'), ('web', None))
        self.assertEqual(reader.classify(None), ('misc', None))
        self.assertEqual(reader.tool_label('mcp__unknown__thing'), 'MCP')
        self.assertEqual(reader.tool_label('mcp__Claude_Browser__navigate'), 'Browser')
        self.assertIsNone(reader.tool_label({'x': 1}))

    def test_labels(self):
        self.assertEqual(reader.clean_label('  two\nlines\t ')[0], 'two lines')
        self.assertEqual(len(reader.clean_label('x' * 100, 32)[0]), 32)
        self.assertEqual(reader.clean_label(''), (None, False))
        self.assertEqual(reader.clean_label(None), (None, False))


class Hide(WithConfig):
    cfg = {'hide': ['Globex']}

    def test_hidden_directory_sends_no_label(self):
        s = reader.Session(HIDDEN)
        s.refresh(live=False)
        info = s.info()
        self.assertTrue(info['hidden'])
        self.assertIsNone(info['title'])
        self.assertNotIn('lobex', json.dumps(dict(info, events=s.events)))
        self.assertFalse(any('n' in e for e in s.events))

    def test_keyword_in_title_masks_it(self):
        self.assertEqual(reader.clean_label('Globex audit'), (None, True))
        rows = {r['id'][:1]: r for r in reader.list_sessions('replay')}
        self.assertTrue(rows['3']['hidden'])
        self.assertIsNone(rows['4']['title'])
        self.assertTrue(rows['4']['title_hidden'])
        self.assertFalse(rows['4']['hidden'])
        self.assertNotIn('lobex', json.dumps(list(rows.values())))

    def test_late_working_directory_still_hides(self):
        d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, d)
        proj = os.path.join(d, 'p')
        os.makedirs(proj)
        p = os.path.join(proj, '55555555-5555-4555-8555-555555555555.jsonl')
        T = '2026-01-15T10:%02d:00.000Z'
        with open(p, 'w') as fh:
            fh.write(line(type='assistant', cwd='/home/demo/public', timestamp=T % 0, message={'id': 'm0', 'content': [
                {'type': 'tool_use', 'id': 'sp', 'name': 'Agent', 'input': {'subagent_type': 'Explore', 'description': 'audit invoices'}}]}))
            for i in range(60):
                fh.write(line(type='user', cwd='/home/demo/public', timestamp=T % 1, message={'content': 'x' * 40}))
            fh.write(line(type='user', cwd='/home/demo/Globex/repo', timestamp=T % 2, message={'content': 'moved'}))
            fh.write(line(type='ai-title', aiTitle='Refactor billing', sessionId='x'))
        reader.PROJECTS = d
        row = reader.list_sessions('replay')[0]
        self.assertTrue(row['hidden'])
        self.assertIsNone(row['title'])
        for live in (False, True):
            saved = reader.LIVE_TAIL
            try:
                reader.LIVE_TAIL = 300                    # live mode reads the tail only: still hidden
                s = reader.Session(p)
                s.refresh(live=live)
            finally:
                reader.LIVE_TAIL = saved
            self.assertTrue(s.info()['hidden'])
            self.assertNotIn('invoices', json.dumps(s.events))

    def test_masked_description_is_flagged(self):
        reader.CONFIG = config.Config({'hide': ['map the']})
        s = reader.Session(NORMAL)
        s.refresh(live=False)
        for e in s.events:
            check_event(self, e)
        spawn = [e for e in s.events if e['k'] in ('spawn', 'arrive')]
        self.assertTrue(spawn and all(e.get('h') == 1 and 'n' not in e for e in spawn))
        self.assertEqual(reader.agent_type_label('globex-reviewer'), 'globex-reviewer')
        reader.CONFIG = config.Config({'hide': ['globex']})
        self.assertEqual(reader.agent_type_label('globex-reviewer'), 'agent')

    def test_no_hide_by_default(self):
        reader.CONFIG = config.Config()
        self.assertEqual(reader.clean_label('Globex audit'), ('Globex audit', False))


class Projects(WithConfig):
    cfg = {'projects': [{'match': '/home/demo/acme-*', 'label': 'Acme', 'skin': 'orb'}],
           'show_agent_descriptions': False}

    def test_project_label_and_skin(self):
        s = reader.Session(NORMAL)
        s.refresh(live=False)
        info = s.info()
        self.assertEqual((info['project'], info['skin']), ('Acme', 'orb'))
        self.assertFalse(any('n' in e for e in s.events))          # descriptions switched off
        rows = {r['id'][:1]: r for r in reader.list_sessions('replay')}
        self.assertEqual(rows['1']['project'], 'Acme')
        self.assertIsNone(rows['2']['project'])                    # no match: no project label at all

    def test_titles_switched_off(self):
        reader.CONFIG = config.Config({'show_titles': False})
        self.assertEqual(reader.session_title(NORMAL), (None, False))


class Tolerance(WithConfig):
    """The format is undocumented: unknown fields, broken lines and odd types never crash the reader."""

    def test_malformed_session(self):
        for live in (False, True):
            s = reader.Session(WEIRD)
            s.refresh(live=live)                                   # must not raise
            for e in s.events:
                check_event(self, e)
            kinds = [e['k'] for e in s.events]
            self.assertIn('search', kinds)                         # the one valid tool call is still seen
            self.assertIn('edit', kinds)
            self.assertIn('spawn', kinds)
            self.assertNotIn(SECRET, json.dumps(dict(s.info(), events=s.events)))
            self.assertEqual(s.refresh(live=live), [])             # the truncated last line is not read yet
        rows = reader.list_sessions('replay')
        self.assertTrue(any(r['id'].startswith('2') for r in rows))

    def test_truncated_line_completes_later(self):
        d = tempfile.mkdtemp()
        try:
            p = os.path.join(d, 's.jsonl')
            shutil.copy(WEIRD, p)
            s = reader.Session(p)
            s.refresh(live=False)
            n = len(s.events)
            with open(p, 'a') as fh:
                fh.write('me":"Glob","input":{}}]}}\n')
            s.refresh(live=False)
            self.assertIn('search', [e['k'] for e in s.events[n:]])
        finally:
            shutil.rmtree(d)

    def test_garbage_files(self):
        d = tempfile.mkdtemp()
        try:
            for name, data in (('empty', b''), ('binary', bytes(range(256)) * 50 + b'\n'), ('nul', b'\x00' * 5000 + b'\n'),
                               ('deep', b'[' * 5000 + b']' * 5000 + b'\n')):
                p = os.path.join(d, name + '.jsonl')
                with open(p, 'wb') as fh:
                    fh.write(data)
                s = reader.Session(p)
                self.assertEqual(s.refresh(live=False), [], name)
                self.assertIsNone(s.waiting())
            self.assertIsNone(reader.Session(os.path.join(d, 'missing.jsonl')).refresh(live=True) or None)
        finally:
            shutil.rmtree(d)

    def test_deep_nesting_does_not_crash(self):
        d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, d)
        p = os.path.join(d, 's.jsonl')
        with open(p, 'w') as fh:
            fh.write('{"type":"assistant","timestamp":"2026-01-15T10:00:00.000Z","message":{"content":' + '[' * 300000 + ']' * 300000 + '}}\n')
            fh.write(line(type='assistant', timestamp='2026-01-15T10:00:01.000Z', message={'id': 'm', 'content': [
                {'type': 'tool_use', 'id': 'g', 'name': 'Grep', 'input': {}}]}))
        for live in (False, True):
            s = reader.Session(p)
            s.refresh(live=live)
            self.assertEqual([e['k'] for e in s.events], ['search'])

    def test_bad_session_ids(self):
        for sid in ('../etc/passwd', '*', '', None, 42, '11111111-1111-4111-8111-11111111111'):
            self.assertIsNone(reader.session_path(sid))
        self.assertTrue(reader.session_path('11111111-1111-4111-8111-111111111111'))


class LiveTail(WithConfig):
    def test_live_reads_only_the_end(self):
        saved = reader.LIVE_TAIL
        try:
            reader.LIVE_TAIL = 600
            s = reader.Session(NORMAL)
            s.refresh(live=True)
            self.assertFalse(any(e['k'] == 'read' for e in s.events))   # the beginning is not replayed
            self.assertEqual(s.refresh(live=True), [])                    # then only what is appended
        finally:
            reader.LIVE_TAIL = saved


class Waiting(WithConfig):
    """"Needs you": a pending question, a permission prompt that lingers, nothing while work goes on."""

    def session(self, blocks, results=(), after=None):
        d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, d)
        p = os.path.join(d, 'sid.jsonl')
        T = '2026-01-15T10:00:%02d.000Z'
        with open(p, 'w') as fh:
            fh.write(line(type='assistant', timestamp=T % 0, message={'id': 'm1', 'content': blocks}))
            for i, tid in enumerate(results):
                fh.write(line(type='user', timestamp=T % (1 + i), message={'content': [{'type': 'tool_result', 'tool_use_id': tid, 'content': 'ok'}]}))
            if after:
                fh.write(line(type='user', timestamp=T % 9, message={'role': 'user', 'content': after}))
        s = reader.Session(p)
        s.refresh(live=False)
        return s, reader.ts('2026-01-15T10:00:00.000Z')

    def test_question(self):
        s, t0 = self.session([{'type': 'tool_use', 'id': 'q', 'name': 'AskUserQuestion', 'input': {}}])
        self.assertEqual(s.waiting(t0 + 1000)['k'], 'question')
        s, t0 = self.session([{'type': 'tool_use', 'id': 'q', 'name': 'AskUserQuestion', 'input': {}}], results=['q'])
        self.assertIsNone(s.waiting(t0 + 1000))

    def test_permission_after_a_delay(self):
        s, t0 = self.session([{'type': 'tool_use', 'id': 'e', 'name': 'Edit', 'input': {}}])
        self.assertIsNone(s.waiting(t0 + 5000))
        self.assertEqual(s.waiting(t0 + reader.PERM_WAIT + 1000)['k'], 'permission')
        self.assertIsNone(s.waiting(t0 + reader.STALE_WAIT + 1000))
        s, t0 = self.session([{'type': 'tool_use', 'id': 'b', 'name': 'Bash', 'input': {}}])
        self.assertIsNone(s.waiting(t0 + 60000))
        self.assertEqual(s.waiting(t0 + reader.BASH_WAIT + 1000)['k'], 'permission')
        s, t0 = self.session([{'type': 'tool_use', 'id': 'a', 'name': 'Agent', 'input': {}}])
        self.assertIsNone(s.waiting(t0 + 600000))

    def test_end_of_turn_question(self):
        ask = [{'type': 'tool_use', 'id': 'w', 'name': reader.WRAP_UP, 'input': {'recap': 'x', 'ask': 'Go?'}}]
        s, t0 = self.session(ask, results=['w'])
        self.assertEqual(s.waiting(t0 + 1000)['k'], 'question')
        s, t0 = self.session(ask, results=['w'], after='yes')
        self.assertIsNone(s.waiting(t0 + 20000))


class Bugs(WithConfig):
    """Bug = the agent is stuck (3 errors in a row, slips excluded); a slip it fixes itself is not one."""

    def events(self, steps):
        d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, d)
        p = os.path.join(d, 'sid.jsonl')
        with open(p, 'w') as fh:
            for i, (name, err, text) in enumerate(steps):
                T = '2026-01-15T10:%02d:00.000Z' % i
                fh.write(line(type='assistant', timestamp=T, message={'id': 'm%d' % i, 'content': [{'type': 'tool_use', 'id': 't%d' % i, 'name': name, 'input': {}}]}))
                r = {'type': 'tool_result', 'tool_use_id': 't%d' % i, 'content': text}
                if err:
                    r['is_error'] = True
                fh.write(line(type='user', timestamp=T, message={'content': [r]}))
        s = reader.Session(p)
        s.refresh(live=False)
        for e in s.events:
            check_event(self, e)
        return [e for e in s.events if e['k'] == 'error']

    def test_isolated_slips(self):
        errs = self.events([('Read', True, 'File does not exist.'), ('Bash', True, 'Exit code 1'), ('Bash', False, 'ok'),
                            ('Edit', True, '<tool_use_error>String to replace not found</tool_use_error>'),
                            ('Bash', True, 'Exit code 1'), ('Bash', True, 'Exit code 1')])
        self.assertEqual(len(errs), 5)
        self.assertFalse(any('b' in e for e in errs))

    def test_stuck_agent(self):
        errs = self.events([('Bash', True, 'Exit code 1'), ('Read', True, 'File does not exist.'),
                            ('Bash', True, 'Exit code 2'), ('Write', True, 'EACCES'), ('Bash', True, 'Exit code 1')])
        bugs = [e for e in errs if e.get('b')]
        self.assertEqual(len(bugs), 1)
        self.assertEqual(bugs[0]['s'], 'Bash')


class Inventory(WithConfig):
    def test_list_schema(self):
        rows = reader.list_sessions('replay')
        self.assertEqual(len(rows), 4)
        for r in rows:
            self.assertEqual(set(r), {'id', 'project', 'skin', 'hidden', 'title', 'title_hidden', 'auto', 'start', 'last',
                                      'subagents', 'size'})
        rows = {r['id'][:1]: r for r in rows}
        self.assertTrue(rows['4']['auto'])
        self.assertFalse(rows['1']['auto'])
        self.assertEqual(rows['1']['subagents'], 1)
        self.assertNotIn(SECRET, json.dumps(list(rows.values())))

    def test_claude_config_dir(self):
        saved = os.environ.get('CLAUDE_CONFIG_DIR')
        try:
            os.environ['CLAUDE_CONFIG_DIR'] = '/opt/other-claude'
            self.assertEqual(reader.projects_dir(), os.path.join('/opt/other-claude', 'projects'))
            del os.environ['CLAUDE_CONFIG_DIR']
            self.assertEqual(reader.projects_dir(), os.path.join(os.path.expanduser('~'), '.claude', 'projects'))
        finally:
            if saved is not None:
                os.environ['CLAUDE_CONFIG_DIR'] = saved


class ReadOnly(unittest.TestCase):
    def test_no_write_no_network_in_the_code(self):
        pkg = os.path.join(ROOT, 'src', 'orbital_crew')
        for f in ('reader.py', 'server.py', 'config.py'):
            with open(os.path.join(pkg, f)) as fh:
                src = fh.read()
            self.assertNotRegex(src, r"open\([^)]*['\"][wax]b?\+?['\"]", f)
            for bad in ('os.remove', 'os.unlink', 'shutil', 'os.rename', 'urlopen', 'import requests', 'urllib.request',
                        'socket.create_connection', 'http.client'):
                self.assertNotIn(bad, src, f)
        with open(os.path.join(pkg, 'server.py')) as fh:
            self.assertIn("('127.0.0.1', port)", fh.read())


@unittest.skipUnless(os.path.isdir(reader.projects_dir()), 'no local Claude Code transcripts')
class LocalSessions(unittest.TestCase):
    """Optional: the reader on this machine's real transcripts. Only the anonymous schema may come out;
    nothing is printed or stored."""

    def test_schema_on_recent_sessions(self):
        rows = reader.list_sessions('replay', limit=15)
        for r in rows:
            if r['title'] is not None:
                self.assertLessEqual(len(r['title']), 40)
            p = reader.session_path(r['id'])
            if not p or os.path.getsize(p) > 60000000:
                continue
            s = reader.Session(p)
            s.refresh(live=False)
            for e in s.events:
                check_event(self, e)
            self.assertEqual(sum(1 for e in s.events if e['k'] == 'arrive'), sum(1 for e in s.events if e['k'] == 'leave'))


if __name__ == '__main__':
    unittest.main()
