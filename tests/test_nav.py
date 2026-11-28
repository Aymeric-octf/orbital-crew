"""Station navigation: characters never leave the walkable floor.

- The masks (web/nav.js), landscape and portrait: every room and passage has free floor, nothing outside the station.
- The #debug=nav check, in a real headless Chrome: one agent walks between every pair of stations, then a crew of 9
  runs at the same time (shuttle arrivals, actions, departures). Positions off the floor: 0. Run at three landscape
  sizes and two portrait sizes (a window taller than wide gets the portrait plate).
Chrome is looked up in $CHROME, then the usual macOS and Linux locations; the browser test is skipped without it.
Run: python3 -m unittest discover -s tests -v
"""
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, 'src', 'orbital_crew', 'web')
CANDIDATES = [os.environ.get('CHROME') or '', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
              '/Applications/Chromium.app/Contents/MacOS/Chromium'] + \
             [shutil.which(n) or '' for n in ('google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser')]
CHROME = next((c for c in CANDIDATES if c and os.path.exists(c)), None)


def mask(layout):
    with open(os.path.join(WEB, 'nav.js'), encoding='utf-8') as f:
        src = f.read()
    d = json.loads(re.search(r'const ST_NAV_DATA = (\{.*\});', src, re.S).group(1))[layout]

    def unpack(rows):
        m = [bytearray(d['w']) for _ in range(d['h'])]
        for y, runs in enumerate(rows):
            x, v = 0, 0
            for n in runs:
                if v:
                    m[y][x:x + n] = b'\x01' * n
                x += n
                v ^= 1
        return m
    return d, unpack(d['rows']), unpack(d['nav'])


def inside(poly, x, y):
    c = False
    for i in range(len(poly)):
        (xi, yi), (xj, yj) = poly[i], poly[i - 1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            c = not c
    return c


class Mask(unittest.TestCase):
    def test_rooms_and_passages(self):
        for layout, size in (('landscape', (416, 240)), ('portrait', (240, 424))):
            d, m, n = mask(layout)
            r = d['res']
            self.assertEqual((d['w'], d['h']), (size[0] * r, size[1] * r))
            for name, poly in list(d['floors'].items()) + list(d['passages'].items()):
                xs, ys = [p[0] for p in poly], [p[1] for p in poly]
                pts = [(x, y) for y in range(int(min(ys) * r), int(max(ys) * r) + 1) for x in range(int(min(xs) * r), int(max(xs) * r) + 1)
                       if n[y][x] and inside(poly, x / r, y / r)]
                self.assertGreater(len(pts), 20, (layout, name))   # each room and passage has free floor
            for y in range(d['h']):                                 # the path mask is inside the floor
                for x in range(d['w']):
                    if n[y][x]:
                        self.assertTrue(m[y][x], (x, y))

    def test_nothing_outside_the_station(self):
        cases = {'landscape': [(10, 10), (30, 120), (5, 230), (410, 20), (205, 230), (300, 225), (410, 120), (60, 130)],
                 'portrait': [(10, 10), (120, 30), (230, 200), (35, 195), (120, 400), (5, 300), (130, 100), (141, 176)]}
        for layout, pts in cases.items():
            d, m, _ = mask(layout)
            r = d['res']
            for x, y in pts:
                self.assertFalse(m[int(y * r)][int(x * r)], (layout, x, y))   # space, walls, airlock, sky, core


@unittest.skipUnless(CHROME, 'Chrome not found (set $CHROME)')
class NavCheck(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        s = socket.socket(); s.bind(('127.0.0.1', 0)); cls.port = s.getsockname()[1]; s.close()
        empty = tempfile.mkdtemp(prefix='orbital-crew-test-')          # no transcript is read: demo mode only
        cls.dirs = [empty]
        env = dict(os.environ, CLAUDE_CONFIG_DIR=empty, ORBITAL_CREW_CONFIG=os.path.join(empty, 'none.json'),
                   PYTHONPATH=os.path.join(ROOT, 'src'))
        cls.srv = subprocess.Popen([sys.executable, '-m', 'orbital_crew', 'serve', '--port', str(cls.port)],
                                   env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(50):
            try:
                socket.create_connection(('127.0.0.1', cls.port), 0.2).close(); break
            except OSError:
                time.sleep(0.1)
        cls.profile = tempfile.mkdtemp(prefix='orbital-crew-chrome-')
        cls.dirs.append(cls.profile)

    @classmethod
    def tearDownClass(cls):
        cls.srv.terminate(); cls.srv.wait(5)
        for d in cls.dirs:
            shutil.rmtree(d, ignore_errors=True)

    def result(self, size):
        url = 'http://127.0.0.1:%d/#demo&debug=nav&shot' % self.port
        out = subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--window-size=' + size,
                              '--virtual-time-budget=9000', '--user-data-dir=' + self.profile,
                              '--dump-dom', url], capture_output=True, text=True, timeout=120).stdout
        m = re.search(r'<title>state (\{.*?\}) end=', out)
        self.assertIsNotNone(m, 'no title')
        state = json.loads(m.group(1).replace('&quot;', '"'))
        self.assertEqual(state.get('mode'), 'demo')
        return state.get('layout'), state.get('nav')

    def test_zero_position_off_the_floor(self):
        for size, layout in (('1320,900', 'landscape'), ('900,600', 'landscape'), ('1920,1080', 'landscape'),
                             ('900,1600', 'portrait'), ('600,1000', 'portrait')):
            lay, r = self.result(size)
            self.assertEqual(lay, layout, size)
            self.assertIsNotNone(r, size)
            self.assertGreaterEqual(r['pairs'], 400, size)
            self.assertGreater(r['positions'], 100000, size)
            self.assertEqual(r['off'], 0, size)
            self.assertEqual(r['unreachable'], 0, size)
            self.assertGreaterEqual(r['crew']['agents'], 9, size)
            self.assertEqual(r['crew']['off'], 0, size)
            self.assertEqual(r['crew']['unreachable'], 0, size)


if __name__ == '__main__':
    unittest.main()
