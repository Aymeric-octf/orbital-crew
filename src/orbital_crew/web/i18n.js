// Interface strings. English by default; French with "lang": "fr" in the config or #lang=fr in the address.
// Canvas text is upper-cased and stripped of accents when drawn, so the French strings keep their accents here.
'use strict';

const STRINGS = {
  en: {
    verbs: { read: 'scans with the beam', search: 'searches the data bays', edit: 'welds a panel', write: 'welds a module',
      bash: 'types at the console', web: 'aims the antenna', mcp: 'goes to the supply pod', plan: 'updates the mission',
      misc: 'tinkers', spawn: 'calls a shuttle', error: 'sparks, alarm', order: 'receives a transmission',
      arrive: 'arrives by shuttle', leave: 'done, leaves through the airlock' },
    bugOn: 'bug in ',
    aTool: 'a tool',
    legend: [['read', 'scanner: read'], ['search', 'data bays: search'], ['edit', 'satellite welding: write'], ['bash', 'console: terminal'],
      ['web', 'antenna: web'], ['mcp', 'supply pod: connector'], ['plan', 'core: task plan'], ['spawn', 'shuttle call: sub-agent'],
      ['error', 'sparks: a slip the agent fixed itself; bug on the screen: agent stuck, 3 errors in a row (hover: where it comes from, click: squash it)'],
      ['order', 'transmission: new request']],
    fakeData: 'FAKE DATA', needsYou: 'NEEDS YOU', permission: 'PERMISSION', question: 'QUESTION', sec: ' S', min: ' MIN',
    others: n => '+ ' + n + ' MORE',
    replayEnd: 'End of replay', replayStats: (a, l, b) => a + ' sub-agent(s) came, ' + l + ' left, ' + b + ' bricks',
    noLive: 'No session running', noLiveSub: 'Start Claude Code, or switch to replay.', noSession: 'No session found', loading: 'Loading…',
    hidden: 'hidden', session: 'Session', headless: 'headless',
    justNow: 'active just now', minAgo: n => 'active ' + n + ' min ago', at: h => 'active at ' + h, onDay: (d, h) => 'active ' + d + ' at ' + h,
    subagents: n => n + ' sub-agent' + (n > 1 ? 's' : ''), started: (d, h) => 'started ' + d + ' at ' + h,
    all: (n, m) => 'All (' + n + ' session' + (n > 1 ? 's' : '') + (m ? ', ' + m + ' skipped' : '') + ')',
    bug: 'BUG · ', unknownTool: 'unknown tool', tool: 'tool', agent: 'Agent: ', sessionL: 'Session: ', time: 'Time: ', squash: 'Click: squash it',
    ui: { live: 'Live', replay: 'Replay', demo: 'Demo', session: 'Session', play: 'Play / pause', speed: 'Speed', restart: 'Restart',
      progress: 'Seek', full: 'Full screen (F)', help: 'What each bubble means' },
  },
  fr: {
    verbs: { read: 'scanne au faisceau', search: 'fouille les baies', edit: 'soude un panneau', write: 'soude un module',
      bash: 'pianote à la console', web: "oriente l'antenne", mcp: 'va à la capsule', plan: 'met à jour la mission',
      misc: 'bricole', spawn: 'appelle une navette', error: 'étincelles, alarme', order: 'reçoit une transmission',
      arrive: 'arrive en navette', leave: 'a fini, repart par le sas' },
    bugOn: 'bug sur ',
    aTool: 'un outil',
    legend: [['read', 'scanner : lecture'], ['search', 'baies de données : recherche'], ['edit', 'soudure du satellite : écriture'], ['bash', 'console : terminal'],
      ['web', 'antenne : web'], ['mcp', 'capsule de ravitaillement : connecteur'], ['plan', 'noyau : plan de tâches'], ['spawn', 'appel de navette : sous-agent'],
      ['error', "étincelles : faux pas corrigé seul ; bestiole sur l'écran : agent bloqué, 3 erreurs d'affilée (survol : d'où ça vient, clic : l'écraser)"],
      ['order', 'transmission : nouvelle demande']],
    fakeData: 'DONNÉES FICTIVES', needsYou: 'ON A BESOIN DE TOI', permission: 'PERMISSION', question: 'QUESTION', sec: ' S', min: ' MIN',
    others: n => '+ ' + n + ' AUTRE' + (n > 1 ? 'S' : ''),
    replayEnd: 'Fin du replay', replayStats: (a, l, b) => a + ' sous-agent(s) venu(s), ' + l + ' reparti(s), ' + b + ' briques',
    noLive: 'Aucune session en cours', noLiveSub: 'Lance Claude Code, ou passe en replay.', noSession: 'Aucune session trouvée', loading: 'Chargement…',
    hidden: 'masqué', session: 'Session', headless: 'sans interface',
    justNow: "actif à l'instant", minAgo: n => 'actif il y a ' + n + ' min', at: h => 'actif à ' + h, onDay: (d, h) => 'actif le ' + d + ' à ' + h,
    subagents: n => n + ' sous-agent' + (n > 1 ? 's' : ''), started: (d, h) => 'commencée le ' + d + ' à ' + h,
    all: (n, m) => 'Toutes (' + n + ' session' + (n > 1 ? 's' : '') + (m ? ', ' + m + ' écartée' + (m > 1 ? 's' : '') : '') + ')',
    bug: 'BUG · ', unknownTool: 'outil inconnu', tool: 'outil', agent: 'Agent : ', sessionL: 'Session : ', time: 'Heure : ', squash: "Clic : l'écraser",
    ui: { live: 'Live', replay: 'Replay', demo: 'Démo', session: 'Session', play: 'Lecture / pause', speed: 'Vitesse', restart: 'Recommencer',
      progress: 'Avancer', full: 'Plein écran (F)', help: 'Ce que veut dire chaque bulle' },
  },
};
let LANG = /(^|[#&])lang=fr\b/.test(location.hash) ? 'fr' : 'en';
let CFG = { agent_skins: {} };                  // filled from /api/config (never globs or keywords)
const T = () => STRINGS[LANG];
const LOCALE = () => (LANG === 'fr' ? 'fr-FR' : undefined);
// static labels of the page (buttons and tooltips)
function applyStrings() {
  document.documentElement.lang = LANG;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = T().ui[el.dataset.i18n];
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = T().ui[el.dataset.i18nTitle];
}
