"""Config validation, the closed static routes of the server, and a real server answering over HTTP on fixtures."""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'src'))
from orbital_crew import config, server  # noqa: E402

FIX = os.path.join(ROOT, 'tests', 'fixtures')


class Config(unittest.TestCase):
    def test_defaults(self):
        c = config.Config()
        self.assertEqual(c.hide, ())
        self.assertEqual(c.agent_skins['Explore'], 'drone')
        self.assertTrue(c.show_titles)
        self.assertEqual(set(c.public()), {'lang', 'agent_skins', 'skins'})   # never globs or keywords

    def test_invalid_configs_are_refused(self):
        for bad in ([], {'hide': 'x'}, {'hide': ['']}, {'lang': 'de'}, {'projects': [{'label': 'x'}]},
                    {'projects': [{'match': '*', 'skin': 'dragon'}]}, {'agent_skins': {'x': 'dragon'}}, {'show_titles': 'no'},
                    {'hidden': ['acme']}, {'Hide': ['acme']}, {'projects': [{'match': '*', 'skn': 'orb'}]}):
            with self.assertRaises(config.ConfigError, msg=bad):
                config.Config(bad)

    def test_load_file(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(config.load(os.path.join(d, 'missing.json')).hide, ())
            p = os.path.join(d, 'c.json')
            with open(p, 'w') as fh:
                fh.write('{"hide": ["Acme"], "projects": [{"match": "~/code/*", "skin": "engineer"}]}')
            c = config.load(p)
            self.assertEqual(c.hide, ('acme',))
            self.assertEqual(c.project_for([os.path.expanduser('~/code/x/sub')])['skin'], 'engineer')
            with open(p, 'w') as fh:
                fh.write('{broken')
            with self.assertRaises(config.ConfigError):
                config.load(p)

    def test_env_path(self):
        saved = os.environ.get('ORBITAL_CREW_CONFIG')
        try:
            os.environ['ORBITAL_CREW_CONFIG'] = '/tmp/x.json'
            self.assertEqual(config.default_path(), '/tmp/x.json')
        finally:
            if saved is None:
                os.environ.pop('ORBITAL_CREW_CONFIG', None)
            else:
                os.environ['ORBITAL_CREW_CONFIG'] = saved


class Routes(unittest.TestCase):
    def test_closed_routes(self):
        self.assertTrue(server.ASSET_RE.match('/assets/skins/orb-tq.webp'))
        self.assertTrue(server.STATIC_RE.match('/engine.js'))
        for bad in ('/assets/../server.py', '/assets/skins/../../server.py', '/assets/other/x.webp', '/assets/skins/orb.png',
                    '/assets/skins/Orb-tq.webp', '/../reader.py', '/a/b.js', '/server.py'):
            self.assertFalse(server.ASSET_RE.match(bad) or server.STATIC_RE.match(bad), bad)

    def test_every_referenced_asset_exists(self):
        web = os.path.join(ROOT, 'src', 'orbital_crew', 'web')
        for f in ['station/interior-landscape', 'station/interior-portrait', 'station/shuttle', 'station/drone-tq', 'station/drone-back'] + \
                 ['station/sat-%d' % i for i in range(1, 5)] + ['station/bug-%d-%s' % (i, f) for i in range(1, 5) for f in 'ab'] + \
                 ['skins/orb-%s' % v for v in ('front', 'tq', 'side', 'back')] + \
                 ['skins/%s-%s' % (n, v) for n in ('engineer', 'analyst', 'creator', 'robot') for v in ('tq', 'back', 'walk-front', 'walk-back', 'work')]:
            self.assertTrue(os.path.isfile(os.path.join(web, 'assets', f + '.webp')), f)


class LiveServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        s = socket.socket(); s.bind(('127.0.0.1', 0)); cls.port = s.getsockname()[1]; s.close()
        cls.cfg = tempfile.NamedTemporaryFile('w', suffix='.json', delete=False)
        json.dump({'hide': ['globex'], 'projects': [{'match': '/home/demo/acme-app', 'label': 'Acme', 'skin': 'orb'}]}, cls.cfg)
        cls.cfg.close()
        env = dict(os.environ, CLAUDE_CONFIG_DIR=FIX, PYTHONPATH=os.path.join(ROOT, 'src'))
        cls.srv = subprocess.Popen([sys.executable, '-m', 'orbital_crew', 'serve', '--port', str(cls.port), '--config', cls.cfg.name],
                                   env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(60):
            try:
                cls.get('/api/ping'); break
            except Exception:
                time.sleep(0.1)

    @classmethod
    def tearDownClass(cls):
        cls.srv.terminate(); cls.srv.wait(5)
        os.unlink(cls.cfg.name)

    @classmethod
    def get(cls, path, host=None):
        req = urllib.request.Request('http://127.0.0.1:%d%s' % (cls.port, path), headers={'Host': host} if host else {})
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status, r.read()

    def test_api(self):
        code, body = self.get('/api/sessions?scope=replay')
        rows = {r['id'][:1]: r for r in json.loads(body)}
        self.assertEqual(rows['1']['project'], 'Acme')
        self.assertTrue(rows['3']['hidden'])
        self.assertNotIn(b'FIXTURE-SECRET', body)
        self.assertNotIn(b'lobex', body)
        self.assertNotIn(b'/home', body)
        code, body = self.get('/api/events?mode=replay&id=11111111-1111-4111-8111-111111111111')
        d = json.loads(body)
        self.assertEqual(d['skin'], 'orb')
        self.assertTrue(d['events'])
        self.assertNotIn(b'FIXTURE-SECRET', body)
        code, body = self.get('/api/events?mode=live&id=22222222-2222-4222-8222-222222222222&cursor=abc')
        self.assertEqual(code, 200)
        code, body = self.get('/api/config')
        self.assertNotIn(b'globex', body)
        self.assertNotIn(b'acme', body)

    def test_refusals(self):
        for path in ('/api/events?id=../../etc', '/nope', '/server.py'):
            with self.assertRaises(urllib.error.HTTPError) as cm:
                self.get(path)
            self.assertEqual(cm.exception.code, 404, path)
        with self.assertRaises(urllib.error.HTTPError) as cm:
            self.get('/api/config', host='evil.example')
        self.assertEqual(cm.exception.code, 403)
        req = urllib.request.Request('http://127.0.0.1:%d/api/stop' % self.port, data=b'', method='POST')
        with self.assertRaises(urllib.error.HTTPError):      # no header: no stop
            urllib.request.urlopen(req, timeout=5)
        self.assertEqual(self.get('/api/ping')[0], 200)


if __name__ == '__main__':
    unittest.main()


class CommandLine(unittest.TestCase):
    """--background, reuse, stop, idle exit, with a hostile http_proxy in the environment (must never be used)."""

    def run_cli(self, *args, env=None):
        e = dict(os.environ, PYTHONPATH=os.path.join(ROOT, 'src'), http_proxy='http://127.0.0.1:9', HTTP_PROXY='http://127.0.0.1:9',
                 CLAUDE_CONFIG_DIR=FIX, ORBITAL_CREW_CONFIG=os.path.join(FIX, 'none.json'), **(env or {}))
        return subprocess.run([sys.executable, '-m', 'orbital_crew'] + list(args), env=e, capture_output=True, text=True, timeout=30)

    def test_background_lifecycle(self):
        s = socket.socket(); s.bind(('127.0.0.1', 0)); port = str(s.getsockname()[1]); s.close()
        r = self.run_cli('live', '--background', '--no-open', '--port', port)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('127.0.0.1:%s/#live' % port, r.stdout)
        r = self.run_cli('demo', '--background', '--no-open', '--port', port)     # reused, with a notice
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('already running', r.stderr)
        r = self.run_cli('stop', '--port', port)
        self.assertIn('Stopped', r.stdout)
        time.sleep(0.5)
        r = self.run_cli('stop', '--port', port)
        self.assertIn('Nothing running', r.stdout)
        r = self.run_cli('demo', '--background', '--no-open', '--port', port)     # demo-only server...
        self.assertEqual(r.returncode, 0, r.stderr)
        r = self.run_cli('live', '--background', '--no-open', '--port', port)     # ...is never reused for live
        self.assertEqual(r.returncode, 3)
        self.assertIn('demo-only', r.stderr)
        self.assertIn('Stopped', self.run_cli('stop', '--port', port).stdout)

    def test_bad_port_variable_and_bad_config(self):
        r = self.run_cli('stop', env={'ORBITAL_CREW_PORT': 'abc'})
        self.assertEqual(r.returncode, 0, r.stderr)
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as fh:
            fh.write('{"hidden": ["x"]}')
        try:
            r = self.run_cli('demo', '--no-open', '--config', fh.name)
            self.assertEqual(r.returncode, 2)
            self.assertIn('unknown key', r.stderr)
        finally:
            os.unlink(fh.name)

    def test_idle_exit(self):
        s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
        e = dict(os.environ, PYTHONPATH=os.path.join(ROOT, 'src'), CLAUDE_CONFIG_DIR=FIX)
        p = subprocess.Popen([sys.executable, '-m', 'orbital_crew', 'serve', '--port', str(port), '--idle-exit', '1'],
                             env=e, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            self.assertEqual(p.wait(20), 0)                    # stops by itself without any request
        finally:
            if p.poll() is None:
                p.kill()


class DemoOnly(unittest.TestCase):
    """`orbital-crew demo` starts a demo-only server: no session is returned and no transcript file is even opened
    (checked with a Python audit hook in the server process: open, scandir and listdir under the transcript folder)."""

    HOOK = r'''
import os, sys
FIX, LOG = os.path.realpath(sys.argv[1]), sys.argv[2]
def hook(event, args):
    if event in ('open', 'os.scandir', 'os.listdir', 'glob.glob', 'os.stat') and args:
        p = args[0]
        if isinstance(p, bytes):
            p = p.decode('utf-8', 'replace')
        if isinstance(p, str) and os.path.realpath(p).startswith(FIX):
            with LOG_FH_LOCK:
                LOG_FH.write(event + ' ' + p + '\n'); LOG_FH.flush()
import threading
LOG_FH_LOCK = threading.Lock()
LOG_FH = open(LOG, 'w')
sys.addaudithook(hook)
from orbital_crew.cli import main
sys.exit(main(sys.argv[3:]))
'''

    def test_demo_server_reads_nothing(self):
        s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
        with tempfile.TemporaryDirectory() as d:
            log, script = os.path.join(d, 'opened.log'), os.path.join(d, 'hooked.py')
            with open(script, 'w') as fh:
                fh.write(self.HOOK)
            env = dict(os.environ, CLAUDE_CONFIG_DIR=FIX, PYTHONPATH=os.path.join(ROOT, 'src'),
                       ORBITAL_CREW_CONFIG=os.path.join(d, 'none.json'))
            srv = subprocess.Popen([sys.executable, script, FIX, log, 'demo', '--no-open', '--port', str(port)],
                                   env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                base = 'http://127.0.0.1:%d' % port
                for _ in range(60):
                    try:
                        urllib.request.urlopen(base + '/api/ping', timeout=1).read(); break
                    except Exception:
                        time.sleep(0.1)
                ping = json.loads(urllib.request.urlopen(base + '/api/ping', timeout=5).read())
                self.assertTrue(ping['demo_only'])
                self.assertTrue(json.loads(urllib.request.urlopen(base + '/api/config', timeout=5).read())['demo_only'])
                for path in ('/api/sessions?scope=live', '/api/sessions?scope=replay',
                             '/api/events?mode=replay&id=11111111-1111-4111-8111-111111111111',
                             '/api/events?mode=live&id=11111111-1111-4111-8111-111111111111&cursor=0'):
                    with self.assertRaises(urllib.error.HTTPError) as cm:
                        urllib.request.urlopen(base + path, timeout=5)
                    self.assertEqual(cm.exception.code, 404, path)
                    self.assertNotIn(b'Fix the CSV', cm.exception.read())
                self.assertEqual(urllib.request.urlopen(base + '/', timeout=5).status, 200)
            finally:
                srv.terminate(); srv.wait(5)
            with open(log) as fh:
                self.assertEqual(fh.read(), '', 'the demo server touched the transcript folder')

    def test_the_hook_does_see_a_normal_server_read(self):
        """Control: the same hook on a normal server does log the transcripts it reads."""
        s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
        with tempfile.TemporaryDirectory() as d:
            log, script = os.path.join(d, 'opened.log'), os.path.join(d, 'hooked.py')
            with open(script, 'w') as fh:
                fh.write(self.HOOK)
            env = dict(os.environ, CLAUDE_CONFIG_DIR=FIX, PYTHONPATH=os.path.join(ROOT, 'src'),
                       ORBITAL_CREW_CONFIG=os.path.join(d, 'none.json'))
            srv = subprocess.Popen([sys.executable, script, FIX, log, 'live', '--no-open', '--port', str(port)],
                                   env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                base = 'http://127.0.0.1:%d' % port
                for _ in range(60):
                    try:
                        urllib.request.urlopen(base + '/api/ping', timeout=1).read(); break
                    except Exception:
                        time.sleep(0.1)
                self.assertTrue(json.loads(urllib.request.urlopen(base + '/api/sessions?scope=replay', timeout=5).read()))
            finally:
                srv.terminate(); srv.wait(5)
            with open(log) as fh:
                self.assertIn('.jsonl', fh.read())
