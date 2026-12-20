// 화면 연결: 하나의 상태(st + 재생 위치 + 루프)를 기준으로 악보·건반·컨트롤을 갱신한다.
import { normalize, toRaw, midiRange } from './model.js';
import { koName, enName, mk, keyAlters, spellMidi, keyHint, KEY_NAMES, parsePitch } from './pitch.js';
import { render, durShape, fitClefs } from './render.js';
import { Player } from './player.js';
import { piano, ctx } from './audio.js';
import { SAMPLES } from './samples.js';
import { samplePromise, recognizePage, downscale, errorText, parseJSON } from './recognize.js';

const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
};
const DEF = { labels: 'ko', hand: 'B', other: true, mnum: true, fing: true, follow: true, theme: 'auto', zoom: innerWidth < 640 ? 0.95 : 1.15, speed: 1, metro: false, countIn: true, view: innerWidth >= 900, song: 's0' };
const st = { ...DEF, ...store.get('pp-settings', {}) };
const saveSt = () => store.set('pp-settings', st);
if (innerWidth < 640) st.view = false; // 휴대폰은 항상 설정을 접은 채로 시작
let lib = store.get('pp-library', []); // [{id, raw, saved}]
// 저장소에 함께 올려 둔 악보 데이터 파일(같은 폴더). 파일을 추가하면 여기에 한 줄 더 적는다.
const REPO_SONGS = [{ file: 'winter kid', title: '겨울아이' }];
const repoRaw = new Map();
async function loadRepoSongs() {
  await Promise.all(REPO_SONGS.map(async (x, i) => {
    try {
      const r = await fetch(encodeURI(x.file), { cache: 'no-cache' });
      if (!r.ok) return;
      const raw = await r.json();
      raw.title = raw.title || x.title;
      normalize(raw);
      repoRaw.set('r' + i, raw);
    } catch (e) { /* 파일이 없거나 형식이 틀리면 목록에서 뺀다 */ }
  }));
}

const player = new Player();
let sc = null, geo = null, cursor = 0, loop = { on: false, a: 0, b: 0 }, paused = null;
let photos = [], photoIdx = 0, pick = null;

/* ---------- 곡 목록 ---------- */
function songList() {
  const sel = $('song');
  sel.innerHTML = '';
  const g1 = document.createElement('optgroup'); g1.label = '샘플';
  SAMPLES.forEach((s, i) => g1.append(new Option(s.title, 's' + i)));
  sel.append(g1);
  if (repoRaw.size) {
    const g3 = document.createElement('optgroup'); g3.label = '올려 둔 악보';
    for (const [id, raw] of repoRaw) g3.append(new Option(raw.title, id));
    sel.append(g3);
  }
  if (lib.length) {
    const g2 = document.createElement('optgroup'); g2.label = '내 악보 (사진에서 읽음)';
    lib.forEach(e => g2.append(new Option(e.raw.title || '제목 없음', 'u' + e.id)));
    sel.append(g2);
  }
  sel.value = st.song;
  if (sel.value !== st.song) sel.value = 's0'; // 아직 못 불러온 곡이면 일단 첫 샘플을 보여 준다
}
function rawOf(id) {
  if (id[0] === 's') return SAMPLES[+id.slice(1)] || SAMPLES[0];
  if (id[0] === 'r') return repoRaw.get(id) || SAMPLES[0];
  return lib.find(e => 'u' + e.id === id)?.raw || SAMPLES[0];
}
function loadSong(id, keepPhotos = false) {
  st.song = id; saveSt();
  try { sc = normalize(rawOf(id)); }
  catch (e) { toast('이 악보를 열 수 없어요: ' + e.message); st.song = 's0'; sc = normalize(SAMPLES[0]); }
  if (!keepPhotos) { photos = []; showPhotos(false); }
  $('bPhotos').hidden = !photos.length;
  player.load(sc);
  player.bpm = sc.bpm; $('bpm').value = sc.bpm; $('bpmOut').textContent = sc.bpm; bpmFill();
  cursor = 0; paused = null; closePop();
  setNow('음표나 건반을 누르면 여기에 이름이 나와요'); keyState.size && lightKeys(new Map());
  loop = { on: false, a: 0, b: Math.min(3, sc.measures.length - 1) };
  player.loop = null;
  $('bDel').hidden = id[0] !== 'u';
  $('title').textContent = sc.title;
  $('sub').textContent = `${KEY_NAMES[sc.fifths] || ''} · ${sc.measures[0].time}박자 · ${sc.measures.length}마디 · ${keyHint(sc.fifths)}`;
  buildKeyboard();
  draw();
  syncUI();
  $('wrap').scrollTop = 0;
}
function persistCurrent() { // 내 악보를 고쳤을 때 저장
  if (st.song[0] !== 'u') return;
  const e = lib.find(x => 'u' + x.id === st.song);
  if (e) { e.raw = toRaw(sc); e.saved = Date.now(); if (!store.set('pp-library', lib)) toast('브라우저 저장 공간이 부족해 저장하지 못했어요.'); }
}

/* ---------- 악보 그리기 ---------- */
let lastW = 0;
function draw() {
  const w = $('wrap').clientWidth;
  lastW = w;
  geo = render($('score'), sc, { width: w, zoom: st.zoom, labels: st.labels, hand: st.hand, mnum: st.mnum, fingers: st.fing });
  marks();
  activeIds = new Set();
}
function marks() {
  if (!geo) return;
  document.querySelectorAll('.mbg').forEach(r => {
    const i = +r.dataset.m;
    r.classList.toggle('lp', loop.on && i >= loop.a && i <= loop.b);
    r.classList.toggle('sel', !player.playing && i === cursor);
  });
}
new ResizeObserver(() => { const w = $('wrap').clientWidth; if (sc && Math.abs(w - lastW) > 4) requestAnimationFrame(draw); }).observe($('wrap'));
document.fonts?.ready.then(() => fitClefs($('score')));

/* ---------- 건반 ---------- */
const isWhite = m => [0, 2, 4, 5, 7, 9, 11].includes(((m % 12) + 12) % 12);
function buildKeyboard() {
  let [lo, hi] = midiRange(sc);
  lo = Math.min(lo, 48); hi = Math.max(hi, 83);
  lo -= ((lo % 12) + 12) % 12; hi += 11 - (((hi % 12) + 12) % 12);
  lo = Math.max(21, lo); hi = Math.min(108, hi);
  const wh = []; for (let m = lo; m <= hi; m++) if (isWhite(m)) wh.push(m);
  const n = wh.length, bw = 0.6 / n * 100, out = [];
  wh.forEach(m => { const p = spellMidi(m, 0), c = p.step === 0;
    out.push(`<button class="w${c ? ' c' : ''}${m === 60 ? ' mid' : ''}" data-m="${m}" aria-label="${koName(p)} ${enName(p)}">${p.step === 0 ? '도' + p.oct : koName(p)}</button>`); });
  for (let m = lo; m <= hi; m++) if (!isWhite(m)) {
    const wi = wh.indexOf(m - 1), p = spellMidi(m, sc.fifths);
    out.push(`<button class="b" data-m="${m}" style="left:${(wi + 1) / n * 100 - bw / 2}%;width:${bw}%" aria-label="${koName(p)} ${enName(p)}"></button>`);
  }
  const kb = $('kb');
  kb.style.setProperty('--nw', n);
  kb.innerHTML = out.join('');
  requestAnimationFrame(() => scrollKeyTo(60, true));
}
let keyState = new Map();
function lightKeys(map) { // map: midi → 'R'|'L'|'P'
  const kb = $('kb');
  for (const [m] of keyState) if (!map.has(m)) kb.querySelector(`[data-m="${m}"]`)?.classList.remove('on-R', 'on-L', 'on-P');
  for (const [m, h] of map) if (keyState.get(m) !== h) { const k = kb.querySelector(`[data-m="${m}"]`); if (k) { k.classList.remove('on-R', 'on-L', 'on-P'); k.classList.add('on-' + h); } }
  keyState = new Map(map);
}
function scrollKeyTo(m, center) {
  const k = $('kb').querySelector(`[data-m="${m}"]`), w = $('kbw');
  if (!k) return;
  const kr = k.getBoundingClientRect(), wr = w.getBoundingClientRect();
  if (center || kr.left < wr.left || kr.right > wr.right) w.scrollLeft += kr.left - wr.left - wr.width / 2 + kr.width / 2;
}
$('kb').addEventListener('click', e => {
  const b = e.target.closest('[data-m]'); if (!b) return;
  const m = +b.dataset.m, p = spellMidi(m, sc.fifths);
  piano(m, ctx().currentTime, 1.2, 0.85);
  if (!player.playing) { lightKeys(new Map([[m, 'P']])); setNow(`<b>${koName(p)}</b> ${enName(p)}`); }
});

/* ---------- 재생 하이라이트 (requestAnimationFrame) ---------- */
let activeIds = new Set(), lastM = -1, lastSys = -1;
function frame() {
  requestAnimationFrame(frame);
  if (!player.playing) return;
  if (player.countingIn()) {
    const c = player.countBeats, left = player.seg.ctx - ctx().currentTime;
    const k = Math.ceil(left / (c.u * player.spb()) - 1e-3);
    showCount(k > 0 ? k : '');
    return;
  }
  showCount('');
  const b = player.beatNow();
  const act = player.activeAt(b).filter(e => st.hand === 'B' || e.h === st.hand);
  const ids = new Set(act.map(e => e.id));
  for (const id of activeIds) if (!ids.has(id)) geo.els.get(id)?.forEach(el => el.classList.remove('on'));
  for (const id of ids) if (!activeIds.has(id)) geo.els.get(id)?.forEach(el => el.classList.add('on'));
  if (setDiff(ids, activeIds)) {
    const map = new Map(act.map(e => [e.midi, e.h]));
    lightKeys(map);
    if (act.length) {
      scrollKeyTo(act[act.length - 1].midi);
      const pts = []; const r = nameList('R', act), l = nameList('L', act);
      if (r) pts.push(`<span class="r">오른손 <b>${r}</b></span>`);
      if (l) pts.push(`<span class="l">왼손 <b>${l}</b></span>`);
      setNow(pts.join(''));
    }
  }
  activeIds = ids;
  const m = player.measureAt(Math.max(0, b));
  if (m !== lastM) {
    document.getElementById('mb' + lastM)?.classList.remove('cur');
    document.getElementById('mb' + m)?.classList.add('cur');
    lastM = m; $('mIn').value = m + 1;
    const sys = geo.meas[m]?.sys;
    if (st.follow && sys !== lastSys && sys != null) {
      const s = geo.systems[sys], w = $('wrap'), head = scoreTop();
      w.scrollTo({ top: Math.max(0, head + s.y - w.clientHeight * 0.18), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
    lastSys = sys;
  }
}
// 화음 이름은 악보에 적힌 철자 그대로(이명동음 보존) 보여 준다
function nameList(h, act) {
  const ids = [...new Set(act.filter(e => e.h === h).map(e => e.id))];
  const names = [];
  for (const id of ids) { const [mi, ni] = id.split('-').map(Number); const n = sc.measures[mi]?.notes[ni]; if (n) for (const p of [...n.ps].reverse()) names.push(koName(p)); }
  return names.join(' ');
}
const setDiff = (a, b) => a.size !== b.size || [...a].some(x => !b.has(x));
function setNow(html) { $('now').innerHTML = html; }
function showCount(v) { const c = $('count'); if (String(v) === c.textContent && !c.hidden === !!v) return; c.textContent = v; c.hidden = !v; }
function clearHighlights() {
  for (const id of activeIds) geo?.els.get(id)?.forEach(el => el.classList.remove('on'));
  activeIds = new Set(); lightKeys(new Map());
  document.querySelectorAll('.mbg.cur').forEach(r => r.classList.remove('cur'));
  lastM = -1; lastSys = -1; showCount('');
}
requestAnimationFrame(frame);

/* ---------- 재생 중 화면 꺼짐 방지 (지원하는 브라우저만) ---------- */
let wake = null;
async function keepAwake(on) {
  try {
    if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
    else if (!on && wake) { await wake.release(); wake = null; }
  } catch (e) { wake = null; }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && player.playing) keepAwake(true);
  if (document.visibilityState === 'hidden' && player.playing) pause(); // 앱 전환 시 소리가 끊겨 박이 어긋나지 않게 일시정지
});

/* ---------- 재생 컨트롤 ---------- */
function startBeat() { return paused ?? sc.measures[cursor].start; }
function play() {
  closePop();
  keepAwake(true);
  ctx();
  player.metro = st.metro; player.countIn = st.countIn; player.hand = st.hand; player.otherSound = st.other; player.speed = st.speed;
  player.loop = loop.on ? { a: loop.a, b: loop.b } : null;
  clearHighlights();
  player.play(startBeat());
  paused = null; syncUI(); marks();
}
function pause() { keepAwake(false); paused = player.beatNow(); if (player.countingIn()) paused = player.seg.beat; player.stop(); cursor = player.measureAt(paused); syncUI(); marks(); showCount(''); }
function stop() { keepAwake(false); player.stop(); paused = null; clearHighlights(); syncUI(); marks(); }
player.onEnd = () => { keepAwake(false); paused = null; cursor = 0; clearHighlights(); syncUI(); marks(); };
function toggle() { player.playing ? pause() : play(); }
function gotoMeasure(i, restart = true) {
  i = Math.max(0, Math.min(sc.measures.length - 1, i));
  cursor = i; paused = null; $('mIn').value = i + 1;
  if (player.playing && restart) play(); else { marks(); scrollToMeasure(i); }
}
// SVG에는 offsetTop이 없어서 스크롤 영역 기준 위치를 직접 계산한다
function scoreTop() { const w = $('wrap'); return $('score').getBoundingClientRect().top - w.getBoundingClientRect().top + w.scrollTop; }
function scrollToMeasure(i) {
  const g = geo?.meas[i]; if (!g) return;
  const s = geo.systems[g.sys], w = $('wrap'), top = scoreTop() + s.y;
  if (top < w.scrollTop || top + s.h > w.scrollTop + w.clientHeight) w.scrollTo({ top: Math.max(0, top - 40) });
}
function syncUI() {
  const on = player.playing;
  $('bPlay').classList.toggle('on', on);
  $('playTxt').textContent = on ? '일시정지' : paused != null ? '이어서' : '재생';
  $('icPlay').innerHTML = on ? '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>' : '<path d="M7 4v16l13-8z"/>';
  $('mIn').max = sc.measures.length; $('mTot').textContent = '/ ' + sc.measures.length;
  if (!on) $('mIn').value = cursor + 1;
  $('la').max = $('lb').max = sc.measures.length;
  $('la').value = loop.a + 1; $('lb').value = loop.b + 1;
  $('bLoop').setAttribute('aria-pressed', loop.on);
  $('bMetro').setAttribute('aria-pressed', st.metro);
  $('bCount').setAttribute('aria-pressed', st.countIn);
  segSet('speed', String(st.speed)); segSet('lab', st.labels); segSet('hand', st.hand);
  $('other').checked = st.other; $('mnum').checked = st.mnum; $('fing').checked = st.fing; $('follow').checked = st.follow;
  $('ctl').classList.toggle('closed', !st.view); $('bView').setAttribute('aria-expanded', st.view);
  $('theme').value = st.theme; document.body.dataset.paper = st.theme;
}
function segSet(id, v) { for (const b of $(id).children) if (b.dataset.v != null) b.setAttribute('aria-pressed', b.dataset.v === v); }

$('bPlay').onclick = toggle;
$('bStop').onclick = stop;
$('bFirst').onclick = () => gotoMeasure(loop.on ? loop.a : 0);
$('bPrevM').onclick = () => gotoMeasure((player.playing ? player.measureAt(player.beatNow()) : cursor) - 1);
$('bNextM').onclick = () => gotoMeasure((player.playing ? player.measureAt(player.beatNow()) : cursor) + 1);
$('mIn').onchange = () => gotoMeasure((+$('mIn').value || 1) - 1);
$('bpm').oninput = () => { player.rebase(); player.bpm = +$('bpm').value; $('bpmOut').textContent = player.bpm; sc.bpm = player.bpm; bpmFill(); };
function bpmFill() { const b = $('bpm'); b.style.setProperty('--p', ((b.value - b.min) / (b.max - b.min) * 100) + '%'); }
$('bpm').onchange = () => persistCurrent();
$('speed').onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; player.rebase(); st.speed = +b.dataset.v; player.speed = st.speed; saveSt(); syncUI(); };
$('bMetro').onclick = () => { st.metro = !st.metro; player.metro = st.metro; saveSt(); syncUI(); };
$('bCount').onclick = () => { st.countIn = !st.countIn; saveSt(); syncUI(); };
function setLoop(on) {
  loop.on = on;
  let a = (+$('la').value || 1) - 1, b = (+$('lb').value || 1) - 1;
  const n = sc.measures.length - 1;
  a = Math.max(0, Math.min(n, a)); b = Math.max(a, Math.min(n, b));
  if (on && !player.playing && (cursor < a || cursor > b) && document.activeElement === $('bLoop')) { a = cursor; b = Math.min(n, cursor + 3); }
  loop.a = a; loop.b = b;
  syncUI(); marks();
  if (player.playing) { const cur = player.beatNow(); player.stop(); paused = cur; play(); }
}
$('bLoop').onclick = () => setLoop(!loop.on);
$('la').onchange = $('lb').onchange = () => setLoop(loop.on);
$('bView').onclick = () => { st.view = !st.view; saveSt(); syncUI(); requestAnimationFrame(draw); };

/* ---------- 보기 설정 ---------- */
function redraw() { saveSt(); syncUI(); draw(); player.hand = st.hand; player.otherSound = st.other; }
$('lab').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { st.labels = b.dataset.v; redraw(); } };
$('hand').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { st.hand = b.dataset.v; redraw(); } };
for (const k of ['other', 'mnum', 'fing', 'follow']) $(k).onchange = () => { st[k] = $(k).checked; redraw(); };
$('zIn').onclick = () => { st.zoom = Math.min(1.8, +(st.zoom + 0.1).toFixed(2)); redraw(); };
$('zOut').onclick = () => { st.zoom = Math.max(0.7, +(st.zoom - 0.1).toFixed(2)); redraw(); };
$('theme').onchange = () => { st.theme = $('theme').value; saveSt(); syncUI(); };
$('song').onchange = () => { stop(); loadSong($('song').value); };

function focusMode(on) {
  document.body.classList.toggle('focus', on);
  $('exitFocus').hidden = !on;
  if (on) document.documentElement.requestFullscreen?.().catch(() => {});
  else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  requestAnimationFrame(draw);
}
$('bFocus').onclick = () => focusMode(true);
$('exitFocus').onclick = () => focusMode(false);
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('focus')) focusMode(false); });

$('bCopy').onclick = async () => {
  try { await navigator.clipboard.writeText(JSON.stringify(toRaw(sc))); toast('악보 데이터를 복사했어요. 다른 기기에서 “직접 붙여 넣기”로 불러올 수 있어요.'); }
  catch (e) { toast('복사하지 못했어요. 브라우저가 클립보드 쓰기를 막았어요.'); }
};
let delArm = 0;
$('bDel').onclick = () => {
  if (Date.now() - delArm > 3000) { delArm = Date.now(); $('bDel').textContent = '한 번 더 누르면 지워요'; setTimeout(() => $('bDel').textContent = '이 악보 지우기', 3000); return; }
  lib = lib.filter(e => 'u' + e.id !== st.song); store.set('pp-library', lib);
  stop(); songList(); loadSong('s0'); $('song').value = 's0'; toast('지웠어요.');
};

/* ---------- 키보드 단축키 ---------- */
document.addEventListener('keydown', e => {
  if ($('imp').open || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target, typing = t.matches?.('input[type=text],input[type=number],textarea,select');
  if (e.key === 'Escape') { if (!$('pop').hidden) closePop(); else if (document.body.classList.contains('focus')) focusMode(false); return; }
  if (typing) return;
  if (e.code === 'Space') { e.preventDefault(); toggle(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); $('bPrevM').click(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); $('bNextM').click(); }
  else if (e.key === 'r' || e.key === 'R' || e.key === 'ㄱ') { setLoop(!loop.on); }
  else if (e.key === 'f' || e.key === 'F') focusMode(!document.body.classList.contains('focus'));
});

/* ---------- 음표 클릭: 듣기 + 고치기 ---------- */
$('score').addEventListener('click', e => {
  const n = e.target.closest('[data-id]');
  if (n) {
    const id = n.dataset.id, k = e.target.dataset?.k != null ? +e.target.dataset.k : null;
    openPop(id, k, e);
    return;
  }
  const mb = e.target.closest('.mbg');
  if (mb) { closePop(); gotoMeasure(+mb.dataset.m); }
});
function noteById(id) { const [mi, ni] = id.split('-').map(Number); return sc.measures[mi]?.notes[ni]; }
const DURS = [[4, '온음표'], [3, '점2분음표'], [2, '2분음표'], [1.5, '점4분음표'], [1, '4분음표'], [0.75, '점8분음표'], [0.5, '8분음표'], [0.25, '16분음표']];
function openPop(id, k, ev) {
  const n = noteById(id); if (!n) return;
  if (k == null || !n.ps[k]) k = n.ps.length - 1;
  pick = { id, k };
  document.querySelectorAll('.nt.pick').forEach(x => x.classList.remove('pick'));
  geo.els.get(id)?.forEach(x => x.classList.add('pick'));
  const now = ctx().currentTime;
  n.ps.forEach(p => piano(p.midi, now, Math.min(2, n.d * 60 / player.bpm), 0.8));
  if (!player.playing) { lightKeys(new Map(n.ps.map(p => [p.midi, n.h]))); scrollKeyTo(n.ps[0].midi); }
  setNow(`<span class="${n.h === 'R' ? 'r' : 'l'}">${n.h === 'R' ? '오른손' : '왼손'} <b>${[...n.ps].reverse().map(koName).join(' ')}</b></span> <span>${n.ps.map(enName).reverse().join(' ')} · ${durName(n.d)}${n.f ? ' · 손가락 ' + n.f : ''}</span>`);
  cursor = n.m; if (!player.playing) { paused = null; marks(); $('mIn').value = cursor + 1; }
  fillPop();
  const pop = $('pop'), w = $('wrap'), r = w.getBoundingClientRect();
  pop.hidden = false;
  if (innerWidth < 640) { // 휴대폰: 건반 바로 위 하단 시트로 띄우고, 누른 음표가 시트에 가리지 않게 스크롤
    pop.classList.add('sheet');
    pop.style.left = pop.style.top = '';
    pop.style.bottom = (document.querySelector('.dock').offsetHeight + 8) + 'px';
    const free = pop.getBoundingClientRect().top - 12;
    if (ev.clientY > free) w.scrollBy({ top: ev.clientY - free + 40 });
    else if (ev.clientY < r.top + 20) w.scrollBy({ top: ev.clientY - r.top - 60 });
    return;
  }
  pop.classList.remove('sheet'); pop.style.bottom = '';
  let x = ev.clientX - r.left + w.scrollLeft + 12, y = ev.clientY - r.top + w.scrollTop + 16;
  x = Math.min(x, w.scrollLeft + w.clientWidth - pop.offsetWidth - 12);
  if (y + pop.offsetHeight > w.scrollTop + w.clientHeight - 8) y = Math.max(w.scrollTop + 8, ev.clientY - r.top + w.scrollTop - pop.offsetHeight - 16);
  pop.style.left = Math.max(12, x) + 'px'; pop.style.top = y + 'px';
}
const durName = d => (DURS.find(x => Math.abs(x[0] - d) < 1e-6) || [0, `${d}박`])[1];
function fillPop() {
  const n = noteById(pick.id), p = n.ps[pick.k];
  $('pop').innerHTML = `
   <div class="r"><b>${koName(p)}</b><span>${enName(p)} · ${n.h === 'R' ? '오른손' : '왼손'}${n.ps.length > 1 ? ` · 화음 ${n.ps.length}음 중` : ''}</span></div>
   <div class="hint">인식이 틀렸다면 여기서 고치세요. 내 악보는 바로 저장됩니다.</div>
   <div class="r"><button data-a="up" aria-label="한 칸 위로">한 칸 ▲</button><button data-a="down" aria-label="한 칸 아래로">한 칸 ▼</button>
    <button data-a="sharp" aria-label="샵">♯</button><button data-a="flat" aria-label="플랫">♭</button><button data-a="nat" aria-label="제자리">♮</button></div>
   <div class="r"><select data-a="dur" aria-label="음표 길이">${DURS.map(([v, t]) => `<option value="${v}"${Math.abs(v - n.d) < 1e-6 ? ' selected' : ''}>${t}</option>`).join('')}${DURS.some(x => Math.abs(x[0] - n.d) < 1e-6) ? '' : `<option selected value="${n.d}">${n.d}박</option>`}</select>
    <button data-a="hand">${n.h === 'R' ? '왼손으로' : '오른손으로'}</button></div>
   <div class="r"><button data-a="del">이 음 지우기</button><button data-a="play">다시 듣기</button><button data-a="close">닫기</button></div>`;
}
function closePop() { $('pop').hidden = true; document.querySelectorAll('.nt.pick').forEach(x => x.classList.remove('pick')); pick = null; }
$('pop').addEventListener('click', e => { const b = e.target.closest('button[data-a]'); if (b) edit(b.dataset.a); });
$('pop').addEventListener('change', e => { if (e.target.dataset.a === 'dur') edit('dur', +e.target.value); });
function edit(a, v) {
  if (!pick) return;
  const n = noteById(pick.id), p = n.ps[pick.k], keyA = keyAlters(sc.fifths);
  if (a === 'close') return closePop();
  if (a === 'play') { n.ps.forEach(q => piano(q.midi, ctx().currentTime, 1.2, 0.8)); return; }
  if (a === 'up' || a === 'down') { const s = p.step + (a === 'up' ? 1 : -1); const q = mk(s, 0, p.oct); n.ps[pick.k] = mk(s, keyA[q.step], p.oct); }
  if (a === 'sharp') n.ps[pick.k] = mk(p.step, 1, p.oct);
  if (a === 'flat') n.ps[pick.k] = mk(p.step, -1, p.oct);
  if (a === 'nat') n.ps[pick.k] = mk(p.step, 0, p.oct);
  if (a === 'dur') n.d = v;
  if (a === 'hand') n.h = n.h === 'R' ? 'L' : 'R';
  if (a === 'del') n.ps.splice(pick.k, 1);
  const m = n.m;
  const keep = { id: pick.id, k: pick.k };
  sc = normalize(toRaw(sc)); player.load(sc); paused = null;
  persistCurrent(); draw();
  if (a === 'del' || a === 'hand') { closePop(); toast(a === 'del' ? '지웠어요.' : '손을 바꿨어요.'); return; }
  // 정렬이 바뀌었을 수 있어 같은 마디에서 같은 위치의 음을 다시 찾는다
  const nn = noteById(keep.id);
  if (nn) { pick = { id: keep.id, k: Math.min(keep.k, nn.ps.length - 1) }; geo.els.get(keep.id)?.forEach(x => x.classList.add('pick')); fillPop(); nn.ps.forEach(q => piano(q.midi, ctx().currentTime, 1, 0.8)); }
  else closePop();
  cursor = m;
}
// 휴대폰: 설정 시트 밖을 누르면 닫는다
document.addEventListener('pointerdown', e => {
  if (innerWidth < 640 && st.view && !e.target.closest('#ctl')) { st.view = false; saveSt(); syncUI(); }
}, true);
document.addEventListener('pointerdown', e => { if (!$('pop').hidden && !e.target.closest('#pop') && !e.target.closest('[data-id]')) closePop(); });

/* ---------- 사진 비교 보기 ---------- */
function showPhotos(on) {
  $('photoPane').hidden = !on; $('bPhotos').setAttribute('aria-pressed', on);
  if (on) {
    $('ptabs').innerHTML = photos.length > 1 ? photos.map((p, i) => `<button data-i="${i}" aria-pressed="${i === photoIdx}">${i + 1}쪽</button>`).join('') : '';
    $('pimg').src = photos[photoIdx]?.url || '';
  }
  requestAnimationFrame(draw);
}
$('bPhotos').onclick = () => showPhotos($('photoPane').hidden);
$('ptabs').onclick = e => { const b = e.target.closest('[data-i]'); if (b) { photoIdx = +b.dataset.i; showPhotos(true); } };

/* ---------- 사진 불러오기 ---------- */
let pending = [], sampler = null, abortCtl = null;
$('bImport').onclick = () => { $('imp').showModal(); };
$('file').onchange = () => addFiles($('file').files);
const drop = $('drop');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); });
async function addFiles(list) {
  msg('');
  for (const f of [...list]) {
    if (/\.json$/i.test(f.name) || f.type === 'application/json') { importJSON(await f.text()); return; }
    if (!f.type.startsWith('image/') && !/\.(heic|heif)$/i.test(f.name)) { msg(`${f.name}: 사진 파일이 아니에요.`, true); continue; }
    try { pending.push(await downscale(f)); }
    catch (e) { msg(`${f.name}: ${e.message}`, true); }
  }
  $('file').value = '';
  thumbs();
}
function thumbs() {
  $('thumbs').innerHTML = pending.map((p, i) => `<li><img src="${p.url}" alt="${i + 1}쪽"><span>${i + 1}쪽</span><button type="button" data-i="${i}" aria-label="${i + 1}쪽 빼기">×</button></li>`).join('');
  $('bRead').disabled = !pending.length || !sampler;
}
$('thumbs').onclick = e => { const b = e.target.closest('button[data-i]'); if (b) { pending.splice(+b.dataset.i, 1); thumbs(); } };
function msg(t, err) { const m = $('impMsg'); m.textContent = t; m.classList.toggle('err', !!err); }
samplePromise.then(s => {
  sampler = s;
  msg(s ? '준비됐어요. 사진을 넣고 “AI로 음표 읽기”를 누르세요. 한 쪽에 30초~1분쯤 걸려요.'
    : 'AI 사진 읽기는 claude.ai 안에서 열었을 때만 됩니다. 여기서는 Claude에서 만든 악보 데이터(.json) 파일을 넣거나, 아래에 붙여 넣어 불러오세요.', !s);
  thumbs();
});
$('bRead').onclick = async () => {
  if (!sampler || !pending.length) return;
  abortCtl = new AbortController();
  $('bRead').disabled = true; $('bAbort').hidden = false; $('prog').hidden = false;
  const pages = [];
  try {
    for (let i = 0; i < pending.length; i++) {
      const base = i / pending.length;
      msg(`${i + 1}/${pending.length}쪽 읽는 중… 사진을 살펴보고 있어요`);
      $('progBar').style.width = (base * 100 + 3) + '%';
      const raw = await recognizePage(sampler, pending[i].blob, len => {
        msg(`${i + 1}/${pending.length}쪽 읽는 중… 음표 받아 적는 중 (${len.toLocaleString()}자)`);
        $('progBar').style.width = Math.min(99, (base + Math.min(0.95, len / 9000) / pending.length) * 100) + '%';
      }, abortCtl.signal);
      if (!raw || !Array.isArray(raw.measures) || !raw.measures.length) throw new Error(`${i + 1}쪽에서 마디를 찾지 못했어요. 악보가 화면을 꽉 채우도록 다시 찍어 보세요.`);
      pages.push(raw);
    }
    const all = { title: $('tIn').value.trim() || pages[0].title || '사진 악보', fifths: pages[0].fifths, bpm: 72, measures: pages.flatMap(p => p.measures) };
    const sc2 = normalize(all);
    const notes = sc2.measures.reduce((a, m) => a + m.notes.length, 0);
    if (!notes) throw new Error('음표를 하나도 읽지 못했어요. 더 밝고 선명한 사진으로 다시 해 보세요.');
    const entry = { id: Date.now().toString(36), raw: toRaw(sc2), saved: Date.now() };
    lib.unshift(entry);
    if (!store.set('pp-library', lib)) toast('저장 공간이 부족해 이 기기에 저장하지 못했어요. 지금 화면에서는 쓸 수 있어요.');
    photos = pending.slice(); photoIdx = 0; pending = []; thumbs();
    $('progBar').style.width = '100%';
    $('imp').close();
    stop(); songList(); $('song').value = 'u' + entry.id;
    loadSong('u' + entry.id, true); showPhotos(true);
    toast(`${sc2.measures.length}마디, 음표 ${notes}개를 읽었어요. 사진과 비교해 틀린 음은 눌러서 고치세요.`, 7000);
  } catch (e) {
    msg(errorText(e), true);
  } finally {
    $('bAbort').hidden = true; $('prog').hidden = true; $('progBar').style.width = '0'; thumbs(); abortCtl = null;
  }
};
$('bAbort').onclick = () => abortCtl?.abort();
$('bJson').onclick = () => importJSON($('json').value);
function importJSON(text) {
  try {
    const raw = parseJSON(text);
    const sc2 = normalize(raw);
    const entry = { id: Date.now().toString(36), raw: toRaw(sc2), saved: Date.now() };
    lib.unshift(entry); store.set('pp-library', lib);
    $('imp').close(); stop(); songList(); $('song').value = 'u' + entry.id; loadSong('u' + entry.id);
    toast('불러왔어요.');
  } catch (e) { msg('불러오지 못했어요: ' + e.message, true); }
}

let toastT;
function toast(t, ms = 4000) { const el = $('toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, ms); }

/* ---------- 시작 ---------- */
songList();
loadSong(st.song);
loadRepoSongs().then(() => { if (!repoRaw.size) return; songList(); if (st.song[0] === 'r' && repoRaw.has(st.song)) loadSong(st.song); });
