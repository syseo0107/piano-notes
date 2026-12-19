// 큰보표(높은음자리표 + 낮은음자리표) SVG 렌더러.
// 음표마다 data-id를 달아 재생 하이라이트·건반·편집이 같은 id로 연결된다.
import { koName, enName, keyAlters, displayAcc, KEY_POS_SHARP, KEY_POS_FLAT } from './pitch.js';

const DUR = [[4, 'w', 0], [3, 'h', 1], [2, 'h', 0], [1.5, 'q', 1], [1, 'q', 0], [0.75, 'e', 1], [0.5, 'e', 0], [0.375, 's', 1], [0.25, 's', 0], [0.125, 't', 0]];
export function durShape(d) { let b = DUR[0]; for (const x of DUR) if (Math.abs(x[0] - d) < Math.abs(b[0] - d)) b = x; return b; }
const FLAGS = { e: 1, s: 2, t: 3 };
const r1 = v => Math.round(v * 10) / 10;

// 높은음자리표: 맨 윗줄 F5(d=38) 기준, 낮은음자리표: 맨 윗줄 A3(d=26) 기준
const yRel = (clef, d, S) => ((clef === 'R' ? 38 : 26) - d) * S / 2;
const MID = { R: 34, L: 22 }, BOT = { R: 30, L: 18 };

function stemUp(n) { const avg = n.ps.reduce((a, p) => a + p.d, 0) / n.ps.length; return avg < MID[n.h]; }
function extent(n, S) { // 음표가 차지하는 세로 범위(보표 맨 윗줄 기준)
  const ys = n.ps.map(p => yRel(n.h, p.d, S));
  let top = Math.min(...ys) - S * 0.6, bot = Math.max(...ys) + S * 0.6;
  if (durShape(n.d)[1] !== 'w') { if (stemUp(n)) top = Math.min(top, Math.max(...ys) - S * 3.6); else bot = Math.max(bot, Math.min(...ys) + S * 3.6); }
  return [top, bot];
}

export function render(svg, sc, o) {
  const S = 10 * o.zoom, W = Math.max(300, o.width), pad = S * 1.2;
  const lab = o.labels;
  const lineH = lab === 'off' ? 0 : lab === 'both' ? S * 2.7 : S * 1.9;
  const keyA = keyAlters(sc.fifths), nK = Math.abs(sc.fifths);
  const lead = S * 4.4 + nK * S * 1.05 + S * 0.6;
  const vis = h => o.hand === 'B' || o.hand === h;

  // 1) 마디 너비: 소리 나는 시점(onset) 수에 비례
  const per = lab === 'off' ? 3.2 : lab === 'both' ? 4.6 : 3.9;
  const widths = sc.measures.map((m, i) => {
    const on = new Set(m.notes.map(n => n.s)).size;
    const tc = i === 0 || m.time !== sc.measures[i - 1].time;
    m._tc = tc;
    return Math.max(S * 9, on * per * S + S * 3) + (tc ? S * 2.8 : 0);
  });

  // 2) 줄(시스템) 나누기
  const avail = W - pad * 2 - lead, systems = [];
  let cur = null;
  widths.forEach((w, i) => {
    if (!cur || (cur.used + w > avail && cur.ms.length)) { cur = { ms: [], used: 0 }; systems.push(cur); }
    cur.ms.push(i); cur.used += w;
  });

  const parts = [], geoM = [], geoS = [];
  let y = S * 1.5;
  systems.forEach((sys, si) => {
    const last = si === systems.length - 1;
    const k = last && sys.used < avail * 0.7 ? 1 : avail / sys.used;
    const notesOf = h => sys.ms.flatMap(i => sc.measures[i].notes.filter(n => n.h === h));
    const R = notesOf('R'), L = notesOf('L');
    // 세로 배치 계산
    let rTop = 0, rBot = S * 4, lTop = 0, lBot = S * 4;
    for (const n of R) { const [t, b] = extent(n, S); rTop = Math.min(rTop, t); rBot = Math.max(rBot, b); }
    for (const n of L) { const [t, b] = extent(n, S); lTop = Math.min(lTop, t); lBot = Math.max(lBot, b); }
    const fingR = o.fingers && R.some(n => n.f), fingL = o.fingers && L.some(n => n.f);
    const stackR = lab === 'off' ? 0 : Math.max(0, ...R.filter(n => vis('R')).map(n => n.ps.length));
    const stackL = lab === 'off' ? 0 : Math.max(0, ...L.filter(n => vis('L')).map(n => n.ps.length));
    const fRowR = rTop - S * 0.9;                                    // 오른손 손가락 번호 줄
    const lbR = rTop - (fingR ? S * 2.4 : S * 1.0);                   // 오른손 계이름 맨 아래 줄 기준선
    const blockTop = stackR ? lbR - (stackR - 1) * lineH - (lab === 'both' ? S * 2.9 : lineH * 0.85) : (fingR ? fRowR - S * 1.2 : rTop);
    const tTop = y + (-Math.min(blockTop, -S * 1.6)) + S * 0.4;
    const bTopRel = Math.max(S * 10, rBot + S * 2.2 - lTop);
    const bTop = tTop + bTopRel;
    const fRowL = lBot + S * 1.7;
    const lbL = lBot + (fingL ? S * 3.4 : S * 2.0);                   // 왼손 계이름 첫 줄 기준선
    const blockBot = stackL ? lbL + (stackL - 1) * lineH + (lab === 'both' ? S * 1.2 : S * 0.5) : (fingL ? fRowL + S * 0.5 : lBot);
    const sysBot = bTop + Math.max(S * 4.5, blockBot) + S * 1.2;
    const x0 = pad, xEnd = pad + lead + sys.used * k;
    const top = tTop - S * 0.5, bottom = bTop + S * 4.5;
    geoS.push({ y, h: sysBot - y, tTop, bTop });

    // 마디 배경(하이라이트·클릭 영역)
    let mx = x0 + lead;
    sys.ms.forEach(i => { const w = widths[i] * k; geoM[i] = { x: mx, w, sys: si }; parts.push(`<rect class="mbg" id="mb${i}" data-m="${i}" x="${r1(mx)}" y="${r1(top - S)}" width="${r1(w)}" height="${r1(bottom - top + S * 2)}"/>`); mx += w; });

    // 오선, 음자리표, 조표
    for (const [clef, st] of [['R', tTop], ['L', bTop]]) {
      for (let i = 0; i < 5; i++) parts.push(`<line class="sl" x1="${r1(x0)}" x2="${r1(xEnd)}" y1="${r1(st + i * S)}" y2="${r1(st + i * S)}"/>`);
      parts.push(clef === 'R'
        ? `<text class="clef" data-x="${r1(x0 + S * 0.6)}" data-top="${r1(st - S * 1.6)}" data-h="${r1(S * 7.3)}" y="${r1(st + S * 3)}">𝄞</text>`
        : `<text class="clef" data-x="${r1(x0 + S * 0.7)}" data-top="${r1(st - S * 0.05)}" data-h="${r1(S * 3.3)}" y="${r1(st + S * 3)}">𝄢</text>`);
      const pos = sc.fifths > 0 ? KEY_POS_SHARP : KEY_POS_FLAT;
      for (let i = 0; i < nK; i++) {
        const d = pos[i] - (clef === 'L' ? 14 : 0);
        parts.push(`<text class="acc" x="${r1(x0 + S * 4.2 + i * S * 1.05)}" y="${r1(st + yRel(clef, d, S) + S * 0.45)}" font-size="${r1(S * 2.1)}">${sc.fifths > 0 ? '♯' : '♭'}</text>`);
      }
    }
    parts.push(`<line class="bl" x1="${r1(x0)}" x2="${r1(x0)}" y1="${r1(tTop)}" y2="${r1(bTop + S * 4)}"/>`);
    parts.push(`<path class="brace" d="M${r1(x0 - S * 0.4)} ${r1(tTop)} q${r1(-S * 0.9)} ${r1((bTop + S * 4 - tTop) / 4)} 0 ${r1((bTop + S * 4 - tTop) / 2)} q${r1(S * 0.9)} ${r1((bTop + S * 4 - tTop) / 4)} 0 ${r1((bTop + S * 4 - tTop) / 2)}"/>`);

    // 마디별 내용
    sys.ms.forEach(i => {
      const m = sc.measures[i], g = geoM[i];
      let inner0 = g.x + S * 1.8;
      if (m._tc) {
        const [a, b] = m.time.split('/');
        for (const st of [tTop, bTop]) parts.push(`<text class="ts" x="${r1(g.x + S * 1.3)}" y="${r1(st + S * 1.85)}" font-size="${r1(S * 2.4)}">${a}</text><text class="ts" x="${r1(g.x + S * 1.3)}" y="${r1(st + S * 3.85)}" font-size="${r1(S * 2.4)}">${b}</text>`);
        inner0 += S * 2.8;
      }
      const innerW = g.x + g.w - S * 1.4 - inner0;
      const onsets = [...new Set(m.notes.map(n => n.s))].sort((a, b) => a - b);
      const xOf = s => inner0 + innerW * (0.5 * onsets.indexOf(s) / Math.max(1, onsets.length) + 0.5 * s / m.beats);
      if (o.mnum) parts.push(`<text class="mn" x="${r1(g.x + S * 0.3)}" y="${r1(tTop - S * 0.7)}" font-size="${r1(S * 1.15)}">${i + 1}</text>`);
      parts.push(`<line class="bl" x1="${r1(g.x + g.w)}" x2="${r1(g.x + g.w)}" y1="${r1(tTop)}" y2="${r1(bTop + S * 4)}"/>`);
      if (i === sc.measures.length - 1) parts.push(`<rect class="fin" x="${r1(g.x + g.w - S * 0.55)}" y="${r1(tTop)}" width="${r1(S * 0.55)}" height="${r1(bTop + S * 4 - tTop)}"/>`);
      const accState = { R: new Map(), L: new Map() };
      for (const n of m.notes) {
        const x = xOf(n.s), st = n.h === 'R' ? tTop : bTop;
        parts.push(drawNote(n, x, st, S, keyA, accState[n.h], vis(n.h)));
        if (vis(n.h)) {
          if (o.fingers && n.f) parts.push(`<text class="fg h${n.h}" x="${r1(x)}" y="${r1(n.h === 'R' ? tTop + fRowR : bTop + fRowL)}" font-size="${r1(S * 1.25)}" data-id="${n.id}">${n.f}</text>`);
          if (lab !== 'off') parts.push(drawLabels(n, x, n.h === 'R' ? tTop + lbR : bTop + lbL, S, lineH, lab));
        }
      }
    });
    y = sysBot + S * 1.2;
  });

  svg.setAttribute('viewBox', `0 0 ${W} ${r1(y)}`);
  svg.setAttribute('width', W); svg.setAttribute('height', r1(y));
  svg.innerHTML = parts.join('');
  fitClefs(svg);
  const els = new Map();
  svg.querySelectorAll('[data-id]').forEach(e => { const id = e.dataset.id; if (!els.has(id)) els.set(id, []); els.get(id).push(e); });
  return { meas: geoM, systems: geoS, els, height: y };
}

function drawNote(n, x, st, S, keyA, accState, visible) {
  const [, shape, dot] = durShape(n.d);
  const hollow = shape === 'w' || shape === 'h', up = stemUp(n);
  const rx = S * 0.64, ry = S * 0.47, out = [];
  let prevD = null, prevOff = 0, accN = 0;
  const heads = n.ps.map((p, k) => ({ p, k })).sort((a, b) => a.p.d - b.p.d);
  for (const { p, k } of heads) {
    const yy = st + yRel(n.h, p.d, S);
    let off = 0;
    if (prevD !== null && p.d - prevD === 1 && prevOff === 0) off = up ? rx * 2 - 1 : -(rx * 2 - 1);
    prevD = p.d; prevOff = off;
    const cx = x + off;
    // 덧줄
    const b = BOT[n.h];
    for (let l = b - 2; l >= p.d; l -= 2) out.push(`<line class="led" x1="${r1(x - S * 1.1)}" x2="${r1(x + S * 1.1 + Math.abs(off))}" y1="${r1(st + yRel(n.h, l, S))}" y2="${r1(st + yRel(n.h, l, S))}"/>`);
    for (let l = b + 10; l <= p.d; l += 2) out.push(`<line class="led" x1="${r1(x - S * 1.1)}" x2="${r1(x + S * 1.1 + Math.abs(off))}" y1="${r1(st + yRel(n.h, l, S))}" y2="${r1(st + yRel(n.h, l, S))}"/>`);
    const acc = displayAcc(p, accState, keyA);
    if (acc) { out.push(`<text class="acc ac" x="${r1(x - S * 1.9 - (accN % 2) * S * 1.1)}" y="${r1(yy + S * 0.45)}" font-size="${r1(S * 2.1)}">${acc}</text>`); accN++; }
    out.push(`<ellipse class="nh${hollow ? ' ho' : ''}" data-k="${k}" cx="${r1(cx)}" cy="${r1(yy)}" rx="${r1(rx)}" ry="${r1(ry)}" transform="rotate(-20 ${r1(cx)} ${r1(yy)})"/>`);
    if (dot) { const onLine = (p.d - b) % 2 === 0; out.push(`<circle class="dt" cx="${r1(x + rx + S * 0.75 + Math.max(0, off))}" cy="${r1(yy - (onLine ? S / 2 : 0))}" r="${r1(S * 0.22)}"/>`); }
  }
  if (shape !== 'w') {
    const ys = n.ps.map(p => st + yRel(n.h, p.d, S));
    const sx = up ? x + rx - 0.6 : x - rx + 0.6;
    const y1 = up ? Math.max(...ys) : Math.min(...ys);
    const y2 = up ? Math.min(...ys) - S * 3.4 : Math.max(...ys) + S * 3.4;
    out.push(`<line class="stem" x1="${r1(sx)}" x2="${r1(sx)}" y1="${r1(y1)}" y2="${r1(y2)}"/>`);
    const fl = FLAGS[shape] || 0, sgn = up ? 1 : -1;
    for (let i = 0; i < fl; i++) {
      const fy = y2 + sgn * i * S * 0.85;
      out.push(`<path class="flag" d="M${r1(sx)} ${r1(fy)} c${r1(S * 0.2)} ${r1(sgn * S * 0.9)} ${r1(S * 1.3)} ${r1(sgn * S * 1.1)} ${r1(S * 0.9)} ${r1(sgn * S * 2.4)}"/>`);
    }
  }
  return `<g class="nt h${n.h}${visible ? '' : ' dim'}" data-id="${n.id}">${out.join('')}</g>`;
}

function drawLabels(n, x, base, S, lineH, mode) {
  const ps = [...n.ps].sort((a, b) => b.d - a.d || b.alter - a.alter);
  const out = [], up = n.h === 'R';
  ps.forEach((p, j) => {
    // 오른손: 위로 쌓고(높은 음이 위), 왼손: 아래로 쌓는다
    const yy = up ? base - (ps.length - 1 - j) * lineH : base + j * lineH;
    const ko = koName(p), alt = p.alter !== 0;
    const fs = S * 1.45, w = fs * (ko.length > 1 ? 1.75 : 1.15) + S * 0.5;
    if (alt) out.push(`<rect class="bd h${n.h}" x="${r1(x - w / 2)}" y="${r1(yy - fs * 0.95)}" width="${r1(w)}" height="${r1(fs * 1.25)}" rx="${r1(fs * 0.4)}"/>`);
    out.push(`<text class="lb h${n.h}${alt ? ' alt' : ''}" x="${r1(x)}" y="${r1(yy)}" font-size="${r1(fs)}">${mode === 'en' ? enName(p) : ko}</text>`);
    // 오른손은 음명을 계이름 위에, 왼손은 아래에 둬서 손가락 번호 줄과 겹치지 않게 한다
    if (mode === 'both') out.push(`<text class="en" x="${r1(x)}" y="${r1(up ? yy - fs * 1.05 : yy + S * 1.15)}" font-size="${r1(S * 1.0)}">${enName(p)}</text>`);
  });
  return `<g class="lbg" data-id="${n.id}">${out.join('')}</g>`;
}

// 음자리표 글리프는 글꼴마다 크기가 달라 실제 잉크 크기를 재서 맞춘다
const cv = document.createElement('canvas').getContext('2d');
export function fitClefs(svg) {
  for (const t of svg.querySelectorAll('.clef')) {
    cv.font = '100px "Noto Music","Apple Symbols","Segoe UI Symbol",serif';
    const m = cv.measureText(t.textContent), a = m.actualBoundingBoxAscent, d = m.actualBoundingBoxDescent;
    if (!(a + d)) continue;
    const k = +t.dataset.h / (a + d);
    t.setAttribute('font-size', r1(100 * k));
    t.setAttribute('y', r1(+t.dataset.top + a * k));
    t.setAttribute('x', r1(+t.dataset.x + m.actualBoundingBoxLeft * k));
  }
}
