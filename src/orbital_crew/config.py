"""User configuration: optional, local, read once at start.

Default location: $ORBITAL_CREW_CONFIG, else $XDG_CONFIG_HOME/orbital-crew/config.json,
else ~/.config/orbital-crew/config.json. A missing file means defaults (every session is a generic
robot labelled with its session title). An invalid file stops the program: the `hide` list is a privacy
control, so it is never silently ignored.

{
  "lang": "en",                      # "en" or "fr"
  "show_titles": true,               # session titles as labels (false: "Session A", "Session B"...)
  "show_agent_descriptions": true,   # sub-agent task descriptions as labels (false: agent type only)
  "hide": ["acme", "secret-project"],# case-insensitive keywords: a session whose working directory
                                     # contains one is shown as "hidden" with no label at all; a title
                                     # or description containing one is replaced by "hidden"
  "projects": [                      # first match wins; glob on the session's working directory
    {"match": "~/code/assistant*", "label": "Assistant", "skin": "orb"},
    {"match": "*/infra", "skin": "engineer"}
  ],
  "agent_skins": {"code-reviewer": "analyst"}   # sub-agent type -> skin
}
"""
import fnmatch
import json
import os

SKINS = ('orb', 'engineer', 'analyst', 'creator', 'robot', 'drone')
LANGS = ('en', 'fr')
# light built-in sub-agents fly in as drones; any other type is a robot unless configured
DEFAULT_AGENT_SKINS = {'Explore': 'drone', 'Plan': 'drone', 'web-fetch': 'drone', 'claude-code-guide': 'drone',
                       'statusline-setup': 'drone'}
LABEL_MAX = 40
KEYS = {'lang', 'show_titles', 'show_agent_descriptions', 'hide', 'projects', 'agent_skins'}


class ConfigError(Exception):
    pass


def default_path():
    env = os.environ.get('ORBITAL_CREW_CONFIG')
    if env:
        return os.path.expanduser(env)
    base = os.environ.get('XDG_CONFIG_HOME') or os.path.join(os.path.expanduser('~'), '.config')
    return os.path.join(base, 'orbital-crew', 'config.json')


class Config:
    def __init__(self, data=None):
        if data is None:
            data = {}
        if not isinstance(data, dict):
            raise ConfigError('the config must be a JSON object')
        unknown = set(data) - KEYS
        if unknown:                  # a misspelled "hide" must not silently mask nothing
            raise ConfigError('unknown key(s): %s (allowed: %s)' % (', '.join(sorted(unknown)), ', '.join(sorted(KEYS))))
        self.lang = data.get('lang', 'en')
        if self.lang not in LANGS:
            raise ConfigError('"lang" must be one of %s' % ', '.join(LANGS))
        self.show_titles = _bool(data, 'show_titles', True)
        self.show_agent_descriptions = _bool(data, 'show_agent_descriptions', True)
        hide = data.get('hide', [])
        if not isinstance(hide, list) or not all(isinstance(k, str) and k.strip() for k in hide):
            raise ConfigError('"hide" must be a list of non-empty strings')
        self.hide = tuple(k.strip().lower() for k in hide)
        projects = data.get('projects', [])
        if not isinstance(projects, list):
            raise ConfigError('"projects" must be a list')
        self.projects = []
        for i, p in enumerate(projects):
            if not isinstance(p, dict) or not isinstance(p.get('match'), str) or not p['match'].strip():
                raise ConfigError('projects[%d] needs a "match" glob' % i)
            if set(p) - {'match', 'label', 'skin'}:
                raise ConfigError('projects[%d]: unknown key(s) %s' % (i, ', '.join(sorted(set(p) - {'match', 'label', 'skin'}))))
            label, skin = p.get('label'), p.get('skin')
            if label is not None and not isinstance(label, str):
                raise ConfigError('projects[%d].label must be a string' % i)
            if skin is not None and skin not in SKINS:
                raise ConfigError('projects[%d].skin must be one of %s' % (i, ', '.join(SKINS)))
            self.projects.append({'match': os.path.expanduser(p['match'].strip()),
                                  'label': ' '.join(label.split())[:LABEL_MAX] if label else None, 'skin': skin})
        skins = data.get('agent_skins', {})
        if not isinstance(skins, dict) or not all(isinstance(k, str) and v in SKINS for k, v in skins.items()):
            raise ConfigError('"agent_skins" must map agent types to one of %s' % ', '.join(SKINS))
        self.agent_skins = dict(DEFAULT_AGENT_SKINS, **skins)

    def hidden(self, text):
        """Does this text contain a hide keyword?"""
        low = str(text or '').lower()
        return any(k in low for k in self.hide)

    def project_for(self, cwds):
        """{'label', 'skin'} of the first project whose glob matches one of the working directories, or None."""
        for p in self.projects:
            for c in cwds:
                if isinstance(c, str) and (fnmatch.fnmatchcase(c, p['match']) or fnmatch.fnmatchcase(c, p['match'] + '/*')):
                    return p
        return None

    def public(self):
        """What the page may know: language, label switches and the agent type -> skin map. Never the globs or keywords."""
        return {'lang': self.lang, 'agent_skins': self.agent_skins, 'skins': list(SKINS)}


def _bool(data, key, default):
    v = data.get(key, default)
    if not isinstance(v, bool):
        raise ConfigError('"%s" must be true or false' % key)
    return v


def load(path=None):
    path = path or default_path()
    if not os.path.exists(path):
        return Config()
    try:
        with open(path, 'rb') as fh:
            data = json.loads(fh.read().decode('utf-8'))
    except (OSError, ValueError) as e:
        raise ConfigError('cannot read %s: %s' % (path, e))
    return Config(data)
