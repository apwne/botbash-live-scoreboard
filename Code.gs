// BotBash Competition 1: live scoreboard (Google Apps Script web app).
// Storage is the Google Sheet this script is attached to. See SETUP.txt.

// STEP 1 OF SETUP: choose a PIN for you and the TA. Do this BEFORE you deploy.
var SCORER_PIN = 'CHANGE-ME';

var TITLE = 'BotBash Competition 1';
var SUBTITLE = 'ENGR 103-09';
var TEAM_NAMES = ['109-01', '109-02', '109-03', '109-04', '109-05'];

// Each pair meets twice and swaps lanes for the rematch. No team plays two games
// in a row. Games 1-10 are a complete round robin on their own, so stopping
// after game 10 is still fair if class runs out of time.
var SCHEDULE = [
  [1, 2], [3, 4], [1, 5], [2, 3], [4, 5], [1, 3], [2, 4], [3, 5], [1, 4], [2, 5],
  [3, 1], [4, 2], [5, 1], [3, 2], [5, 4], [2, 1], [4, 3], [5, 2], [4, 1], [5, 3]
];

var FIELDS = ['bb1', 'deploy', 'place', 'bb2', 'rb1', 'notch', 'bearsGot', 'humanGot', 'rb2',
              'bearsBack', 'humanBack', 'touched', 'hand', 'timeSec', 'penalty'];
var FIELD_HEADERS = ['B: Speed bump 1', 'B: Deploys bridge', 'B: Places bridge', 'B: Speed bump 2',
                     'R: Speed bump 1', 'R: Traverses notch', 'R: Bears retrieved', 'R: Human retrieved',
                     'R: Speed bump 2', 'R: Bears returned', 'R: Human returned intact',
                     'Touched bot', 'Bridge placed by hand', 'Finish time (s)', 'Penalty'];
var STATE_KEY = 'state';
var STATE_TTL = 30;       // seconds; hand edits in the Sheet reach the page within this time
var FINAL = 'Final', LIVE = 'Live', UPCOMING = 'Upcoming';

// ------------------------------------------------------------------ rules
// These two functions are also sent to the browser so its numbers match exactly.

function scorePoints(s, isFinal) {
  var on = function (k) { return Number(s[k]) ? 1 : 0; };
  var num = function (k) { return Number(s[k]) || 0; };
  var bridger = on('bb1') * 5 + on('deploy') * 20 + (on('hand') ? 0 : on('place') * 20) + on('bb2') * 5;
  var rover = on('rb1') * 5 + on('notch') * 10 + num('bearsGot') * 5 + on('humanGot') * 10 +
              on('rb2') * 5 + num('bearsBack') * 2 + on('humanBack') * 6;
  var complete = bridger === 50 && rover === 50;
  var hasTime = s.timeSec !== '' && s.timeSec !== null && s.timeSec !== undefined;
  var t = Number(s.timeSec);
  var earned = complete && !on('touched') && !on('hand') && hasTime && t >= 0 && t <= 240;
  var time = 0;
  if (earned) time = t <= 30 ? 50 : Math.round(500 * Math.exp(-0.008 * (t - 30))) / 10;
  else if (isFinal) time = 9;
  var penalty = num('penalty');
  return {
    bridger: bridger, rover: rover, time: time, penalty: penalty, complete: complete, earned: earned,
    total: Math.round((bridger + rover + time - penalty) * 10) / 10
  };
}

function applyField(s, field, value) {
  var v = Number(value) || 0;
  if (field === 'timeSec') {
    s.timeSec = (value === '' || value === null || isNaN(Number(value))) ? '' :
                Math.max(0, Math.min(240, Math.round(Number(value) * 10) / 10));
  } else if (field === 'penalty') {
    s.penalty = Math.max(0, Math.min(150, v));
  } else if (field === 'bearsGot' || field === 'bearsBack') {
    s[field] = Math.max(0, Math.min(2, Math.round(v)));
  } else {
    s[field] = v ? 1 : 0;
  }
  if (Number(s.hand)) s.place = 0;
  if (Number(s.bearsBack) > Number(s.bearsGot)) s.bearsBack = s.bearsGot;
  if (!Number(s.humanGot)) s.humanBack = 0;
}

// ------------------------------------------------------------------ web app

function doGet(e) {
  var commentary = e && e.parameter && e.parameter.view === 'commentary';
  var t = HtmlService.createTemplateFromFile(commentary ? 'Commentary' : 'Index');
  t.scorePointsSrc = scorePoints.toString();
  t.applyFieldSrc = applyField.toString();
  t.pageUrl = ScriptApp.getService().getUrl();
  return t.evaluate()
    .setTitle(TITLE + (commentary ? ' Commentary' : ' Live Scores'))
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function getState() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get(STATE_KEY);
  if (hit) return stamp_(hit);
  var lock = LockService.getScriptLock();
  var gotLock = lock.tryLock(3000);
  try {
    var json = JSON.stringify(buildState_());
    if (gotLock) cache.put(STATE_KEY, json, STATE_TTL);
    return stamp_(json);
  } finally {
    if (gotLock) lock.releaseLock();
  }
}

function checkPin(pin) {
  return pinOk_(pin);
}

function setField(pin, gameNo, lane, field, value) {
  return write_(pin, function (state, ss) {
    if (FIELDS.indexOf(field) < 0) throw new Error('Unknown field');
    var g = game_(state, gameNo), s = g.scores[lane === 'B' ? 'B' : 'A'];
    applyField(s, field, value);
    if (g.status === UPCOMING) setStatus_(ss, g, LIVE);
    else writeRow_(ss, g, lane === 'B' ? 'B' : 'A');
  });
}

// Each lane has its own clock. Starting or restarting it clears that lane's finish time.
function startClock(pin, gameNo, lane) {
  return write_(pin, function (state, ss) {
    var g = game_(state, gameNo), l = lane === 'B' ? 'B' : 'A';
    g.clock[l] = Date.now();
    g.scores[l].timeSec = '';
    ss.getSheetByName('Games').getRange(g.n + 1, l === 'A' ? 5 : 6).setValue(g.clock[l]);
    setStatus_(ss, g, LIVE);
  });
}

function setGameStatus(pin, gameNo, status) {
  return write_(pin, function (state, ss) {
    if ([UPCOMING, LIVE, FINAL].indexOf(status) < 0) throw new Error('Unknown status');
    setStatus_(ss, game_(state, gameNo), status);
  });
}

function renameTeam(pin, teamIndex, name) {
  return write_(pin, function (state, ss) {
    var clean = String(name).replace(/^[=+@-]+/, '').trim().slice(0, 30);
    if (!clean || !state.teams[teamIndex]) throw new Error('Enter a team name');
    state.teams[teamIndex].name = clean;
    ss.getSheetByName('Teams').getRange(teamIndex + 2, 2).setValue(clean);
  });
}

function resetAll(pin) {
  if (!pinOk_(pin)) throw new Error('Wrong PIN');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    resetScores();
    return true;
  } finally {
    lock.releaseLock();
  }
}

// ------------------------------------------------------------------ run these from the script editor

// Creates the tabs. Running it also makes Google ask for permission.
function setupCompetition() {
  ensureSheets_(SpreadsheetApp.getActive());
  CacheService.getScriptCache().remove(STATE_KEY);
}

// Clears every score and clock (use after the test run). Team names stay.
function resetScores() {
  var ss = SpreadsheetApp.getActive();
  for (var tries = 1; ; tries++) {              // rebuilds any missing tab; Google can fail briefly
    try { ensureSheets_(ss); break; }
    catch (e) { if (tries === 3) throw e; Utilities.sleep(3000); }
  }
  var blank = FIELDS.map(function (f) { return f === 'timeSec' ? '' : 0; });
  var gameRows = [], scoreRows = [];
  SCHEDULE.forEach(function () {
    gameRows.push([UPCOMING, '', '']);
    scoreRows.push([UPCOMING].concat(blank, [0, 0, 0, 0]));
    scoreRows.push([UPCOMING].concat(blank, [0, 0, 0, 0]));
  });
  ss.getSheetByName('Games').getRange(1, 5, 1, 2).setValues([['Lane A clock started (ms)', 'Lane B clock started (ms)']]);
  ss.getSheetByName('Games').getRange(2, 4, gameRows.length, 3).setValues(gameRows);
  ss.getSheetByName('Scores').getRange(2, 4, scoreRows.length, scoreRows[0].length).setValues(scoreRows);
  SpreadsheetApp.flush();
  CacheService.getScriptCache().remove(STATE_KEY);
}

// ------------------------------------------------------------------ internals

function stamp_(json) {
  return '{"now":' + Date.now() + ',' + json.slice(1);
}

function pinOk_(pin) {
  return SCORER_PIN !== 'CHANGE-ME' && String(pin) === String(SCORER_PIN);
}

function game_(state, n) {
  var g = state.games[Number(n) - 1];
  if (!g) throw new Error('Unknown game');
  return g;
}

function write_(pin, change) {
  if (!pinOk_(pin)) throw new Error('Wrong PIN');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var cache = CacheService.getScriptCache();
    var ss = SpreadsheetApp.getActive();
    var hit = cache.get(STATE_KEY);
    var state = hit ? JSON.parse(hit) : buildState_();
    change(state, ss);
    SpreadsheetApp.flush();
    cache.put(STATE_KEY, JSON.stringify(state), STATE_TTL);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function setStatus_(ss, g, status) {
  g.status = status;
  ss.getSheetByName('Games').getRange(g.n + 1, 4).setValue(status);
  writeRow_(ss, g, 'A');
  writeRow_(ss, g, 'B');
}

function rowFor_(gameNo, lane) {
  return 2 + (gameNo - 1) * 2 + (lane === 'B' ? 1 : 0);
}

function writeRow_(ss, g, lane) {
  var s = g.scores[lane], p = scorePoints(s, g.status === FINAL);
  var row = [g.status].concat(FIELDS.map(function (f) { return s[f]; }), [p.bridger, p.rover, p.time, p.total]);
  ss.getSheetByName('Scores').getRange(rowFor_(g.n, lane), 4, 1, row.length).setValues([row]);
}

function blankScore_() {
  var s = {};
  FIELDS.forEach(function (f) { s[f] = f === 'timeSec' ? '' : 0; });
  return s;
}

function ensureSheets_(ss) {
  var r, i;
  var teams = ss.getSheetByName('Teams');
  if (!teams) {
    teams = ss.insertSheet('Teams');
    teams.getRange(2, 2, TEAM_NAMES.length, 1).setNumberFormat('@');   // keeps 109-01 from becoming a date
    r = [['Team ID', 'Team name']];
    TEAM_NAMES.forEach(function (n, k) { r.push(['T' + (k + 1), n]); });
    teams.getRange(1, 1, r.length, 2).setValues(r);
    teams.setFrozenRows(1);
  }
  if (!ss.getSheetByName('Games')) {
    var games = ss.insertSheet('Games');
    r = [['Game', 'Lane A', 'Lane B', 'Status', 'Lane A clock started (ms)', 'Lane B clock started (ms)']];
    SCHEDULE.forEach(function (p, k) { r.push([k + 1, 'T' + p[0], 'T' + p[1], UPCOMING, '', '']); });
    games.getRange(1, 1, r.length, 6).setValues(r);
    games.setFrozenRows(1);
  }
  if (!ss.getSheetByName('Scores')) {
    var scores = ss.insertSheet('Scores');
    var blank = FIELDS.map(function (f) { return f === 'timeSec' ? '' : 0; });
    r = [['Game', 'Lane', 'Team ID', 'Status'].concat(FIELD_HEADERS, ['Bridger pts', 'Rover pts', 'Time pts', 'Total'])];
    SCHEDULE.forEach(function (p, k) {
      r.push([k + 1, 'A', 'T' + p[0], UPCOMING].concat(blank, [0, 0, 0, 0]));
      r.push([k + 1, 'B', 'T' + p[1], UPCOMING].concat(blank, [0, 0, 0, 0]));
    });
    scores.getRange(1, 1, r.length, r[0].length).setValues(r);
    scores.setFrozenRows(1);
  }
  if (!ss.getSheetByName('Standings')) {
    var st = ss.insertSheet('Standings');
    st.getRange(1, 1, 1, 8).setValues([['Team ID', 'Team name', 'Games final', 'Bridger pts', 'Rover pts', 'Time pts', 'Penalty', 'Total']]);
    for (i = 0; i < TEAM_NAMES.length; i++) {
      var n = i + 2;
      var sum = function (col) { return '=SUMIFS(Scores!' + col + ':' + col + ',Scores!C:C,A' + n + ',Scores!D:D,"' + FINAL + '")'; };
      st.getRange(n, 1).setValue('T' + (i + 1));
      st.getRange(n, 2).setFormula('=INDEX(Teams!B:B,MATCH(A' + n + ',Teams!A:A,0))');
      st.getRange(n, 3).setFormula('=COUNTIFS(Scores!C:C,A' + n + ',Scores!D:D,"' + FINAL + '")');
      st.getRange(n, 4).setFormula(sum('T'));
      st.getRange(n, 5).setFormula(sum('U'));
      st.getRange(n, 6).setFormula(sum('V'));
      st.getRange(n, 7).setFormula(sum('S'));
      st.getRange(n, 8).setFormula(sum('W'));
    }
    st.setFrozenRows(1);
  }
  var first = ss.getSheetByName('Sheet1');
  if (first && ss.getSheets().length > 1) ss.deleteSheet(first);
}

function buildState_() {
  var ss = SpreadsheetApp.getActive();
  if (!ss.getSheetByName('Scores')) ensureSheets_(ss);
  var names = ss.getSheetByName('Teams').getRange(2, 1, TEAM_NAMES.length, 2).getDisplayValues();
  var teams = names.map(function (r) { return { id: r[0], name: r[1] }; });
  var gameRows = ss.getSheetByName('Games').getRange(2, 1, SCHEDULE.length, 6).getValues();
  var scoreRows = ss.getSheetByName('Scores').getRange(2, 5, SCHEDULE.length * 2, FIELDS.length).getValues();
  var games = gameRows.map(function (r, k) {
    var read = function (row) {
      var s = blankScore_();
      FIELDS.forEach(function (f, c) { s[f] = row[c]; });
      return s;
    };
    return {
      n: k + 1, a: r[1], b: r[2], status: r[3], clock: { A: Number(r[4]) || 0, B: Number(r[5]) || 0 },
      scores: { A: read(scoreRows[k * 2]), B: read(scoreRows[k * 2 + 1]) }
    };
  });
  return { title: TITLE, subtitle: SUBTITLE, teams: teams, games: games };
}
