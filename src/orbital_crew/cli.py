"""Command line: orbital-crew [live|replay|demo] [--port N] [--no-open] [--background] [--config PATH]
                  orbital-crew stop [--port N]
"""
import argparse
import json
import os
import subprocess
import sys
import time
import urllib.request
import webbrowser

from . import __version__, config, reader, server

DEFAULT_PORT = 4747
LOCAL = urllib.request.build_opener(urllib.request.ProxyHandler({}))   # never through an http_proxy: loopback only


def ping_info(port):
    """What answers /api/ping on this port (a dict), or None (local request only)."""
    try:
        with LOCAL.open('http://127.0.0.1:%d/api/ping' % port, timeout=0.5) as r:
            d = json.loads(r.read().decode('utf-8'))
            return d if isinstance(d, dict) else {}
    except Exception:
        return None


def ping(port):
    """The app answering on this port, or None."""
    d = ping_info(port)
    return d.get('app') if d is not None else None


def wait_ready(port, seconds=6.0):
    end = time.time() + seconds
    while time.time() < end:
        if ping(port) == server.APP:
            return True
        time.sleep(0.15)
    return False


def url_for(port, mode):
    return 'http://127.0.0.1:%d/#%s' % (port, mode)


def main(argv=None):
    p = argparse.ArgumentParser(prog='orbital-crew', description='A live space-station view of your Claude Code sessions. '
                                'Local, read-only, no network.')
    p.add_argument('mode', nargs='?', default='live', choices=('live', 'replay', 'demo', 'stop', 'serve'),
                   help='live (default): running sessions; replay: a past session; demo: fake data; stop: stop a background server')
    env_port = os.environ.get('ORBITAL_CREW_PORT', '')
    p.add_argument('--port', type=int, default=int(env_port) if env_port.isdigit() else DEFAULT_PORT)
    p.add_argument('--no-open', action='store_true', help='do not open the browser')
    p.add_argument('--background', action='store_true',
                   help='start the server detached and return (it stops itself 10 min after the page is closed)')
    p.add_argument('--config', help='config file (default: ~/.config/orbital-crew/config.json)')
    p.add_argument('--parent', type=int, help=argparse.SUPPRESS)       # used by the macOS app
    p.add_argument('--idle-exit', type=int, help=argparse.SUPPRESS)    # used by --background
    p.add_argument('--demo-only', action='store_true', help=argparse.SUPPRESS)   # serve: never read the transcripts
    p.add_argument('--version', action='version', version='orbital-crew ' + __version__)
    a = p.parse_args(argv)

    if a.mode == 'stop':
        if ping(a.port) != server.APP:
            print('Nothing running on port %d.' % a.port)
            return 0
        try:
            req = urllib.request.Request('http://127.0.0.1:%d/api/stop' % a.port, data=b'', method='POST',
                                         headers={'X-Orbital-Crew': 'stop'})
            LOCAL.open(req, timeout=2).read()
            print('Stopped.')
        except Exception:
            print('Nothing running on port %d.' % a.port)
        return 0

    try:
        reader.CONFIG = config.load(a.config)
    except config.ConfigError as e:
        print('Config error: %s' % e, file=sys.stderr)
        return 2

    if a.mode == 'serve':
        return server.serve(a.port, parent=a.parent, idle_exit=a.idle_exit, quiet=a.parent is not None, demo=a.demo_only)

    mode = a.mode
    info = ping_info(a.port)
    running = info.get('app') if info is not None else None
    if running == server.APP and info.get('demo_only') and mode != 'demo':
        print('A demo-only server is running on port %d: run "orbital-crew stop" first.' % a.port, file=sys.stderr)
        return 3
    if running == server.APP:                       # already running: just show it
        print(url_for(a.port, mode))
        print('(already running: config changes apply after "orbital-crew stop")', file=sys.stderr)
        if not a.no_open:
            webbrowser.open(url_for(a.port, mode))
        return 0
    if running is not None or _port_busy(a.port):
        print('Port %d is used by another program. Try --port.' % a.port, file=sys.stderr)
        return 3

    if a.background:
        cmd = [sys.executable, '-m', 'orbital_crew', 'serve', '--port', str(a.port), '--idle-exit', '600']
        if mode == 'demo':
            cmd.append('--demo-only')               # demo: the transcripts are never read
        if a.config:
            cmd += ['--config', a.config]
        env = dict(os.environ)
        src = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        env['PYTHONPATH'] = src + (os.pathsep + env['PYTHONPATH'] if env.get('PYTHONPATH') else '')
        env['PYTHONDONTWRITEBYTECODE'] = '1'                                  # no .pyc written next to the code
        kw = {'start_new_session': True} if os.name == 'posix' else {'creationflags': 0x00000008 | 0x00000200}
        subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env, **kw)
        if not wait_ready(a.port):
            print('The server did not start on port %d.' % a.port, file=sys.stderr)
            return 1
        print(url_for(a.port, mode))
        if not a.no_open:
            webbrowser.open(url_for(a.port, mode))
        return 0

    if not a.no_open:
        import threading
        threading.Thread(target=lambda: wait_ready(a.port) and webbrowser.open(url_for(a.port, mode)), daemon=True).start()
    return server.serve(a.port, demo=mode == 'demo')


def _port_busy(port):
    import socket
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)   # same as the server: a closing socket is not "busy"
    try:
        s.bind(('127.0.0.1', port))
        return False
    except OSError:
        return True
    finally:
        s.close()


if __name__ == '__main__':
    sys.exit(main())
