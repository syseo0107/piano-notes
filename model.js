// 악보 데이터 모델. 샘플, 사진 인식 결과, 붙여 넣은 JSON이 모두 이 형식으로 들어온다.
// raw = { title, fifths, bpm?, measures: [{ time:"4/4", beats?, notes:[{ h:"R"|"L", s, d, p:["G4"], f? }] }] }
//   s: 마디 시작에서의 위치(4분음표 = 1), d: 길이(4분음표 = 1), beats: 못갖춘마디일 때 실제 길이
import { parsePitch, enName } from './pitch.js';

const TIME_RE = /^(\d{1,2})\/(1|2|4|8|16)$/;
const num = (v, def) => (Number.isFinite(+v) ? +v : def);

export function normalize(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('악보 데이터 형식이 아니에요.');
  const sc = {
    title: String(raw.title || '제목 없는 악보').slice(0, 80),
    fifths: Math.max(-7, Math.min(7, Math.round(num(raw.fifths, 0)))),
    bpm: Math.max(40, Math.min(180, Math.round(num(raw.bpm, 80)))),
    measures: []
  };
  let time = '4/4';
  for (const m of Array.isArray(raw.measures) ? raw.measures : []) {
    if (!m || typeof m !== 'object') continue;
    if (typeof m.time === 'string' && TIME_RE.test(m.time.trim())) time = m.time.trim();
    const [n, d] = time.split('/').map(Number);
    const full = (n * 4) / d;
    let beats = full;
    const b = num(m.beats, NaN);
    if (b > 0 && b < full) beats = b;
    const notes = [];
    for (const x of Array.isArray(m.notes) ? m.notes : []) {
      if (!x) continue;
      const ps = (Array.isArray(x.p) ? x.p : [x.p]).map(parsePitch).filter(Boolean);
      if (!ps.length) continue;
      // 같은 음 중복 제거 후 낮은 음 → 높은 음 정렬
      const uniq = [...new Map(ps.map(p => [p.midi + ':' + p.d, p])).values()].sort((a, c) => a.d - c.d || a.alter - c.alter);
      const s = Math.max(0, num(x.s, 0));
      const dur = Math.min(16, Math.max(0.0625, num(x.d, 1)));
      const f = x.f == null ? '' : String(x.f).replace(/[^0-9,\s-]/g, '').trim().slice(0, 12);
      notes.push({ h: x.h === 'L' ? 'L' : 'R', s, d: dur, ps: uniq, f });
    }
    notes.sort((a, c) => a.s - c.s || (a.h < c.h ? -1 : 1));
    sc.measures.push({ time, beats, full, notes });
  }
  if (!sc.measures.length) throw new Error('마디를 하나도 찾지 못했어요.');
  let t = 0;
  sc.measures.forEach((m, i) => {
    m.i = i; m.start = t; t += m.beats;
    m.notes.forEach((n, j) => { n.id = `${i}-${j}`; n.m = i; });
  });
  sc.total = t;
  return sc;
}

export function toRaw(sc) {
  return {
    title: sc.title, fifths: sc.fifths, bpm: sc.bpm,
    measures: sc.measures.map(m => {
      const o = { time: m.time, notes: m.notes.map(n => { const x = { h: n.h, s: n.s, d: n.d, p: n.ps.map(enName) }; if (n.f) x.f = n.f; return x; }) };
      if (m.beats !== m.full) o.beats = m.beats;
      return o;
    })
  };
}

// 재생용 이벤트(화음은 음마다 하나씩). t = 곡 전체 기준 박 위치(4분음표 단위)
export function events(sc) {
  const ev = [];
  for (const m of sc.measures) for (const n of m.notes) for (const p of n.ps)
    ev.push({ t: m.start + n.s, d: n.d, midi: p.midi, h: n.h, id: n.id, m: m.i });
  ev.sort((a, b) => a.t - b.t || a.midi - b.midi);
  return ev;
}

export function measureAt(sc, beat) {
  const ms = sc.measures;
  let lo = 0, hi = ms.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ms[mid].start <= beat + 1e-9) lo = mid; else hi = mid - 1; }
  return lo;
}

export function midiRange(sc) {
  let lo = 127, hi = 0;
  for (const m of sc.measures) for (const n of m.notes) for (const p of n.ps) { lo = Math.min(lo, p.midi); hi = Math.max(hi, p.midi); }
  if (lo > hi) { lo = 48; hi = 83; }
  return [lo, hi];
}
