var VIEW = new URLSearchParams(location.search).get('view');
var APP_URL = location.origin + location.pathname.replace(/index\.html$/, '');
document.title = VIEW === 'board' ? 'New Year Game — TV' : VIEW === 'host' ? 'New Year Game — Host' : 'New Year Game';
var LETTERS = ['A', 'B', 'C', 'D'];

function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function call(fn) {
  var args = Array.prototype.slice.call(arguments, 1);
  var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 10000);
  return fetch(CONFIG.url + '/rest/v1/rpc/game_call', {
    method: 'POST', signal: ctl.signal,
    headers: { 'content-type': 'application/json', apikey: CONFIG.key },
    body: JSON.stringify({ fn: fn, args: args })
  }).then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
    .catch(function () { throw new Error('No connection. Please try again.'); })
    .then(function (d) { if (d.error) throw new Error(d.error); return d.result; })
    .finally(function () { clearTimeout(t); });
}
/** Replace el's HTML only when it changed (keeps taps/animations from being interrupted by polling). */
function setHTML(el, html) { if (el._html === html) return false; el._html = html; el.innerHTML = html; return true; }
function toast(msg) {
  var t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.add('hidden'); }, 2600);
}
function qr(el, text, cell) {
  if (!window.qrcode || !text) { el.innerHTML = ''; return; }
  var q = qrcode(0, 'M'); q.addData(text); q.make();
  el.innerHTML = q.createSvgTag({ cellSize: cell || 4, margin: 0, scalable: true });
}
/** Poll fn every ms; never overlaps; pauses while the tab is hidden. */
function poll(fn, ms) {
  var busy = false;
  function tick() { if (busy || document.hidden) return; busy = true; Promise.resolve(fn()).catch(function () {}).then(function () { busy = false; }); }
  tick(); setInterval(tick, ms);
  document.addEventListener('visibilitychange', tick);
}

/* ---- server clock, timer, icons, confetti ---- */
var CLOCK = { off: 0 };
function syncClock(serverNow) { if (serverNow) CLOCK.off = serverNow - Date.now(); }
function now() { return Date.now() + CLOCK.off; }
/** Seconds left on an open question's timer, or null when there is no timer. */
function secsLeft(q) {
  if (!q || q.status !== 'open' || !q.timerSec || !q.openedAt) return null;
  return Math.max(0, (q.openedAt + q.timerSec * 1000 - now()) / 1000);
}
/** True while the drumroll is playing after a reveal. */
function drumming(q) { return q && q.status === 'revealed' && q.revealedAt && now() < q.revealedAt + (q.revealMs || 0); }
function drumLeft(q) { return Math.max(1, Math.ceil((q.revealedAt + q.revealMs - now()) / 1000)); }
function icon(q, i) { var x = q.icons && q.icons[i]; return x ? '<span class="ic" aria-hidden="true">' + esc(x) + '</span>' : ''; }
/** Confetti only for a reveal that just happened, not when a page is reloaded later. */
function freshReveal(q) { return q.revealedAt && now() - q.revealedAt < (q.revealMs || 0) + 8000; }
function every(ms, fn) { setInterval(function () { try { fn(); } catch (e) {} }, ms); }
var REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
function confetti(count) {
  if (REDUCED) return;
  var c = document.createElement('canvas'); c.id = 'confetti'; document.body.appendChild(c);
  var w = c.width = innerWidth, h = c.height = innerHeight, ctx = c.getContext('2d');
  var cols = ['#FFC82C', '#D1263B', '#FFFFFF', '#19A08F'];
  var ps = []; for (var i = 0; i < (count || 140); i++) ps.push({ x: Math.random() * w, y: -20 - Math.random() * h * .4, vx: (Math.random() - .5) * 3, vy: 2 + Math.random() * 4, r: 4 + Math.random() * 6, a: Math.random() * 6, va: (Math.random() - .5) * .3, c: cols[i % cols.length] });
  var t0 = performance.now();
  (function frame(t) {
    ctx.clearRect(0, 0, w, h);
    ps.forEach(function (p) { p.x += p.vx; p.y += p.vy; p.vy += .05; p.a += p.va; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); ctx.restore(); });
    if (t - t0 < 3500) requestAnimationFrame(frame); else c.remove();
  })(t0);
}

/* ---- New Year artwork ---- */
/** A firework of s pixels in two colours. */
function fw(s, c1, c2, style, cls) {
  var o = '';
  for (var i = 0; i < 24; i++) {
    var a = i * Math.PI / 12, L = i % 2 ? [34, 62] : [24, 82], c = i % 2 ? c2 : c1;
    var pt = function (r) { return (100 + r * Math.cos(a)).toFixed(1) + ' ' + (100 + r * Math.sin(a)).toFixed(1); };
    var d = pt(L[1] + 10).split(' ');
    o += '<path d="M' + pt(L[0]) + 'L' + pt(L[1]) + '" stroke="' + c + '"/><circle cx="' + d[0] + '" cy="' + d[1] + '" r="' + (i % 2 ? 3 : 4.5) + '" fill="' + c + '"/>';
  }
  return '<svg class="fw ' + (cls || '') + '" aria-hidden="true" width="' + s + '" height="' + s + '" viewBox="0 0 200 200" fill="none" stroke-width="5" stroke-linecap="round" style="' + (style || '') + '">' + o + '</svg>';
}
var Y = '#FFC82C', R = '#D1263B', W = '#fff', N = '#12164A';
function rocket(w) {
  return '<svg aria-hidden="true" width="' + w + '" height="' + Math.round(w * .44) + '" viewBox="0 0 160 70" style="flex:none;margin-left:-4px"><path d="M8 4h34l10 14v34L42 66H8l12-18V22z" fill="#fff"/><path d="M30 14h82v42H30z" fill="' + R + '"/><path d="M110 8l46 27-46 27z" fill="' + Y + '"/><g fill="#fff"><circle cx="52" cy="35" r="7"/><circle cx="74" cy="35" r="7"/><circle cx="96" cy="35" r="7"/></g></svg>';
}
/** The countdown. fuseTick() moves the spark; w = rocket width. */
function fuse(w) {
  return '<div class="fuse" id="fuse" data-w="' + w + '" role="timer"><div class="track"><div class="burnt"></div>' + fw(Math.round(w / 2), Y, R, '', 'spark') + '<div class="rope"></div>' + rocket(w) + '</div><div class="secs"></div></div>';
}
function fuseTick(q) {
  var el = $('fuse'), left = secsLeft(q);
  if (!el || left === null) return;
  el.querySelector('.burnt').style.width = 'calc((100% - ' + (el.getAttribute('data-w') * 1.25) + 'px) * ' + Math.min(1, 1 - left / q.timerSec).toFixed(4) + ')';
  el.querySelector('.secs').textContent = Math.ceil(left);
  el.classList.toggle('low', left <= 5);
}
/** Shrinks el's text from max until it fits maxH (a number, or its parent's height) and its own width. */
function fit(el, max, min, maxH) {
  if (!el) return;
  for (var s = max; s >= min; s -= 2) {
    el.style.fontSize = s + 'px';
    if (el.offsetHeight <= (maxH || el.parentNode.clientHeight - 44) && el.scrollWidth <= el.clientWidth + 1) return;
  }
}
function text(q, L) { return esc(q.options[LETTERS.indexOf(L)]); }
function each(sel, fn) { Array.prototype.forEach.call(document.querySelectorAll(sel), fn); }

/* ======================= PLAYER ======================= */
var P = { name: localStorage.getItem('nyg_name'), token: localStorage.getItem('nyg_token'), sending: false, last: null, pts: null, err: '' };

function playerInit() {
  $('player').classList.remove('hidden');
  $('p-fw').innerHTML = fw(145, R, Y) + fw(95, W, R);
  $('p-join').onsubmit = function (e) { e.preventDefault(); playerJoin(); };
  if (P.name && P.token) showGame();
  poll(playerRefresh, 1500);
  every(250, function () { if (P.last && P.name) { renderPlayer(P.last); fuseTick(P.last.question); } });
}
function playerJoin() {
  var name = $('p-name').value.trim();
  $('p-joinerr').textContent = '';
  if (!name) { $('p-joinerr').textContent = 'Type your name first.'; return; }
  $('p-joinbtn').disabled = true;
  call('joinGame', name, '').then(function (r) {
    P.name = r.name; P.token = r.token; P.pts = null;
    localStorage.setItem('nyg_name', r.name); localStorage.setItem('nyg_token', r.token);
    showGame(); playerRefresh();
  }).catch(function (e) { $('p-joinerr').textContent = e.message; })
    .then(function () { $('p-joinbtn').disabled = false; });
}
function showGame() { $('p-join').classList.add('hidden'); $('p-game').classList.remove('hidden'); setPlayer('', waiting('Joining…')); }
function playerLogout() {
  localStorage.removeItem('nyg_name'); localStorage.removeItem('nyg_token'); P.name = P.token = P.last = null;
  $('p-game').classList.add('hidden'); $('p-join').classList.remove('hidden'); document.body.className = '';
}
function playerRefresh() {
  if (!P.name || !P.token || P.sending) return;
  return call('getPlayerState', P.name, P.token).then(function (s) {
    if (!P.name) return;
    syncClock(s.serverNow);
    P.err = '';
    renderPlayer(s);
  }).catch(function (e) {
    if (/join again/i.test(e.message)) { playerLogout(); $('p-joinerr').textContent = 'You’re not in the game any more. Join again to play.'; }
    else P.err = 'Reconnecting…';
  });
}
/** cls colours the whole page: 's-diff' (safe), 's-match' (same as the host) or ''. */
function setPlayer(cls, html) { if (document.body.className !== cls) document.body.className = cls; return setHTML($('p-game'), html); }
function topBar() { return '<div class="top"><span>' + esc(P.name) + '</span><span class="sign">' + (P.pts === null ? '' : P.pts + ' pts') + '</span></div>'; }
function waiting(line, title) {
  return '<div class="pad">' + topBar() + '<div class="bursts">' + fw(210, R, Y) + fw(120, W, R) + '</div><div class="stack" style="gap:20px"><h1 class="title">' + (title || 'You’re in!') + '</h1><p class="lead" style="font-size:30px">' + line + '</p></div></div>';
}
function answerCard(q, L) {
  return '<div class="card">' + (L ? 'Your answer<div class="ans"><span class="sign">' + L + '</span>' + icon(q, LETTERS.indexOf(L)) + '<span>' + text(q, L) + '</span></div>' : '<b>You didn’t answer this one.</b>') + '</div>';
}
function pickedRow(label, q, L) {
  return '<div class="picked-row"><div><small>' + label + '</small>' + text(q, L) + '</div>' + icon(q, LETTERS.indexOf(L)) + '<span class="sign">' + L + '</span></div>';
}
function renderPlayer(s) {
  P.last = s;
  var q = s.question, drum = drumming(q);
  // Points change only once the drumroll is over. No rank on phones: standings are only on the TV.
  if (s.me && !drum) P.pts = s.me.points;
  if (!q || q.status === 'pending') { setPlayer('', waiting('Wait for the first question. ' + s.playerCount + (s.playerCount === 1 ? ' player is' : ' players are') + ' in the game.')); return; }
  var left = secsLeft(q), mine = s.myAnswer;

  if (q.status === 'open' && left !== 0) {
    var h = '<div class="pad answering">' + topBar() + (left !== null ? fuse(92) : '') + '<h1 class="q">' + esc(q.text) + '</h1><div class="opts' + (mine ? ' picked' : '') + '">';
    q.options.forEach(function (o, i) {
      var L = LETTERS[i], on = mine === L;
      h += '<button class="opt t' + L + (on ? ' mine' : '') + '" data-l="' + L + '" aria-pressed="' + on + '"><span class="sign">' + L + '</span>' + icon(q, i) + '<span class="t">' + esc(o) + '</span>' +
        (on ? '<svg aria-hidden="true" width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4"><path d="M4 12.5l5.5 5.5L20 6.5"/></svg>' : '') + '</button>';
    });
    h += '</div><div class="status" role="status">' + (P.err ? esc(P.err) : P.sending ? 'Sending…' : mine ? 'Answer sent. You can change it until ' + (left !== null ? 'time runs out.' : 'the host locks answers.') : 'Tap your answer') + '</div></div>';
    if (setPlayer('', h)) {
      each('#p-game .opt', function (b) { b.onclick = function () { playerAnswer(q.num, b.getAttribute('data-l')); }; });
      fuseTick(q);
    }
    return;
  }
  if (q.status !== 'revealed' || drum) {
    setPlayer('', waiting(drum ? 'The host’s pick is about to show.' : left === 0 ? 'Time’s up! The reveal is coming.' : 'Answers are locked. The reveal is coming.', 'Eyes on the TV').replace(/<\/div>$/, answerCard(q, mine) + '</div>'));
    return;
  }
  var total = '<div class="card total ' + (s.result === 'diff' ? 'y' : '') + '"><span>Your points' + (s.me.matches && s.result !== 'diff' ? '<small>' + s.me.matches + (s.me.matches === 1 ? ' match' : ' matches') + ' with the host</small>' : '') + '</span><span class="sign">' + s.me.points + '</span></div>';
  var name = '<div class="top"><span>' + esc(P.name) + '</span></div>', out;
  if (s.result === 'diff') {
    out = '<div class="pad">' + name + '<div class="bursts" style="margin:-12px 0">' + fw(190, Y, W) + fw(110, W, Y) + '</div><div class="stack" style="gap:18px"><div class="sign" style="font-size:min(106px,27vw);line-height:.8;color:var(--y)">+100</div><h1 style="font-size:44px;font-weight:800;line-height:1">You didn’t think like the host!</h1></div><div>' + pickedRow('Your answer', q, mine) + pickedRow('Host’s pick', q, q.pick) + '</div>' + total + '</div>';
  } else if (s.result === 'match') {
    out = '<div class="pad">' + name + '<div class="stack" style="gap:18px"><h1 class="title" style="color:#fff;font-size:min(60px,15vw)">Same as the host</h1><p class="lead" style="font-size:32px">No points this round. Matches can also cost you a tie.</p></div><div>' + pickedRow('You both picked', q, q.pick) + '</div>' + total + '</div>';
  } else {
    out = '<div class="pad">' + name + '<div class="stack" style="gap:18px"><h1 class="title">No answer</h1><p class="lead" style="font-size:32px">No points this round. Get ready for the next question.</p></div><div>' + pickedRow('Host’s pick', q, q.pick) + '</div>' + total + '</div>';
  }
  if (setPlayer(s.result === 'diff' ? 's-diff' : s.result === 'match' ? 's-match' : '', out) && s.result === 'diff' && P.confettiFor !== q.num) {
    P.confettiFor = q.num; if (freshReveal(q)) confetti(90);
  }
}
/** Shows the tap at once; if a send is in flight, the latest tap is sent right after it. */
function playerAnswer(num, L) {
  var s = P.last;
  if (secsLeft(s.question) === 0) return;
  P.want = { num: num, L: L }; P.err = ''; s.myAnswer = L;
  if (!P.sending) sendAnswer();
  renderPlayer(s);
}
function sendAnswer() {
  var w = P.want; P.want = null; P.sending = true;
  call('submitAnswer', P.name, P.token, w.num, w.L).catch(function (e) {
    // Don't leave an answer on screen that the game never received.
    if (!P.want && P.last) P.last.myAnswer = null;
    P.err = e.message;
  }).then(function () {
    if (P.want) return sendAnswer();
    P.sending = false;
    if (P.last) renderPlayer(P.last);
    if (!P.err) playerRefresh();
  });
}

/* ======================= TV ======================= */
var B = { last: null };
function boardInit() {
  document.documentElement.classList.add('is-tv');
  var st = $('stage'); st.classList.remove('hidden');
  function scale() {
    var k = Math.min(innerWidth / 1920, innerHeight / 1080);
    st.style.transform = 'translate(' + (innerWidth - 1920 * k) / 2 + 'px,' + (innerHeight - 1080 * k) / 2 + 'px) scale(' + k + ')';
  }
  scale(); window.addEventListener('resize', scale);
  // Text is sized to fit, so redraw once the lettering has loaded.
  if (document.fonts) document.fonts.addEventListener('loadingdone', function () { st._html = null; if (B.last) renderBoard(B.last); });
  poll(function () { return call('getBoard').then(function (b) { syncClock(b.serverNow); B.last = b; renderBoard(b); }); }, 1000);
  every(250, function () { if (B.last) { renderBoard(B.last); fuseTick(B.last.question); } });
}
function renderBoard(b) {
  var q = b.question;
  if (b.showLeaderboard) return tvLeaderboard(b);
  if (!q || q.status === 'pending') return tvLobby(b);
  var drum = drumming(q), rev = q.status === 'revealed' && !drum, left = secsLeft(q), st = $('stage');
  var h = '<div class="tv"><div class="tv-head"><div class="plate">Question ' + q.index + ' of ' + q.total + '</div><div class="bursts">' + (rev ? '' : fw(104, R, Y) + fw(80, W, R) + fw(100, Y, W)) + '</div><div class="cnt"></div><div class="mini" title="Join"></div></div>' +
    '<h1 class="tv-q">' + esc(q.text) + '</h1>';
  if (drum) {
    h += '<div class="drum"><p>And the host picked…</p>' + fw(620, R, Y, 'left:80px;top:60px') + fw(520, W, R, 'right:100px;top:130px') + '<div class="sign n">' + drumLeft(q) + '</div></div>';
  } else if (rev) {
    var pi = LETTERS.indexOf(q.pick), n = q.counts[pi];
    h += '<div class="reveal"><div class="pick"><div class="plate">Host’s pick</div>' + fw(320, R, N) + icon(q, pi) + '<div class="main"><span class="sign">' + q.pick + '</span><span class="t">' + text(q, q.pick) + '</span></div><div>' +
      (n ? n + ' thought like the host. No points.' : 'Nobody thought like the host!') + '</div></div><div class="safe">';
    q.options.forEach(function (o, i) {
      if (i === pi) return;
      h += tile(q, i, '<div class="plus"><div class="sign">+100</div>' + q.counts[i] + (q.counts[i] === 1 ? ' player' : ' players') + '</div>', true);
    });
    h += '</div></div>';
  } else {
    h += q.status === 'locked' ? '<div class="tv-note">Answers are locked</div>' : left === 0 ? '<div class="tv-note">Time’s up!</div>' : left === null ? '<div class="tv-note">Answer on your phone</div>' : fuse(250);
    h += '<div class="tiles' + (q.options.length === 3 ? ' three' : '') + '">' + q.options.map(function (o, i) { return tile(q, i, ''); }).join('') + '</div>';
  }
  if (setHTML(st, h + '</div>')) {
    qr(st.querySelector('.mini'), APP_URL, 4);
    fit(st.querySelector('.tv-q'), rev || drum ? 76 : 108, 48, rev || drum ? 152 : 214);
    each('.tiles .t', function (t) { fit(t, 64, 34); });
    each('.safe .t', function (t) { fit(t, 60, 30); });
    fit(st.querySelector('.pick .t'), 108, 48, 300);
    fuseTick(q);
    if (rev && B.confettiFor !== q.num) { B.confettiFor = q.num; if (freshReveal(q)) confetti(160); }
  }
  // Updated on its own, so a new answer doesn't redraw the screen.
  var c = q.answeredCount + ' of ' + b.playerCount + ' answered', el = st.querySelector('.cnt');
  if (el.textContent !== c) el.textContent = c;
}
function tile(q, i, end, noIcon) {
  return '<div class="tile t' + LETTERS[i] + '"><span class="sign">' + LETTERS[i] + '</span>' + (noIcon ? '' : icon(q, i)) + '<span class="t">' + esc(q.options[i]) + '</span>' + end + '</div>';
}
function tvLobby(b) {
  var st = $('stage'), names = b.players || [];
  if (setHTML(st, '<div class="lobby">' + fw(620, R, Y, 'right:-150px;top:-170px') + fw(400, Y, W, 'right:520px;bottom:200px') + fw(300, W, R, 'right:610px;top:-40px') +
    '<div class="main"><div class="l"><div class="tag">Happy New Year 2027!</div><h1 class="title">Don’t think like the host</h1><p class="lead">Pick any answer except the host’s secret pick. Every safe answer is worth 100 points.</p></div>' +
    '<div class="qrcard"><div class="qr"></div><div class="sign">Scan to join</div><div class="url">' + esc(APP_URL.replace(/^https?:\/\/|\/$/g, '')) + '</div></div></div>' +
    '<div class="in"></div><div class="polka" style="height:40px;background-size:40px 40px"></div><div class="names"><div></div></div></div>')) qr(st.querySelector('.qr'), APP_URL, 8);
  st.querySelector('.in').textContent = b.playerCount + ' of 20 players are in';
  var box = st.querySelector('.names div');
  if (setHTML(box, names.length ? names.map(function (n) { return '<span>' + esc(n) + '</span>'; }).join('') : '<span>Be the first to join</span>')) fit(box, 48, 24, 112);
}
function tvLeaderboard(b) {
  var all = b.leaderboard, prizes = all.filter(function (r) { return r.prize; }).length, cut = Math.min(prizes, 10);
  var a = all.slice(0, cut), z = all.slice(cut), done = b.revealed === b.totalQuestions && b.revealed > 0;
  function table(rows, big) {
    if (!rows.length) return '';
    var h = Math.min(113, Math.floor(765 / rows.length)), f = Math.min(big ? 72 : 54, Math.floor(h * .68));
    return '<table style="font-size:' + f + 'px"><thead><tr><th scope="col" style="width:13%">Rank</th><th scope="col">Player</th><th scope="col" class="num" style="width:17%">Points</th><th scope="col" class="num" style="width:18%">Matches</th></tr></thead><tbody>' + rows.map(function (r) {
      return '<tr class="' + (r.prize ? 'prize' : '') + '" style="height:' + h + 'px"><td class="rk">' + r.rank + '</td><th scope="row">' + esc(r.name) + '</th><td class="num">' + r.points + '</td><td class="num mt">' + r.matches + '</td></tr>';
    }).join('') + '</tbody></table>';
  }
  if (setHTML($('stage'), '<div class="lb"><section class="red"><div class="hd"><h1 class="sign">' + (prizes > 6 ? 'In the prizes' : 'Lucky six') + '</h1><div style="display:flex">' + fw(150, Y, W) + fw(120, W, Y, 'align-self:flex-end') + '</div></div>' + table(a, true) + '</section>' +
    '<section><div class="hd"><div><h2>' + (prizes > cut ? 'Everyone else' : z.length ? 'Still chasing' : all.length ? 'Everyone’s in!' : 'No players yet') + '</h2><p>' + (done ? 'Final results.' : 'After ' + b.revealed + ' of ' + b.totalQuestions + ' questions.') + ' Ties go to fewer matches with the host.' + (prizes > cut ? ' Yellow ranks win a prize.' : '') + '</p></div></div>' + table(z) + '</section></div>')) {
    each('.lb tbody th', function (t) { fit(t, parseFloat(getComputedStyle(t).fontSize), 18, 999); });
    if (done) confetti(200);
  }
}

/* ======================= HOST ======================= */
var H = { pin: localStorage.getItem('nyg_host') || '', // login token, not the PIN
  data: null, editing: null, tab: 'play', want: null, picking: false, allPlayers: false };

function hostInit() {
  $('host').classList.remove('hidden');
  $('h-fw').innerHTML = fw(210, R, Y) + fw(130, W, R);
  $('h-login').onsubmit = function (e) { e.preventDefault(); hostLogin($('h-pin').value.trim()); };
  $('h-boardlink').href = APP_URL + '?view=board';
  $('h-playerlink').href = APP_URL;
  each('[data-tab]', function (b) { b.onclick = function () { showTab(b.getAttribute('data-tab')); }; });
  $('h-addbtn').onclick = function () { openForm(null); };
  $('f-cancel').onclick = function () { showTab('questions'); };
  $('f-save').onclick = saveForm;
  $('h-test').onclick = function () {
    if (confirm('Load the 3-question test? This RESETS the game first: players and answers are deleted.')) hostAct(call('hostLoadTest', H.pin), 'Test loaded: 3 questions and 9 test players.');
  };
  $('h-reset').onclick = function () {
    if (confirm('Reset the game? All players and answers are deleted, and every question can be played again.')) hostAct(call('hostReset', H.pin), 'Game reset.');
  };
  $('h-timer').onchange = function () { hostAct(call('hostSetTimer', H.pin, Number($('h-timer').value)), 'Timer saved.'); };
  $('h-pintoggle').onclick = function () { $('h-pinform').classList.toggle('hidden'); };
  $('h-pinform').onsubmit = function (e) {
    e.preventDefault();
    call('hostChangePin', H.pin, $('h-newpin').value.trim()).then(function () { $('h-newpin').value = ''; $('h-pinform').classList.add('hidden'); toast('PIN changed.'); })
      .catch(function (err) { toast(err.message); });
  };
  // One handler for every button that is redrawn while the host plays.
  $('h-main').addEventListener('click', function (e) {
    var b = e.target.closest('[data-do]'); if (!b) return;
    var v = b.getAttribute('data-v'), n = Number(v);
    ({
      open: function () { setStatus(n, 'open'); showTab('play'); },
      locked: function () { setStatus(n, 'locked'); },
      revealed: function () { setStatus(n, 'revealed'); },
      pending: function () { if (confirm('Mark this question as not played? If it was revealed, its points are taken back.')) { setStatus(n, 'pending'); showTab('questions'); } },
      board: function () { var on = !H.data.showLeaderboard; hostAct(call('hostSetLeaderboard', H.pin, on), on ? 'Leaderboard is on the TV.' : 'Leaderboard hidden.'); },
      pick: function () { hostPick(H.data.current, v); },
      edit: function () { openForm(H.data.questions.filter(function (q) { return q.num === n; })[0]); },
      del: function () { if (confirm('Delete this question?')) { hostAct(call('hostDeleteQuestion', H.pin, n), 'Deleted.'); showTab('questions'); } },
      all: function () { H.allPlayers = !H.allPlayers; renderHost(H.data); },
      rm: function () { if (confirm('Remove ' + v + ' from the game? Their answers and points are deleted. They can join again.')) hostAct(call('hostRemovePlayer', H.pin, v), v + ' removed.'); }
    })[b.getAttribute('data-do')]();
  });
  every(500, function () { if (H.data && H.tab === 'play') renderHost(H.data); });
  if (H.pin) hostEnter(H.pin);
}
function showTab(t) {
  H.tab = t;
  ['play', 'questions', 'edit', 'players'].forEach(function (x) { $('t-' + x).classList.toggle('hidden', x !== t); });
  each('[data-tab]', function (b) {
    if (b.getAttribute('data-tab') === (t === 'edit' ? 'questions' : t)) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
}
function hostLogin(pin) {
  $('h-loginerr').textContent = '';
  call('hostLogin', pin).then(function (token) { $('h-pin').value = ''; return hostEnter(token); })
    .catch(function (e) { $('h-loginerr').textContent = e.message; });
}
function hostLogout() {
  H.pin = ''; localStorage.removeItem('nyg_host');
  $('h-main').classList.add('hidden'); $('h-login').classList.remove('hidden');
}
function hostEnter(token) {
  return call('hostGetAll', token).then(function (d) {
    H.pin = token; localStorage.setItem('nyg_host', token);
    $('h-login').classList.add('hidden'); $('h-main').classList.remove('hidden');
    showTab('play'); renderHost(d);
    if (!H.polling) { H.polling = true; poll(hostRefresh, 1500); }
  }).catch(function (e) { if (/log in again/.test(e.message)) hostLogout(); $('h-loginerr').textContent = e.message; });
}
function hostRefresh() {
  if (!H.pin) return;
  return call('hostGetAll', H.pin).then(renderHost).catch(function (e) {
    if (/log in again/.test(e.message)) { hostLogout(); $('h-loginerr').textContent = e.message; } else throw e;
  });
}
/** Runs one host action at a time, so a double tap can't skip a step. */
function hostAct(p, msg) {
  H.busy = true;
  return p.then(function () { if (msg) toast(msg); return hostRefresh(); }).catch(function (e) { toast(e.message); }).then(function () { H.busy = false; });
}
function setStatus(num, st) { if (!H.busy) hostAct(call('hostSetStatus', H.pin, num, st)); }
/** Shows the host's pick at once; if a send is in flight, the latest tap is sent right after it. */
function hostPick(num, L) {
  H.want = { num: num, L: L };
  if (!H.picking) sendPick();
  renderHost(H.data);
}
function sendPick() {
  var w = H.want; H.picking = true;
  call('hostPick', H.pin, w.num, w.L).catch(function (e) { if (H.want === w) H.want = null; toast(e.message); })
    .then(function () { if (!H.want || H.want === w) return hostRefresh().catch(function () {}); })
    .then(function () {
      if (H.want && H.want !== w) return sendPick();
      H.want = null; H.picking = false; renderHost(H.data);
    });
}
function act(cls, what, v, label) { return '<button class="btn ' + cls + '" data-do="' + what + '" data-v="' + esc(v) + '">' + label + '</button>'; }

function renderHost(d) {
  H.data = d;
  syncClock(d.serverNow && d !== H.synced ? d.serverNow : 0); H.synced = d;
  if (document.activeElement !== $('h-timer')) $('h-timer').value = d.timerSec;
  var qs = d.questions, idx = -1, players = d.leaderboard;
  qs.forEach(function (q, i) { if (q.num === d.current) idx = i; });
  var cur = qs[idx] || null, next = null;
  qs.slice(idx + 1).concat(qs.slice(0, idx + 1)).forEach(function (q) { if (!next && q.status === 'pending') next = q; });
  if (cur && d.currentDetail) { cur.openedAt = d.currentDetail.openedAt; cur.timerSec = d.currentDetail.timerSec; }

  // Play
  var h, live, board = act(d.showLeaderboard ? 'red' : 'white', 'board', '', d.showLeaderboard ? 'Hide leaderboard on TV' : 'Show leaderboard on TV');
  var openNext = next ? act('go', 'open', next.num, 'Open question ' + (qs.indexOf(next) + 1)) : '';
  if (cur && cur.status !== 'pending') {
    var left = secsLeft(cur), up = left === 0, pick = H.want && H.want.num === cur.num ? H.want.L : cur.pick;
    live = cur.status !== 'revealed';
    h = '<div class="top"><span>Question ' + (idx + 1) + ' of ' + qs.length + '</span><span class="state ' + cur.status + '">' + (up ? 'Time’s up' : cur.status.charAt(0).toUpperCase() + cur.status.slice(1)) + '</span></div>' +
      '<h1 class="q" style="font-size:29px">' + esc(cur.text) + '</h1>' +
      '<div class="stats' + (live ? ' slim' : '') + '"><div><div class="sign">' + cur.answeredCount + '</div>of ' + players.length + ' answered</div>' + (left !== null ? '<div><div class="sign">' + Math.ceil(left) + '</div>sec left</div>' : '') + '</div>' +
      (!live ? '<div class="btn line peek">Your pick was ' + pick + '. ' + text(cur, pick) + '</div>' :
        '<div><div class="lead" style="font-size:24px;margin-bottom:10px">' + (pick ? 'Your pick is ' + pick + '. Tap another to change it.' : 'Your turn! Tap your answer.') + '</div><div class="hpick opts' + (pick ? ' picked' : '') + '">' + cur.options.map(function (o, i) {
          var L = LETTERS[i];
          return '<button class="opt t' + L + (pick === L ? ' mine' : '') + '" data-do="pick" data-v="' + L + '" aria-pressed="' + (pick === L) + '"><span class="sign">' + L + '</span>' + icon(cur, i) + '<span class="t">' + esc(o) + '</span></button>';
        }).join('') + '</div></div>') +
      '<div class="stack">' + (cur.status === 'open' && !up ? act('go', 'locked', cur.num, 'Lock answers') : live ? (pick && !H.picking ? act('go', 'revealed', cur.num, 'Reveal my pick') : '<button class="btn go" disabled>' + (pick ? 'Saving…' : 'Pick your answer') + '</button>') : openNext || '<div class="sign" style="font-size:34px;color:var(--y);text-align:center;padding:20px 0">All questions done!</div>') +
      (cur.status === 'locked' || up ? '<div class="pair">' + act('small line', 'open', cur.num, 'Reopen') + board.replace('class="btn ', 'class="btn small ').replace(' on TV<', '<') + '</div>' : board) + '</div>';
  } else {
    h = '<div class="bursts">' + fw(200, R, Y) + fw(120, W, R) + '</div><div class="stack" style="gap:16px"><h1 class="title">Ready when you are</h1><p class="lead">' + (qs.length ? players.length + ' of 20 players are in. Open a question when everyone has joined.' : 'Add your questions first.') + '</p></div><div class="stack">' + openNext + board + '</div>';
  }
  setHTML($('h-play'), h);

  // Questions
  $('h-qcount').textContent = qs.length + (qs.length === 1 ? ' question' : ' questions');
  setHTML($('h-qlist'), qs.map(function (q, i) {
    var on = q.num === d.current && q.status !== 'pending';
    return '<button class="qrow' + (on ? ' current' : '') + '" data-do="edit" data-v="' + q.num + '"><span class="sign">' + (i + 1) + '</span><span>' + esc(q.text) + '<small>' + (on ? 'On TV: ' + q.status : q.status === 'revealed' ? 'Played' : q === next ? 'Up next' : q.status === 'locked' ? 'Locked, not revealed' : 'Not played') + '</small></span></button>';
  }).join(''));

  // Players
  $('h-pcount').textContent = players.length + ' of 20 players';
  setHTML($('h-lb'), players.slice(0, H.allPlayers ? 20 : 6).map(function (r) {
    return '<div class="prow"><span class="sign">' + r.rank + '</span><span class="nm">' + esc(r.name) + '</span><span>' + r.points + ' <small>' + r.matches + (r.matches === 1 ? ' match' : ' matches') + '</small></span><button data-do="rm" data-v="' + esc(r.name) + '" aria-label="Remove ' + esc(r.name) + '"><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4"><path d="M5 5l14 14M19 5L5 19"/></svg></button></div>';
  }).join('') + (players.length > 6 ? '<button class="link" data-do="all">' + (H.allPlayers ? 'Show the top 6' : 'Show all ' + players.length) + '</button>' : players.length ? '' : '<p>Nobody has joined yet.</p>'));
}

function openForm(q) {
  H.editing = q ? q.num : null;
  $('f-title').textContent = q ? 'Question ' + (H.data.questions.indexOf(q) + 1) : 'New question';
  $('f-text').value = q ? q.text : '';
  $('f-opts').innerHTML = LETTERS.map(function (L, i) {
    var v = q && q.options[i] || '', ic = q && q.icons && q.icons[i] || '';
    return '<div class="optrow"><b>' + L + '</b><input data-ic aria-label="Emoji for ' + L + '" value="' + esc(ic) + '"><textarea data-o rows="2" aria-label="Answer ' + L + '" placeholder="' + (i === 3 ? 'Optional' : 'Answer ' + L) + '">' + esc(v) + '</textarea></div>';
  }).join('');
  $('f-err').textContent = '';
  $('f-more').innerHTML = q ? (q.status !== 'open' ? act('small line', 'open', q.num, q.status === 'pending' ? 'Put on TV now' : 'Play again') : '') + (q.status !== 'pending' ? act('small line', 'pending', q.num, 'Mark as not played') : '') + (q.answeredCount ? '' : act('small line', 'del', q.num, 'Delete')) : '';
  showTab('edit');
}
function saveForm() {
  var val = function (sel) { return Array.prototype.map.call(document.querySelectorAll(sel), function (i) { return i.value.trim().replace(/\s+/g, ' '); }); };
  $('f-save').disabled = true; $('f-err').textContent = '';
  call('hostSaveQuestion', H.pin, { num: H.editing, text: $('f-text').value.trim(), options: val('[data-o]'), icons: val('[data-ic]') })
    .then(function () { toast('Saved.'); showTab('questions'); return hostRefresh(); })
    .catch(function (e) { $('f-err').textContent = e.message; })
    .then(function () { $('f-save').disabled = false; });
}

/* ======================= ROUTER ======================= */
if (VIEW === 'host') hostInit(); else if (VIEW === 'board') boardInit(); else playerInit();
