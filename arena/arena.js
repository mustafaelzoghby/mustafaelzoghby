'use strict';
// Spider-Dev Arena: grades visitor answers (GitHub Issues), rotates the daily challenge,
// and generates the animated challenge card + Hall of Fame SVGs. Zero dependencies (Node 18+).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const README = path.join(ROOT, 'README.md');
const ASSETS = path.join(ROOT, 'assets');
const STATE_PATH = path.join(__dirname, 'state.json');
const PROBLEMS = JSON.parse(fs.readFileSync(path.join(__dirname, 'problems.json'), 'utf8'));
const state = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));

const repo = process.env.GITHUB_REPOSITORY || 'mustafaelzoghby/mustafaelzoghby';
const token = process.env.GITHUB_TOKEN;
const today = new Date().toISOString().slice(0, 10);
const FONT = "'Segoe UI', Roboto, Arial, Helvetica, sans-serif";

// ---------- helpers ----------
function save() {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n');
}
function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function hash(s) {
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 8);
}
function wrap(text, max) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > max) {
      if (cur) lines.push(cur);
      cur = w;
    } else {
      cur = (cur + ' ' + w).trim();
    }
  }
  if (cur) lines.push(cur);
  return lines;
}
function shield(s) {
  return encodeURIComponent(String(s).replace(/-/g, '--').replace(/_/g, '__').replace(/ /g, '_'));
}
function problemById(id) {
  return PROBLEMS.find((p) => p.id === id);
}
function pointsOf(rec) {
  return rec.solved.reduce((sum, id) => {
    const p = problemById(id);
    return sum + (p ? p.points || 10 : 0);
  }, 0);
}
function streakOf(rec) {
  const days = new Set(rec.days || []);
  let d = new Date(today + 'T00:00:00Z');
  if (!days.has(d.toISOString().slice(0, 10))) d = new Date(d.getTime() - 86400000);
  let n = 0;
  while (days.has(d.toISOString().slice(0, 10))) {
    n++;
    d = new Date(d.getTime() - 86400000);
  }
  return n;
}
function leaders() {
  return Object.entries(state.solvers)
    .map(([u, d]) => ({ u, n: d.solved.length, pts: pointsOf(d), streak: streakOf(d), first: d.first || today }))
    .sort((a, b) => b.pts - a.pts || b.n - a.n || a.first.localeCompare(b.first));
}

async function api(method, url, body) {
  if (!token) {
    console.log('[no token] would call', method, url);
    return null;
  }
  const res = await fetch('https://api.github.com' + url, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'spider-dev-arena',
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (!res.ok) {
    console.error(method, url, res.status, await res.text());
    return null;
  }
  return res.json();
}

async function fetchAvatar(u) {
  try {
    const r = await fetch('https://github.com/' + u + '.png?size=64');
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    const ct = r.headers.get('content-type') || 'image/png';
    return 'data:' + ct + ';base64,' + buf.toString('base64');
  } catch (e) {
    return null;
  }
}

// ---------- answer checking ----------
function normalize(s) {
  return String(s)
    .toLowerCase()
    .replace(/[`"'*_]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*,\s*/g, ',')
    .trim()
    .replace(/[.!]+$/, '');
}
function extractAnswer(body) {
  const text = String(body || '').replace(/\r/g, '');
  const m = text.match(/answer\s*:\s*(.+)/i);
  if (m) return m[1];
  const first = text.split('\n').map((l) => l.trim()).find(Boolean);
  return first || '';
}

function rotate() {
  if (state.date !== today) {
    state.yesterdayIndex = state.currentIndex;
    state.currentIndex = (state.currentIndex + 1) % PROBLEMS.length;
    state.date = today;
    state.todaySolvers = [];
  }
}

async function grade() {
  const ev = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const issue = ev.issue;
  if (!issue) return;
  const user = issue.user.login;
  const m = String(issue.title).match(/^arena:\s*(p\d+)/i);
  if (!m) return;
  const base = '/repos/' + repo + '/issues/' + issue.number;
  const prob = problemById(m[1].toLowerCase());

  if (!prob) {
    await api('POST', base + '/comments', { body: '🕸️ Could not find that challenge. Please use the option badges on the profile!' });
    await api('PATCH', base, { state: 'closed', state_reason: 'not_planned' });
    return;
  }

  let given = normalize(extractAnswer(issue.body));
  if (prob.options && /^[a-d]$/.test(given)) {
    const opt = prob.options[given.charCodeAt(0) - 97];
    if (opt !== undefined) given = normalize(opt);
  }
  const ok = prob.answers.map(normalize).includes(given);

  if (ok) {
    const rec = state.solvers[user] || (state.solvers[user] = { solved: [], first: today, days: [] });
    if (!rec.days) rec.days = [];
    const isNew = !rec.solved.includes(prob.id);
    if (isNew) rec.solved.push(prob.id);
    if (!rec.days.includes(today)) rec.days.push(today);
    if (prob.id === PROBLEMS[state.currentIndex].id && !state.todaySolvers.includes(user)) {
      state.todaySolvers.push(user);
    }

    const streak = streakOf(rec);
    const lines = [
      '🕷️ **Spot on, @' + user + '!**',
      '',
      '**Why:** ' + prob.explanation,
      '',
      isNew
        ? '🏆 **+' + (prob.points || 10) + ' points!** You now have **' + pointsOf(rec) + '** points' + (streak > 1 ? ' and a 🔥 **' + streak + '-day streak**' : '') + '. Swing back tomorrow for a new challenge!'
        : 'You already cracked this challenge! Swing back tomorrow for the next puzzle.'
    ];
    await api('POST', base + '/comments', { body: lines.join('\n') });
    await api('PATCH', base, { state: 'closed', state_reason: 'completed' });
  } else {
    await api('POST', base + '/comments', {
      body: '❌ Not quite, @' + user + '. Open the hints on the profile and give it another shot — unlimited retries!'
    });
    await api('PATCH', base, { state: 'closed', state_reason: 'not_planned' });
  }
}

// ---------- SVG: challenge card ----------
function chip(x, y, text, fill, color, opacity) {
  const w = Math.round(text.length * 9.2 + 28);
  return {
    w,
    svg:
      '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="28" rx="14" fill="' + fill + '" fill-opacity="' + (opacity || 1) + '"/>' +
      '<text x="' + (x + w / 2) + '" y="' + (y + 19) + '" text-anchor="middle" font-size="14" font-weight="700" fill="' + color + '">' + esc(text) + '</text>'
  };
}

function cardSvg() {
  const p = PROBLEMS[state.currentIndex];
  const lines = wrap(p.question, 62);
  const W = 900;
  const lh = 34;
  const H = 205 + lines.length * lh + 95;
  const P = 2 * ((W - 6 - 44) + (H - 6 - 44)) + 2 * Math.PI * 22;
  const dcol = { Easy: '#22c55e', Medium: '#f59e0b', Hard: '#ef4444' }[p.difficulty] || '#22c55e';

  let x = 40;
  const c1 = chip(x, 118, p.topic || 'DSA', '#0c2d48', '#38bdf8'); x += c1.w + 10;
  const c2 = chip(x, 118, p.difficulty || 'Easy', dcol, dcol, 0.2); x += c2.w + 10;
  const c3 = chip(x, 118, '+' + (p.points || 10) + ' pts', '#3b1d5e', '#d8b4fe');

  const qLines = lines
    .map((l, i) => '<text x="64" y="' + (212 + i * lh) + '" font-size="22" fill="#e2e8f0">' + esc(l) + '</text>')
    .join('\n  ');

  const dots = PROBLEMS.map((_, i) => {
    const cx = 48 + i * 26;
    const cy = H - 50;
    if (i < state.currentIndex) return '<circle cx="' + cx + '" cy="' + cy + '" r="6.5" fill="#22c55e"/>';
    if (i === state.currentIndex) {
      return '<circle cx="' + cx + '" cy="' + cy + '" r="8" fill="#38bdf8"><animate attributeName="r" values="7;11;7" dur="1.8s" repeatCount="indefinite"/><animate attributeName="opacity" values="1;0.45;1" dur="1.8s" repeatCount="indefinite"/></circle>';
    }
    return '<circle cx="' + cx + '" cy="' + cy + '" r="5.5" fill="#1e293b"/>';
  }).join('\n  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">
  <defs>
    <linearGradient id="bd" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ef4444"/><stop offset="50%" stop-color="#a855f7"/><stop offset="100%" stop-color="#38bdf8"/>
    </linearGradient>
    <linearGradient id="bg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#0b0e18"/><stop offset="100%" stop-color="#050508"/>
    </linearGradient>
  </defs>
  <rect x="3" y="3" width="${W - 6}" height="${H - 6}" rx="22" fill="url(#bg)" stroke="#1e293b" stroke-width="2"/>
  <rect x="3" y="3" width="${W - 6}" height="${H - 6}" rx="22" fill="none" stroke="url(#bd)" stroke-width="1.5" stroke-opacity="0.4"/>
  <rect x="3" y="3" width="${W - 6}" height="${H - 6}" rx="22" fill="none" stroke="url(#bd)" stroke-width="4" stroke-linecap="round" stroke-dasharray="${Math.round(P * 0.16)} ${Math.round(P * 0.84)}">
    <animate attributeName="stroke-dashoffset" from="0" to="-${Math.round(P)}" dur="7s" repeatCount="indefinite"/>
  </rect>

  <circle cx="48" cy="52" r="6" fill="#ef4444"><animate attributeName="opacity" values="1;0.25;1" dur="1.6s" repeatCount="indefinite"/></circle>
  <text x="64" y="58" font-size="14" font-weight="700" letter-spacing="2" fill="#94a3b8">LIVE  ·  SPIDER-DEV DAILY CHALLENGE</text>
  <text x="${W - 40}" y="58" text-anchor="end" font-size="14" font-weight="700" letter-spacing="1" fill="#94a3b8">MISSION ${state.currentIndex + 1} / ${PROBLEMS.length}</text>

  <text x="40" y="104" font-size="35" font-weight="800" fill="#f8fafc">${esc(p.title)}</text>
  ${c1.svg}
  ${c2.svg}
  ${c3.svg}

  <line x1="40" y1="166" x2="${W - 40}" y2="166" stroke="#1e293b" stroke-width="1.5"/>
  <rect x="40" y="186" width="5" height="${lines.length * lh - 6}" rx="2.5" fill="url(#bd)"/>
  ${qLines}

  ${dots}
  <text x="${W - 40}" y="${H - 44}" text-anchor="end" font-size="16" font-weight="700" fill="#38bdf8">Pick an option below  ▼</text>
</svg>`;
}

// ---------- SVG: Hall of Fame ----------
function boardSvg(avatars) {
  const W = 900;
  const rows = leaders().slice(0, 5);
  const all = leaders();
  const totalSolves = all.reduce((s, r) => s + r.n, 0);
  const accent = ['#f5c542', '#cbd5e1', '#cd7f32', '#334155', '#334155'];
  const rowH = 64, gap = 10;
  const startY = 112;
  const bodyH = rows.length ? rows.length * (rowH + gap) : 120;
  const todayY = startY + bodyH + 16;
  const H = todayY + 110;
  const defs = [];
  const out = [];

  function avatarEl(u, cx, cy, r, key) {
    const uri = avatars[u];
    if (uri) {
      defs.push('<clipPath id="' + key + '"><circle cx="' + cx + '" cy="' + cy + '" r="' + r + '"/></clipPath>');
      return '<image href="' + uri + '" xlink:href="' + uri + '" x="' + (cx - r) + '" y="' + (cy - r) + '" width="' + (r * 2) + '" height="' + (r * 2) + '" clip-path="url(#' + key + ')"/>';
    }
    return '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="#1e293b"/><text x="' + cx + '" y="' + (cy + 5) + '" text-anchor="middle" font-size="14" font-weight="700" fill="#e2e8f0">' + esc(u[0].toUpperCase()) + '</text>';
  }

  if (!rows.length) {
    out.push('<rect x="30" y="122" width="840" height="90" rx="14" fill="#0f172a" stroke="#1e293b"/>');
    out.push('<text x="450" y="174" text-anchor="middle" font-size="20" font-weight="700" fill="#94a3b8">No solvers on the leaderboard yet — claim the #1 spot today! 🕷️</text>');
  } else {
    rows.forEach((r, i) => {
      const y = startY + i * (rowH + gap);
      const cy = y + rowH / 2;
      const delay = (i * 0.08).toFixed(2);
      const strokeCol = i < 3 ? accent[i] : '#1e293b';
      out.push('<g>');
      out.push('  <animate attributeName="opacity" values="0;0;1" keyTimes="0;' + delay + ';1" dur="1.1s" fill="freeze"/>');
      out.push('  <rect x="30" y="' + y + '" width="840" height="' + rowH + '" rx="14" fill="#0f1524" stroke="' + strokeCol + '" stroke-width="' + (i < 3 ? '2' : '1.2') + '" stroke-opacity="0.9"/>');
      out.push('  <circle cx="68" cy="' + cy + '" r="17" fill="' + accent[i] + '"/>');
      out.push('  <text x="68" y="' + (cy + 6) + '" text-anchor="middle" font-size="16" font-weight="800" fill="#050508">' + (i + 1) + '</text>');
      out.push('  ' + avatarEl(r.u, 124, cy, 22, 'av' + i));
      out.push('  <text x="164" y="' + (cy + 6) + '" font-size="20" font-weight="700" fill="#f8fafc">@' + esc(r.u) + '</text>');
      const streakTxt = r.streak > 1 ? '🔥 ' + r.streak + 'd   ·   ' : '';
      out.push('  <text x="845" y="' + (cy + 6) + '" text-anchor="end" font-size="16" font-weight="700" fill="#38bdf8">' + streakTxt + r.pts + ' pts  (' + r.n + ' solved)</text>');
      out.push('</g>');
    });
  }

  out.push('<text x="40" y="' + todayY + '" font-size="14" font-weight="700" letter-spacing="1.5" fill="#94a3b8">SOLVED TODAY (' + state.todaySolvers.length + ')</text>');
  if (state.todaySolvers.length) {
    state.todaySolvers.slice(0, 14).forEach((u, i) => {
      const cx = 62 + i * 48;
      const cy = todayY + 46;
      out.push(avatarEl(u, cx, cy, 19, 'ts' + i));
    });
  } else {
    out.push('<text x="40" y="' + (todayY + 52) + '" font-size="17" fill="#64748b">Nobody yet today. Be the first! 🚀</text>');
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">
  <defs>
    <linearGradient id="bd" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ef4444"/><stop offset="50%" stop-color="#a855f7"/><stop offset="100%" stop-color="#38bdf8"/>
    </linearGradient>
    <linearGradient id="bg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#0b0e18"/><stop offset="100%" stop-color="#050508"/>
    </linearGradient>
    ${defs.join('\n    ')}
  </defs>
  <rect x="3" y="3" width="${W - 6}" height="${H - 6}" rx="22" fill="url(#bg)" stroke="url(#bd)" stroke-width="2.5"/>
  <text x="40" y="58" font-size="30" font-weight="800" fill="#f8fafc">🏆 Spider-Dev Hall of Fame</text>
  <text x="40" y="86" font-size="15" fill="#94a3b8">${all.length} solver${all.length === 1 ? '' : 's'}  ·  ${totalSolves} correct answer${totalSolves === 1 ? '' : 's'}  ·  daily puzzles, points &amp; streaks</text>
  ${out.join('\n  ')}
</svg>`;
}

// ---------- README block ----------
function textUrl(p) {
  return 'https://github.com/' + repo + '/issues/new?title=' + encodeURIComponent('arena: ' + p.id) + '&body=' + encodeURIComponent('Answer: ');
}
function optionUrl(p, opt) {
  return 'https://github.com/' + repo + '/issues/new?title=' + encodeURIComponent('arena: ' + p.id) + '&body=' + encodeURIComponent('Answer: ' + opt);
}

function buildSection(hCard, hBoard) {
  const p = PROBLEMS[state.currentIndex];
  const out = [];
  out.push('<!--ARENA:START-->');
  out.push('<p align="center">');
  out.push('  <a href="' + textUrl(p) + '"><img src="assets/arena-card.svg?v=' + hCard + '" width="100%" alt="Today\'s Spider-Dev Challenge" /></a>');
  out.push('</p>');
  out.push('');

  p.hints.forEach((h, i) => {
    out.push('<details><summary>💡 <b>Hint ' + (i + 1) + '</b> (click to reveal)</summary>');
    out.push('');
    out.push('&nbsp;&nbsp;&nbsp;&nbsp;' + h);
    out.push('');
    out.push('</details>');
    out.push('');
  });

  out.push('<p align="center"><b>👇 Think first, then pick your answer. One click opens a pre-filled issue — just press "Submit new issue".</b></p>');
  out.push('');
  out.push('<p align="center">');
  (p.options || []).forEach((opt, i) => {
    const letter = String.fromCharCode(65 + i);
    out.push('  <a href="' + optionUrl(p, opt) + '"><img src="https://img.shields.io/badge/' + shield(letter) + '-' + shield(opt) + '-0f172a?style=for-the-badge&labelColor=ef4444" alt="Option ' + letter + ': ' + esc(opt) + '" /></a>');
  });
  out.push('</p>');
  out.push('');
  out.push('<p align="center"><sub>Prefer typing? <a href="' + textUrl(p) + '">Answer manually</a>. The Spider-Dev bot grades your answer within a minute!</sub></p>');
  out.push('');
  out.push('<p align="center">');
  out.push('  <a href="https://github.com/' + repo.split('/')[0] + '"><img src="assets/arena-board.svg?v=' + hBoard + '" width="100%" alt="Spider-Dev Hall of Fame" /></a>');
  out.push('</p>');
  out.push('');

  if (state.yesterdayIndex !== null && state.yesterdayIndex !== undefined) {
    const y = PROBLEMS[state.yesterdayIndex];
    out.push('<details><summary>📖 <b>Yesterday\'s solution:</b> ' + y.title + '</summary>');
    out.push('');
    out.push('&nbsp;&nbsp;&nbsp;&nbsp;**Answer: ' + y.answers[0] + '**. ' + y.explanation);
    out.push('');
    out.push('</details>');
    out.push('');
  }
  out.push('<!--ARENA:END-->');
  return out.join('\n');
}

async function render() {
  fs.mkdirSync(ASSETS, { recursive: true });
  const card = cardSvg();
  const users = Array.from(new Set(leaders().slice(0, 5).map((r) => r.u).concat(state.todaySolvers.slice(0, 10))));
  const avatars = {};
  await Promise.all(users.map(async (u) => { avatars[u] = await fetchAvatar(u); }));
  const board = boardSvg(avatars);
  fs.writeFileSync(path.join(ASSETS, 'arena-card.svg'), card);
  fs.writeFileSync(path.join(ASSETS, 'arena-board.svg'), board);

  const s = fs.readFileSync(README, 'utf8');
  const re = /<!--ARENA:START-->[\s\S]*<!--ARENA:END-->/;
  if (!re.test(s)) {
    console.error('ARENA markers not found in README.md');
    process.exit(1);
  }
  fs.writeFileSync(README, s.replace(re, () => buildSection(hash(card), hash(board))));
}

(async () => {
  const ev = process.env.GITHUB_EVENT_NAME;
  const mode = process.argv[2] || (ev === 'issues' ? 'grade' : ev === 'schedule' ? 'rotate' : 'render');
  if (mode === 'grade') await grade();
  else if (mode === 'rotate') rotate();
  save();
  await render();
})();
