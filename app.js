/* Mot à mot — French videos with synced, explained transcripts.
   No build step, no server: plain JS on GitHub Pages. Data lives in localStorage. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const DAY = 864e5;
const norm = s => String(s || '').toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ').trim();
const fmt = s => s == null ? '' : (s >= 3600 ? Math.floor(s / 3600) + ':' + String(Math.floor(s % 3600 / 60)).padStart(2, '0') : Math.floor(s / 60)) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
let toastT = 0;
function toast(m) { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2600); }

/* ---------- storage ---------- */
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { toast('Stockage plein ou indisponible.'); return false; } }
};
let VOCAB = LS.get('mam.vocab', []);
let LOCAL = LS.get('mam.local', []);
let POS = LS.get('mam.pos', {});
let INDEX = [];
const saveVocab = () => { LS.set('mam.vocab', VOCAB); counts(); };

/* ---------- subtitles parsing ---------- */
function toSec(s) { const m = s.trim().replace(',', '.').split(':').map(Number); return m.length === 3 ? m[0] * 3600 + m[1] * 60 + m[2] : m[0] * 60 + m[1]; }
function cleanTxt(s) { return s.replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '').replace(/\[[^\]]{1,40}\]/g, '').replace(/\s+/g, ' ').trim(); }
const UNIT = '(?:hours?|heures?|minutes?|seconds?|secondes?)';
// YouTube's newer copy format glues time + spoken time + text: "1:041 minute, 4 secondsje m'appelle"
const TS_GLUE = new RegExp('^((?:\\d{1,2}:)?\\d{1,2}:\\d{2})(\\d+\\s*' + UNIT + '(?:,?\\s*(?:and|et)?\\s*\\d+\\s*' + UNIT + ')*)\\s*(.*)$', 'i');
const JUNK = /^(sync to video time|synchroniser avec la vidéo.*|show transcript|afficher la transcription)$/i;
const TS_ONLY = /^(?:\d{1,2}:)?\d{1,2}:\d{2}$/, TS_PRE = /^((?:\d{1,2}:)?\d{1,2}:\d{2})\s+(.+)$/, TS_SPOKEN = /^\d+\s*(secondes?|seconds?|minutes?|heures?|hours?)(\s*(,|et|and)\s*\d+\s*\p{L}+)*$/iu;
function parseYT(raw) {
  const out = []; let pend = null;
  for (let l of raw.split('\n')) {
    l = l.trim(); if (!l || TS_SPOKEN.test(l) || JUNK.test(l)) continue;
    if (TS_ONLY.test(l)) { pend = toSec(l); continue; }
    const gl = l.match(TS_GLUE), m = gl ? null : l.match(TS_PRE); let s = null, t = l;
    if (gl) { s = toSec(gl[1]); t = gl[3]; } else if (m) { s = toSec(m[1]); t = m[2]; } else if (pend != null) s = pend;
    pend = null; t = cleanTxt(t); if (!t) continue;
    if (s == null && out.length) { out[out.length - 1].t += ' ' + t; continue; }
    out.push({ s, e: null, t });
  }
  out.forEach((c, i) => { if (c.s != null) c.e = out[i + 1]?.s != null ? out[i + 1].s : c.s + 5; });
  return out;
}
function parseSubs(raw) {
  raw = raw.replace(/\r/g, '').replace(/^\uFEFF/, '');
  if (!/-->/.test(raw)) {
    const ls = raw.split('\n').map(s => s.trim()).filter(Boolean);
    const n = ls.filter(l => TS_ONLY.test(l) || TS_PRE.test(l) || TS_GLUE.test(l)).length;
    if (n >= 2 && n >= ls.length * .25) return parseYT(raw);
    return ls.map(cleanTxt).filter(Boolean).map(t => ({ s: null, e: null, t }));
  }
  const out = [];
  for (const block of raw.split(/\n\s*\n/)) {
    const ls = block.split('\n'); const k = ls.findIndex(l => l.includes('-->')); if (k < 0) continue;
    const [a, b] = ls[k].split('-->'); const tx = cleanTxt(ls.slice(k + 1).join(' ')); if (!tx) continue;
    const s = toSec(a), e = toSec(b.trim().split(/\s+/)[0]); if (isNaN(s) || isNaN(e)) continue;
    if (out.length && out[out.length - 1].t === tx) { out[out.length - 1].e = e; continue; }
    out.push({ s, e, t: tx });
  }
  return out;
}
function ytId(u) {
  try {
    const x = new URL(u.trim()); const h = x.hostname.replace(/^(www|m|music)\./, ''); let id = null;
    if (h === 'youtu.be') id = x.pathname.slice(1).split('/')[0];
    else if (h === 'youtube.com' || h === 'youtube-nocookie.com') { id = x.searchParams.get('v'); if (!id) { const m = x.pathname.match(/^\/(shorts|live|embed)\/([\w-]+)/); if (m) id = m[2]; } }
    return id && /^[\w-]{6,20}$/.test(id) ? id : null;
  } catch { return null; }
}

/* ---------- tokenizer & glossed spans ---------- */
const TOK = /(aujourd['’]hui|quelqu['’]une?|presqu['’]île|\p{L}+['’](?=\p{L})|\p{L}+(?:-\p{L}+)*)/gu;
function tokenize(line) {
  const parts = []; let last = 0, wi = 0;
  for (const m of line.matchAll(TOK)) {
    if (m.index > last) parts.push({ t: line.slice(last, m.index), a: last });
    parts.push({ t: m[0], w: wi++, a: m.index, b: m.index + m[0].length }); last = m.index + m[0].length;
  }
  if (last < line.length) parts.push({ t: line.slice(last), a: last });
  return parts;
}
const isL = c => !!c && /\p{L}/u.test(c);
function findAll(hay, needle) { // case-insensitive, whole-word, apostrophe-normalised
  const H = norm(hay), N = norm(needle), out = []; if (!N) return out;
  let i = H.indexOf(N);
  while (i >= 0) { if (!isL(H[i - 1]) && !isL(H[i + N.length]) || /'$/.test(N) && !isL(H[i - 1])) out.push([i, i + N.length]); i = H.indexOf(N, i + 1); }
  return out;
}
/* For each line: spans [{a,b,k}] from lesson items (longest first, no overlap). Uses explicit
   item.at = [[line, "exact text"], ...] if given, else searches term + forms everywhere. */
function computeSpans(lesson) {
  const spans = lesson.lines.map(() => []);
  const cand = [];
  (lesson.items || []).forEach((it, k) => {
    const forms = [it.term, ...(it.forms || [])].filter(Boolean);
    lesson.lines.forEach((ln, li) => {
      if (it.lines && !it.lines.includes(li)) return;
      for (const f of forms) for (const [a, b] of findAll(ln.t, f)) cand.push({ li, a, b, k });
    });
  });
  cand.sort((x, y) => (y.b - y.a) - (x.b - x.a));
  for (const c of cand) { const L = spans[c.li]; if (!L.some(s => c.a < s.b && s.a < c.b)) L.push(c); }
  spans.forEach(L => L.sort((x, y) => x.a - y.a));
  return spans;
}
function savedSet() { const s = []; for (const v of VOCAB) for (const t of [v.term, v.lemma]) if (t && norm(t).length > 1) s.push(norm(t).replace(/^(le |la |les |l'|un |une |se |s')/, '')); return s; }
let SAVED = [];
function lineHTML(li) {
  const ln = L.lines[li], parts = tokenize(ln.t), spans = L.spans[li];
  const savedRanges = []; for (const t of SAVED) for (const r of findAll(ln.t, t)) savedRanges.push(r);
  let html = '', open = null;
  for (const p of parts) {
    if (p.w == null) { html += esc(p.t); continue; }
    const sp = spans.find(s => p.a >= s.a && p.a < s.b);
    if (open && open !== sp) { html += '</span>'; open = null; }
    // close happens before a space too: handled by putting spaces inside the span only between its words
    if (sp && open !== sp) { const it = L.items[sp.k]; html += `<span class="g${it.reg && it.reg !== 'courant' ? ' gr' : ''}" data-k="${sp.k}">`; open = sp; }
    const saved = savedRanges.some(([a, b]) => p.a < b && a < p.b);
    const sel = SEL && SEL.li === li && p.w >= SEL.a && p.w <= SEL.b;
    html += `<span class="w${saved ? ' saved' : ''}${sel ? ' sel' : ''}" data-l="${li}" data-w="${p.w}">${esc(p.t)}</span>`;
    if (open && p.b >= open.b) { html += '</span>'; open = null; }
  }
  if (open) html += '</span>';
  return html;
}

/* ---------- routing ---------- */
const VIEWS = { lib: 'vLib', lesson: 'vLesson', mots: 'vMots', rev: 'vRev' };
function show(v) { for (const [k, id] of Object.entries(VIEWS)) $(id).hidden = k !== v; document.querySelectorAll('[data-nav]').forEach(a => a.dataset.nav === (v === 'lesson' ? 'lib' : v) ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')); }
async function route() {
  const h = location.hash.replace(/^#\/?/, '');
  closeSheet();
  if (!h.startsWith('l/')) leaveLesson();
  if (h.startsWith('l/')) { show('lesson'); await openLesson(decodeURIComponent(h.slice(2))); }
  else if (h === 'mots') { show('mots'); renderWords(); scrollTo(0, 0); }
  else if (h === 'reviser') { show('rev'); startReview(); scrollTo(0, 0); }
  else { show('lib'); renderLib(); }
}
addEventListener('hashchange', route);

/* ---------- library ---------- */
const thumb = id => `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`;
function cardHTML(m, local) {
  return `<a class="card" href="#/l/${encodeURIComponent(m.id)}"><img loading="lazy" alt="" src="${esc(thumb(m.youtube))}"><h3>${esc(m.title)}</h3><span class="note">${[m.level, m.lines ? m.lines + ' lignes' : '', m.items ? m.items + ' expressions expliquées' : (local ? 'définitions du dictionnaire' : '')].filter(Boolean).map(esc).join(' · ')}</span>${local ? `<button class="del" data-del="${esc(m.id)}">Supprimer</button>` : ''}</a>`;
}
function renderLib() {
  $('libGrid').innerHTML = INDEX.length ? INDEX.slice().sort((a, b) => String(b.added).localeCompare(String(a.added))).map(m => cardHTML(m)).join('')
    : '<div class="empty">No lessons yet. Send Claude a YouTube link and its French transcript, and it will appear here with every important word and expression already explained.</div>';
  $('localGrid').innerHTML = LOCAL.map(m => cardHTML({ ...m, lines: m.lines.length, items: 0 }, true)).join('');
}
$('localGrid').addEventListener('click', e => {
  const b = e.target.closest('[data-del]'); if (!b) return; e.preventDefault();
  if (b.dataset.arm !== '1') { b.dataset.arm = '1'; b.textContent = 'Confirmer ?'; setTimeout(() => { b.dataset.arm = ''; b.textContent = 'Supprimer'; }, 4000); return; }
  LOCAL = LOCAL.filter(m => m.id !== b.dataset.del); LS.set('mam.local', LOCAL); renderLib();
});
$('qaBtn').onclick = () => { $('qa').hidden = false; $('qaErr').textContent = ''; $('qaLink').focus(); };
$('qaCancel').onclick = () => { $('qa').hidden = true; };
$('qa').addEventListener('submit', async e => {
  e.preventDefault(); const err = $('qaErr'); err.textContent = '';
  const id = ytId($('qaLink').value); if (!id) { err.textContent = 'Ce lien YouTube n’est pas reconnu.'; return; }
  let raw = $('qaText').value.trim(); const f = $('qaFile').files[0]; if (f) raw = await f.text();
  if (!raw) { err.textContent = 'Colle la transcription ou choisis un fichier.'; return; }
  const lines = parseSubs(raw); if (!lines.length) { err.textContent = 'Aucune ligne trouvée.'; return; }
  const m = { id: 'local-' + Date.now(), title: $('qaTitle').value.trim() || 'Vidéo YouTube', youtube: id, added: new Date().toLocaleDateString('sv'), lines, items: [] };
  LOCAL.unshift(m); if (!LS.set('mam.local', LOCAL)) { LOCAL.shift(); return; }
  $('qa').reset(); $('qa').hidden = true; location.hash = '#/l/' + m.id;
});

/* ---------- YouTube player ---------- */
let ytReady = null, player = null, poll = 0;
function loadYT() {
  if (ytReady) return ytReady;
  ytReady = new Promise(res => { window.onYouTubeIframeAPIReady = res; const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s); });
  return ytReady;
}
let L = null; // current lesson {..., spans}
let CUR = -1, AUTO = false, STOPAT = null, RATE = 1, FOLLOW = true, lastScrollByUser = 0;
async function openLesson(id) {
  let lesson = LOCAL.find(m => m.id === id);
  if (!lesson) {
    try { const r = await fetch('lessons/' + encodeURIComponent(id) + '.json', { cache: 'no-cache' }); if (!r.ok) throw 0; lesson = await r.json(); }
    catch { toast('Leçon introuvable.'); location.hash = '#/'; return; }
  }
  L = { ...lesson, items: lesson.items || [] }; L.spans = computeSpans(L);
  SAVED = savedSet(); CUR = -1; SEL = null; STOPAT = null;
  $('lTitle').textContent = L.title; $('lTitleM').textContent = L.title;
  $('lMeta').textContent = L.lines.length + ' lignes' + (L.items.length ? ' · ' + L.items.length + ' expliqués' : '');
  renderTr(); setCur(0);
  scrollTo(0, 0);
  await loadYT();
  if (!L || L.id !== id) return;
  const box = $('yt').parentElement; box.innerHTML = '<div id="yt"></div>';
  player = new YT.Player('yt', {
    videoId: L.youtube,
    playerVars: { playsinline: 1, rel: 0, modestbranding: 1, cc_load_policy: 0, start: Math.floor(POS[id] || 0) },
    events: {
      onReady: () => { try { player.setPlaybackRate(RATE); } catch {} },
      onStateChange: ev => {
        const playing = ev.data === YT.PlayerState.PLAYING;
        $('cPlay').textContent = playing ? '❚❚' : '▶';
        clearInterval(poll); if (playing) poll = setInterval(tick, 100);
        if (ev.data === YT.PlayerState.PAUSED || ev.data === YT.PlayerState.ENDED) savePos();
      }
    }
  });
}
function leaveLesson() { clearInterval(poll); if (player) { savePos(); try { player.destroy(); } catch {} player = null; } L = null; }
function savePos() { if (!player || !L || !player.getCurrentTime) return; POS[L.id] = Math.floor(player.getCurrentTime() || 0); LS.set('mam.pos', POS); }
function cueAt(t) { const ls = L.lines; let best = 0; for (let i = 0; i < ls.length; i++) { if (ls[i].s == null) continue; if (ls[i].s <= t + .05) best = i; else break; } return best; }
function tick() {
  if (!player || !L || !player.getCurrentTime) return;
  const t = player.getCurrentTime();
  if (L.lines[0]?.s != null) { const i = cueAt(t); if (i !== CUR) setCur(i); }
  if (STOPAT != null && t >= STOPAT - .08) { player.pauseVideo(); STOPAT = null; }
}
function setCur(i) {
  i = Math.max(0, Math.min(L.lines.length - 1, i));
  const prev = CUR; CUR = i;
  if (AUTO && player && player.getPlayerState?.() === 1 && L.lines[i].e != null && prev !== i) STOPAT = L.lines[i].e;
  $('now').innerHTML = lineHTML(i);
  const tr = $('tr');
  tr.querySelector('.ln.cur')?.classList.remove('cur');
  const row = tr.children[i]; if (!row) return; row.classList.add('cur');
  if (FOLLOW && Date.now() - lastScrollByUser > 4000) {
    if (matchMedia('(min-width:960px)').matches) tr.scrollTo({ top: row.offsetTop - tr.offsetTop - tr.clientHeight / 3, behavior: 'smooth' });
    else { const top = row.getBoundingClientRect().top, ph = document.querySelector('#vLesson .left').getBoundingClientRect().bottom; if (top < ph + 10 || top > innerHeight - 120) scrollBy({ top: top - ph - 80, behavior: 'smooth' }); }
  }
}
for (const ev of ['wheel', 'touchmove']) addEventListener(ev, () => { lastScrollByUser = Date.now(); }, { passive: true });
function renderTr() {
  $('tr').innerHTML = L.lines.map((l, i) => `<div class="ln" data-i="${i}"><button class="ts" data-seek="${i}" aria-label="Lire depuis ${fmt(l.s)}">${l.s != null ? fmt(l.s) : '·'}</button><span>${lineHTML(i)}</span></div>`).join('');
}
function refreshLine(li) { const row = $('tr').children[li]; if (row) row.lastElementChild.innerHTML = lineHTML(li); if (li === CUR) $('now').innerHTML = lineHTML(li); if (!$('sheet').hidden && SHOWN?.li === li) $('sLine').innerHTML = lineHTML(li); }
function seekLine(i, play = true) {
  if (!L) return; i = Math.max(0, Math.min(L.lines.length - 1, i)); setCur(i);
  const ln = L.lines[i]; if (!player || ln.s == null) return;
  player.seekTo(ln.s, true); STOPAT = AUTO ? ln.e : null; if (play) player.playVideo();
}
$('cPlay').onclick = () => {
  if (!player?.getPlayerState) return;
  if (player.getPlayerState() === 1) { player.pauseVideo(); return; }
  const ln = L.lines[CUR], t = player.getCurrentTime();
  if (AUTO && ln?.e != null && t >= ln.e - .15 && CUR < L.lines.length - 1) { seekLine(CUR + 1); return; }
  STOPAT = AUTO && ln ? ln.e : null; player.playVideo();
};
$('cPrev').onclick = () => seekLine(CUR - 1);
$('cNext').onclick = () => seekLine(CUR + 1);
$('cRep').onclick = () => seekLine(CUR);
$('cAuto').onclick = e => { AUTO = !AUTO; e.currentTarget.classList.toggle('on', AUTO); e.currentTarget.setAttribute('aria-pressed', AUTO); STOPAT = AUTO && L ? L.lines[CUR]?.e : null; };
$('cFollow').onclick = e => { FOLLOW = !FOLLOW; e.currentTarget.classList.toggle('on', FOLLOW); e.currentTarget.setAttribute('aria-pressed', FOLLOW); if (FOLLOW) { lastScrollByUser = 0; setCur(CUR); } };
$('cRate').onclick = e => { RATE = RATE === 1 ? .75 : RATE === .75 ? .5 : 1; e.currentTarget.textContent = String(RATE).replace('.', ',') + '×'; try { player?.setPlaybackRate(RATE); } catch {} };
document.addEventListener('keydown', e => {
  if ($('vLesson').hidden || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  if (e.key === ' ') { e.preventDefault(); $('cPlay').click(); } else if (e.key === 'ArrowLeft') $('cPrev').click(); else if (e.key === 'ArrowRight') $('cNext').click(); else if (e.key === 'r') $('cRep').click(); else if (e.key === 'Escape') closeSheet();
});

/* ---------- selection & explanation ---------- */
let SEL = null, SHOWN = null; // SEL={li,a,b}; SHOWN = {term,line,li,gloss|null}
function onWordClick(e) {
  const seek = e.target.closest('[data-seek]'); if (seek) { seekLine(+seek.dataset.seek); return; }
  const w = e.target.closest('.w'); if (!w) return;
  const li = +w.dataset.l, wi = +w.dataset.w;
  if (player?.getPlayerState?.() === 1) player.pauseVideo();
  const g = w.closest('.g');
  const sheetOpen = !$('sheet').hidden;
  const prevLi = SEL?.li;
  if (SEL && SEL.li === li && sheetOpen && (wi < SEL.a || wi > SEL.b)) { SEL.a = Math.min(SEL.a, wi); SEL.b = Math.max(SEL.b, wi); }
  else if (g && !(SEL && SEL.li === li && sheetOpen && SEL.k === +g.dataset.k)) { const ws = [...g.querySelectorAll('.w')].map(x => +x.dataset.w); SEL = { li, a: Math.min(...ws), b: Math.max(...ws), k: +g.dataset.k }; }
  else SEL = { li, a: wi, b: wi };
  if (prevLi != null && prevLi !== li) refreshLine(prevLi);
  refreshLine(li); explain();
}
$('tr').addEventListener('click', onWordClick);
$('now').addEventListener('click', onWordClick);
$('sLine').addEventListener('click', onWordClick);
function selText() { const parts = tokenize(L.lines[SEL.li].t); let s = '', on = false; for (const p of parts) { if (p.w === SEL.a) on = true; if (on) s += p.t; if (p.w === SEL.b) break; } return s.trim(); }
function glossFor(term, li) { // the item whose span exactly covers the selection on this line
  const spans = L.spans[li]; const parts = tokenize(L.lines[li].t);
  const a = parts.find(p => p.w === SEL.a)?.a, b = parts.find(p => p.w === SEL.b)?.b;
  const sp = spans.find(s => s.a <= a && b <= s.b && (s.b - s.a) <= (b - a) + 3) || spans.find(s => s.a === a && s.b === b);
  return sp ? L.items[sp.k] : (L.items.find(it => norm(it.term) === norm(term)) || null);
}
const ELI = { "j'": 'je', "l'": 'le', "d'": 'de', "qu'": 'que', "n'": 'ne', "s'": 'se', "c'": 'ce', "m'": 'me', "t'": 'te', "jusqu'": 'jusque', "lorsqu'": 'lorsque', "puisqu'": 'puisque' };
const dictCache = {};
async function wiktionary(word) {
  word = norm(word); word = ELI[word] || word;
  if (dictCache[word]) return dictCache[word];
  const tryOne = async w => { const r = await fetch('https://en.wiktionary.org/api/rest_v1/page/definition/' + encodeURIComponent(w) + '?redirect=true'); if (!r.ok) return null; const j = await r.json(); return j.fr?.length ? j.fr : null; };
  let res = await tryOne(word).catch(() => null);
  if (!res && /s$/.test(word)) res = await tryOne(word.slice(0, -1)).catch(() => null);
  const txt = h => new DOMParser().parseFromString(h || '', 'text/html').body.textContent.trim();
  const out = res ? res.slice(0, 3).map(e => ({ pos: e.partOfSpeech, defs: (e.definitions || []).map(d => txt(d.definition)).filter(Boolean).slice(0, 3) })).filter(e => e.defs.length) : [];
  dictCache[word] = out; return out;
}
let reqN = 0;
async function explain() {
  const term = selText(), li = SEL.li, line = L.lines[li].t;
  const gloss = glossFor(term, li);
  SHOWN = { term, line, li, gloss }; // keep the form actually seen in the video
  if (!$('sheet').hidden) $('sLine').innerHTML = lineHTML(li);
  $('sheet').hidden = false; $('tip').hidden = true;
  $('sTerm').textContent = SHOWN.term; $('sLine').innerHTML = lineHTML(li);
  $('sSeek').hidden = L.lines[li].s == null;
  $('sHint').hidden = false;
  setSaveBtn();
  const n = ++reqN;
  if (gloss) { $('sBody').innerHTML = glossHTML(gloss); return; }
  const single = SEL.a === SEL.b;
  const wr = `<a href="https://www.wordreference.com/fren/${encodeURIComponent(term)}" target="_blank" rel="noopener">WordReference</a>`;
  if (!single) { $('sBody').innerHTML = `<div class="sB">No ready-made explanation for this group of words. Look it up on ${wr}, or ask Claude to add it to the lesson. You can still save it with its sentence.</div>`; return; }
  $('sBody').innerHTML = '<div class="load">Dictionnaire…</div>';
  const d = await wiktionary(term).catch(() => []);
  if (n !== reqN) return;
  SHOWN.dict = d;
  $('sBody').innerHTML = d.length ? `<div class="sTag">Wiktionary · not specific to this sentence</div>${d.map(e => `<div class="sB"><i>${esc(e.pos)}</i><br>${e.defs.map(x => '• ' + esc(x)).join('<br>')}</div>`).join('')}<div class="note">More: ${wr}</div>`
    : `<div class="sB">No dictionary entry found. Try ${wr}.</div>`;
}
function glossHTML(g) {
  const reg = g.reg && g.reg !== 'courant' ? `<span class="reg">${esc(g.reg)}</span>` : '';
  return `<div class="sTag" lang="fr">${esc(g.lemma || g.term)}${g.pos ? ' · ' + esc(g.pos) : ''}${reg}</div><div class="sEn">${esc(g.en)}</div>${g.df ? `<div class="sB" lang="fr"><i>Définition :</i> ${esc(g.df)}</div>` : ''}${g.note ? `<div class="sB">${esc(g.note)}</div>` : ''}${g.ex ? `<div class="sB"><span lang="fr">« ${esc(g.ex)} »</span>${g.exEn ? `<br><i>${esc(g.exEn)}</i>` : ''}</div>` : ''}`;
}
function closeSheet() { $('sheet').hidden = true; reqN++; if (SEL && L) { const li = SEL.li; SEL = null; refreshLine(li); } else SEL = null; }
$('sClose').onclick = closeSheet;
$('sSay').onclick = () => say(SHOWN?.term);
$('sSeek').onclick = () => { const li = SHOWN?.li; closeSheet(); if (li != null) seekLine(li); };
function has(term) { return VOCAB.find(v => norm(v.term) === norm(term)); }
function setSaveBtn() { const h = has(SHOWN.term); const b = $('sSave'); b.disabled = !!h; b.textContent = h ? '✓ Dans mes mots' : '+ Ajouter à mes mots'; }
$('sSave').onclick = () => {
  if (!SHOWN) return; const g = SHOWN.gloss || {}; const d = SHOWN.dict?.[0];
  const ln = L.lines[SHOWN.li];
  VOCAB.push({
    id: 'w' + Date.now().toString(36), term: SHOWN.term, lemma: g.lemma || '', kind: g.kind || (/\s/.test(SHOWN.term) ? 'expression' : 'word'),
    pos: g.pos || d?.pos || '', reg: g.reg || '', en: g.en || (d ? d.defs[0] : ''), df: g.df || '', note: g.note || '', ex: g.ex || '', exEn: g.exEn || '',
    ctx: SHOWN.line, src: L.title, lesson: L.id, youtube: L.youtube, t: ln.s, added: Date.now(), due: Date.now(), ivl: 0, ease: 2.5, reps: 0
  });
  saveVocab(); SAVED = savedSet(); setSaveBtn(); refreshLine(SHOWN.li); toast('« ' + SHOWN.term + ' » ajouté.');
};
let frVoice = null;
function say(text) {
  if (!text || !('speechSynthesis' in window)) { toast('Lecture audio indisponible.'); return; }
  speechSynthesis.cancel();
  frVoice = frVoice || speechSynthesis.getVoices().find(v => /^fr(-|_)FR/i.test(v.lang)) || speechSynthesis.getVoices().find(v => /^fr/i.test(v.lang));
  const u = new SpeechSynthesisUtterance(text); u.lang = 'fr-FR'; if (frVoice) u.voice = frVoice; u.rate = .95; speechSynthesis.speak(u);
}
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => { frVoice = null; };

/* hover tooltips (mouse only) */
const fine = matchMedia('(hover:hover) and (pointer:fine)');
document.addEventListener('mouseover', e => {
  if (!fine.matches || !L) return; const g = e.target.closest('.g'); const tip = $('tip');
  if (!g || !$('sheet').hidden) { tip.hidden = true; return; }
  const it = L.items[+g.dataset.k]; if (!it) return;
  tip.innerHTML = `<b lang="fr">${esc(it.lemma || it.term)}</b>${esc(it.en)}`; tip.hidden = false;
  const r = g.getBoundingClientRect(); const tw = tip.offsetWidth, th = tip.offsetHeight;
  tip.style.left = Math.max(8, Math.min(innerWidth - tw - 8, r.left + r.width / 2 - tw / 2)) + 'px';
  tip.style.top = (r.top - th - 8 < 60 ? r.bottom + 8 : r.top - th - 8) + 'px';
});
document.addEventListener('scroll', () => { $('tip').hidden = true; }, true);

/* ---------- words ---------- */
function counts() { const now = Date.now(), due = VOCAB.filter(v => (v.due || 0) <= now).length; $('nCount').textContent = VOCAB.length; $('nCount').hidden = !VOCAB.length; $('nDue').textContent = due; $('nDue').hidden = !due; }
function hl(ctx, term) { const r = findAll(ctx || '', term)[0]; if (!r) return esc(ctx); return esc(ctx.slice(0, r[0])) + '<mark>' + esc(ctx.slice(r[0], r[1])) + '</mark>' + esc(ctx.slice(r[1])); }
const ytAt = (id, s) => 'https://www.youtube.com/watch?v=' + encodeURIComponent(id) + (s ? '&t=' + Math.floor(s) + 's' : '');
function renderWords() {
  const q = norm($('mSearch').value), now = Date.now();
  $('sTotal').textContent = VOCAB.length; $('sDue').textContent = VOCAB.filter(v => (v.due || 0) <= now).length; $('sKnown').textContent = VOCAB.filter(v => (v.ivl || 0) >= 21).length;
  const list = VOCAB.filter(v => !q || norm([v.term, v.lemma, v.en].join(' ')).includes(q)).sort((a, b) => b.added - a.added);
  $('mList').innerHTML = list.length ? list.map(v => `<div class="vi"><div class="row between"><span class="t" lang="fr">${esc(v.term)}</span><span class="note">${(v.due || 0) <= now ? 'à réviser' : 'dans ' + Math.max(1, Math.round((v.due - now) / DAY)) + ' j'}</span></div>${v.en ? `<div class="e">${esc(v.en)}${v.lemma && norm(v.lemma) !== norm(v.term) ? ` <span class="note" lang="fr">(${esc(v.lemma)})</span>` : ''}</div>` : ''}<div class="c" lang="fr">${hl(v.ctx, v.term)}</div><div class="row"><span class="note">${esc(v.src || '')}</span>${v.youtube ? `<a class="note" href="${esc(ytAt(v.youtube, v.t))}" target="_blank" rel="noopener">▶ ${fmt(v.t)}</a>` : ''}</div><div class="row"><button class="ghost sm" data-say="${esc(v.id)}">🔊</button><button class="ghost sm" data-del="${esc(v.id)}">Supprimer</button></div></div>`).join('')
    : `<div class="empty">${VOCAB.length ? 'Aucun mot ne correspond.' : 'Open a lesson and tap the words you want to learn.'}</div>`;
}
$('mSearch').addEventListener('input', renderWords);
$('mList').addEventListener('click', e => {
  const s = e.target.closest('[data-say]'); if (s) { say(VOCAB.find(v => v.id === s.dataset.say)?.term); return; }
  const d = e.target.closest('[data-del]'); if (!d) return;
  if (d.dataset.arm !== '1') { d.dataset.arm = '1'; d.textContent = 'Confirmer ?'; setTimeout(() => { d.dataset.arm = ''; d.textContent = 'Supprimer'; }, 4000); return; }
  VOCAB = VOCAB.filter(v => v.id !== d.dataset.del); saveVocab(); SAVED = savedSet(); renderWords();
});
function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const stamp = () => new Date().toLocaleDateString('sv');
/* Same item shape as the "Français de poche" app: expr, kind, reg, df, fr, hit, en, enEx, vid, vt, yg */
function toPoche(v) {
  let fr = v.ex, enEx = v.exEn;
  if (!fr || !findAll(fr, v.term).length) { fr = v.ctx; enEx = ''; }
  const r = findAll(fr || '', v.term)[0];
  return { id: 'mam-' + v.id, expr: v.lemma && v.kind === 'expression' ? v.lemma : v.term, kind: v.kind === 'expression' ? 'expression' : 'word', reg: v.reg || 'courant', df: v.df || '', fr: fr || '', hit: r ? fr.slice(r[0], r[1]) : v.term, en: v.en || '', enEx: enEx || '', vid: v.youtube ? ytAt(v.youtube, v.t) : '', vt: v.src || '', yg: v.term };
}
$('exPoche').onclick = () => { if (!VOCAB.length) return toast('Aucun mot à exporter.'); download('mot-a-mot-francais-de-poche-' + stamp() + '.json', JSON.stringify(VOCAB.map(toPoche), null, 2), 'application/json'); };
$('exCsv').onclick = () => { if (!VOCAB.length) return toast('Aucun mot à exporter.'); const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"'; download('mot-a-mot-' + stamp() + '.csv', '\uFEFF' + ['term,lemma,kind,register,english,definition,example,example_en,context,source,video'].concat(VOCAB.map(v => [v.term, v.lemma, v.kind, v.reg, v.en, v.df, v.ex, v.exEn, v.ctx, v.src, v.youtube ? ytAt(v.youtube, v.t) : ''].map(q).join(','))).join('\n'), 'text/csv'); };
$('exBackup').onclick = () => download('mot-a-mot-sauvegarde-' + stamp() + '.json', JSON.stringify({ app: 'mot-a-mot', version: 1, vocab: VOCAB, local: LOCAL }, null, 1), 'application/json');
$('imFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const j = JSON.parse(await f.text()); if (j.app !== 'mot-a-mot' || !Array.isArray(j.vocab)) throw 0;
    let n = 0; for (const v of j.vocab) { if (!v?.term) continue; const ex = has(v.term); if (!ex) { VOCAB.push(v); n++; } else if ((v.reps || 0) > (ex.reps || 0)) Object.assign(ex, v); }
    if (Array.isArray(j.local)) for (const m of j.local) if (m?.id && !LOCAL.some(x => x.id === m.id)) LOCAL.push(m);
    saveVocab(); LS.set('mam.local', LOCAL); SAVED = savedSet(); renderWords(); toast(n + ' mot(s) importé(s).');
  } catch { toast('Ce fichier n’est pas une sauvegarde Mot à mot.'); }
};

/* ---------- review (spaced repetition) ---------- */
let RQ = [], RI = 0, RN = 0, shown = false;
function startReview() { const now = Date.now(); RQ = VOCAB.filter(v => (v.due || 0) <= now).sort((a, b) => a.due - b.due).map(v => v.id); RI = 0; RN = RQ.length; shown = false; renderCard(); }
function nextIvl(x, g) {
  const r = x.reps || 0, iv = x.ivl || 0, ea = x.ease || 2.5;
  if (g === 1) return { ivl: 0, ease: Math.max(1.3, ea - .2), reps: 0, due: Date.now() + 10 * 60e3 };
  let n = g === 2 ? Math.max(1, iv * 1.2) : g === 3 ? (r === 0 ? 1 : r === 1 ? 3 : iv * ea) : (r === 0 ? 3 : Math.max(4, iv * ea * 1.3));
  n = Math.round(n * 10) / 10;
  return { ivl: n, ease: Math.min(3, Math.max(1.3, ea + (g === 2 ? -.15 : g === 4 ? .15 : 0))), reps: r + 1, due: Date.now() + n * DAY };
}
const lab = d => d.ivl === 0 ? '10 min' : d.ivl < 1.5 ? '1 j' : Math.round(d.ivl) + ' j';
function renderCard() {
  const rv = $('rv');
  if (!VOCAB.length) { rv.innerHTML = '<h1>Réviser</h1><div class="empty">Nothing to review yet. Save words from a lesson and they show up here.</div>'; return; }
  const x = VOCAB.find(v => v.id === RQ[RI]);
  if (!x) {
    const next = Math.min(...VOCAB.map(v => v.due || 0)), d = next - Date.now();
    rv.innerHTML = `<h1>C'est tout pour l'instant !</h1><div class="fc"><div class="ctx">${RN ? 'Tu as révisé ' + RN + ' mot' + (RN > 1 ? 's' : '') + '. ' : ''}Prochaine révision ${d <= 0 ? 'maintenant' : d < DAY ? 'dans ' + Math.ceil(d / 36e5) + ' h' : 'dans ' + Math.round(d / DAY) + ' j'}.</div><button class="btn" id="rMore">Réviser 10 mots au hasard</button></div>`;
    $('rMore').onclick = () => { RQ = VOCAB.slice().sort(() => Math.random() - .5).slice(0, 10).map(v => v.id); RI = 0; RN = RQ.length; shown = false; renderCard(); };
    return;
  }
  const g = [1, 2, 3, 4].map(k => nextIvl(x, k));
  rv.innerHTML = `<div class="row between"><h1>Réviser</h1><span class="note">${RI + 1} / ${RQ.length}</span></div><div class="prog"><i style="width:${RI / RQ.length * 100}%"></i></div>
  <div class="fc"><div class="row between"><span class="t" lang="fr">${esc(x.term)}</span><button class="ghost sm" id="rSay" aria-label="Écouter">🔊</button></div><div class="ctx" lang="fr">${hl(x.ctx, x.term)}</div><div class="note">${esc(x.src || '')}${x.youtube ? ` · <a href="${esc(ytAt(x.youtube, x.t))}" target="_blank" rel="noopener">▶ revoir</a>` : ''}</div>
  ${shown ? `<div class="ans"><div class="e">${esc(x.en || '—')}</div>${x.lemma ? `<div class="note" lang="fr">${esc(x.lemma)}${x.pos ? ' · ' + esc(x.pos) : ''}</div>` : ''}${x.df ? `<div lang="fr">${esc(x.df)}</div>` : ''}${x.note ? `<div class="note">${esc(x.note)}</div>` : ''}${x.ex ? `<div><span lang="fr">« ${esc(x.ex)} »</span><br><span class="note">${esc(x.exEn)}</span></div>` : ''}</div>` : ''}</div>
  ${shown ? `<div class="grades">${['Encore', 'Difficile', 'Bien', 'Facile'].map((t, i) => `<button class="g${i + 1}" data-g="${i + 1}">${t}<small>${lab(g[i])}</small></button>`).join('')}</div>` : '<button class="btn" id="rShow" style="width:100%;min-height:56px;font-size:18px">Afficher la réponse</button>'}`;
  $('rSay').onclick = () => say(x.term);
  if ($('rShow')) $('rShow').onclick = () => { shown = true; renderCard(); };
  rv.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { const k = +b.dataset.g; Object.assign(x, nextIvl(x, k)); saveVocab(); if (k === 1) RQ.push(x.id); RI++; shown = false; renderCard(); });
}

/* ---------- boot ---------- */
counts();
fetch('lessons/index.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : []).catch(() => []).then(j => { INDEX = Array.isArray(j) ? j : []; if (!$('vLib').hidden) renderLib(); });
route();
addEventListener('pagehide', savePos);
})();
