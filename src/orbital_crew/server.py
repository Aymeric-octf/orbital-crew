"""Local HTTP server: 127.0.0.1 only, no dependency, read-only on the Claude Code transcripts.

Routes: / (page), static files of web/, /api/ping, /api/config, /api/sessions?scope=live|replay,
/api/events?id=...&mode=live|replay&cursor=N, POST /api/stop (with the X-Orbital-Crew header).
A demo-only server (serve(demo=True)) never touches the transcripts: both data routes answer 404.
Nothing is logged, nothing is written, no outgoing network call.
"""
import json
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from . import __version__, reader

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'web')
TYPES = {'html': 'text/html; charset=utf-8', 'js': 'text/javascript; charset=utf-8'}
STATIC_RE = re.compile(r'^/([a-z0-9]+(?:-[a-z0-9]+)*)\.(html|js)$')          # flat names only, no free path
ASSET_RE = re.compile(r'^/assets/(station|skins)/([a-z0-9]+(?:-[a-z0-9]+)*)\.webp$')
APP = 'orbital-crew'
LIVE = {}          # id -> Session followed live (8 at most)
REPLAY = {}        # (id, size) -> computed answer
LOCK = threading.Lock()          # live sessions
REPLAY_LOCK = threading.Lock()   # replays (a long parse must not block live polls)
STATE = {'last_hit': time.time(), 'server': None, 'demo': False}


def live_events(sid, cursor):
    path = reader.session_path(sid)
    if not path:
        return None
    with LOCK:
        s = LIVE.get(sid)
        if s is None:
            if len(LIVE) >= 8:
                LIVE.pop(next(iter(LIVE)))
            s = LIVE[sid] = reader.Session(path)
        s.refresh(live=True)
        cursor = max(0, min(cursor, len(s.events)))
        return dict(s.info(), events=s.events[cursor:], cursor=len(s.events), now=int(time.time() * 1000),
                    waiting=s.waiting())


def replay_events(sid):
    path = reader.session_path(sid)
    if not path:
        return None
    key = (sid, os.path.getsize(path))
    with REPLAY_LOCK:
        if key not in REPLAY:
            s = reader.Session(path)
            s.refresh(live=False)
            s.events.sort(key=lambda e: (e['t'], e['k'] != 'arrive', e['k'] == 'leave'))
            if len(REPLAY) > 2:
                REPLAY.clear()
            REPLAY[key] = dict(s.info(), events=s.events, cursor=len(s.events))
        return REPLAY[key]


class Handler(BaseHTTPRequestHandler):
    server_version = 'OrbitalCrew'

    def log_message(self, *args):  # silent: nothing is logged
        pass

    def send(self, code, body, ctype='application/json; charset=utf-8'):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def local_host(self):
        # DNS rebinding guard: answer only when the Host header is the loopback name
        host = (self.headers.get('Host') or '').rsplit(':', 1)[0]
        return host in ('127.0.0.1', 'localhost')

    def do_POST(self):
        if not self.local_host():
            return self.send(403, {'error': 'host refused'})
        # a custom header cannot be sent cross-origin without a preflight, which this server never accepts
        if urlparse(self.path).path == '/api/stop' and self.headers.get('X-Orbital-Crew') == 'stop':
            self.send(200, {'ok': True})
            threading.Thread(target=STATE['server'].shutdown, daemon=True).start()
            return
        return self.send(404, {'error': 'not found'})

    def do_GET(self):
        if not self.local_host():
            return self.send(403, {'error': 'host refused'})
        STATE['last_hit'] = time.time()
        try:
            return self.route()
        except Exception:
            return self.send(500, {'error': 'internal error'})   # no detail: it could carry a path

    def route(self):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        path = '/index.html' if u.path == '/' else u.path
        m = STATIC_RE.match(path)
        if m:
            f = os.path.join(WEB, m.group(1) + '.' + m.group(2))
            if os.path.isfile(f):
                with open(f, 'rb') as fh:
                    return self.send(200, fh.read(), TYPES[m.group(2)])
            return self.send(404, {'error': 'not found'})
        m = ASSET_RE.match(u.path)
        if m:
            f = os.path.join(WEB, 'assets', m.group(1), m.group(2) + '.webp')
            if os.path.isfile(f):
                with open(f, 'rb') as fh:
                    return self.send(200, fh.read(), 'image/webp')
            return self.send(404, {'error': 'not found'})
        if u.path == '/api/ping':
            return self.send(200, {'ok': True, 'app': APP, 'version': __version__, 'demo_only': STATE['demo']})
        if u.path == '/api/config':
            return self.send(200, dict(reader.CONFIG.public(), demo_only=STATE['demo']))
        if STATE['demo'] and u.path in ('/api/sessions', '/api/events'):
            return self.send(404, {'error': 'demo-only server: no session is read'})
        if u.path == '/api/sessions':
            with LOCK:            # a session waiting for the user stays live, even if silent for 10 min
                keep = {sid for sid, s in LIVE.items() if s.waiting()}
            return self.send(200, reader.list_sessions('live' if q.get('scope') == 'live' else 'replay', keep=keep))
        if u.path == '/api/events':
            sid = q.get('id', '')
            if q.get('mode') == 'replay':
                data = replay_events(sid)
            else:
                try:
                    cursor = int(q.get('cursor', '0'))
                except ValueError:
                    cursor = 0
                data = live_events(sid, cursor)
            return self.send(200, data) if data else self.send(404, {'error': 'unknown session'})
        return self.send(404, {'error': 'not found'})


def _watch_parent(pid):
    while True:
        time.sleep(2)
        try:
            os.kill(pid, 0)
        except OSError:
            os._exit(0)


def _watch_idle(seconds):
    while True:
        time.sleep(5)
        if time.time() - STATE['last_hit'] > seconds:
            STATE['server'].shutdown()
            return


def serve(port=4747, parent=None, idle_exit=None, quiet=False, demo=False):
    """Run the server until Ctrl-C, /api/stop, the parent process exit (--parent) or idle_exit seconds
    without any request (background mode: the page pings every 20 s while it is open).
    demo=True: demo-only server, the transcripts are never read."""
    STATE['demo'] = demo
    try:
        srv = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    except OSError:
        print('Port %d is already in use. Try --port.' % port, file=sys.stderr)
        return 3
    STATE['server'] = srv
    if parent:
        threading.Thread(target=_watch_parent, args=(parent,), daemon=True).start()
    if idle_exit:
        threading.Thread(target=_watch_idle, args=(idle_exit,), daemon=True).start()
    if not quiet:
        print('Orbital Crew: http://127.0.0.1:%d  (Ctrl-C to stop)' % port, flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0
