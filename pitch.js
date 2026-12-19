// 음높이 유틸리티: 철자(이명동음)를 보존한 채 계이름·음명·MIDI를 계산한다.
// "C#4"와 "Db4"는 같은 건반(MIDI 61)이지만 계이름은 각각 도♯, 레♭으로 다르게 표기된다.
export const STEPS = 'CDEFGAB';
export const KO = ['도', '레', '미', '파', '솔', '라', '시'];
const SEMI = [0, 2, 4, 5, 7, 9, 11];
const ACC = { '': 0, n: 0, '#': 1, '##': 2, x: 2, b: -1, bb: -2 };

// "F#4", "Bb3", "C4", "En5"(제자리) → {step, alter, oct, d(온음계 위치), midi}
export function parsePitch(s) {
  const m = /^([A-Ga-g])(##|#|x|bb|b|n)?(-?\d)$/.exec(String(s).trim());
  if (!m) return null;
  return mk(STEPS.indexOf(m[1].toUpperCase()), ACC[m[2] || ''], +m[3]);
}
export function mk(step, alter, oct) {
  while (step < 0) { step += 7; oct--; }
  while (step > 6) { step -= 7; oct++; }
  alter = Math.max(-2, Math.min(2, alter | 0));
  return { step, alter, oct, d: oct * 7 + step, midi: (oct + 1) * 12 + SEMI[step] + alter };
}

const SIGN = { 1: '♯', 2: '𝄪', '-1': '♭', '-2': '𝄫' };
const ASCII = { 1: '#', 2: '##', '-1': 'b', '-2': 'bb' };
export const accSign = a => SIGN[a] || '';
export const koName = p => KO[p.step] + accSign(p.alter);
export const enName = p => STEPS[p.step] + (ASCII[p.alter] || '') + p.oct;

// 조표: fifths > 0 이면 ♯ 개수, < 0 이면 ♭ 개수. 반환값은 음이름(step)별 기본 변화량.
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3];  // B E A D G C F
export function keyAlters(fifths) {
  const a = [0, 0, 0, 0, 0, 0, 0];
  const n = Math.min(7, Math.abs(fifths | 0));
  for (let i = 0; i < n; i++) a[(fifths > 0 ? SHARP_ORDER : FLAT_ORDER)[i]] = fifths > 0 ? 1 : -1;
  return a;
}
// 오선 위 조표 표시 위치(높은음자리표 기준 d). 낮은음자리표는 14를 뺀다.
export const KEY_POS_SHARP = [38, 35, 39, 36, 33, 37, 34];
export const KEY_POS_FLAT = [34, 37, 33, 36, 32, 35, 31];

// 마디 안에서 임시표를 표시해야 하는지 판단한다. state: Map(d → 현재 유효한 변화량)
export function displayAcc(p, state, keyA) {
  const cur = state.has(p.d) ? state.get(p.d) : keyA[p.step];
  if (cur === p.alter) return '';
  state.set(p.d, p.alter);
  return p.alter === 0 ? '♮' : accSign(p.alter);
}

// 건반 → 음 철자. 조표가 ♭ 계열이면 검은 건반을 ♭으로, 아니면 ♯으로 읽는다.
export function spellMidi(midi, fifths = 0) {
  const pc = ((midi % 12) + 12) % 12, oct = Math.floor(midi / 12) - 1;
  const w = SEMI.indexOf(pc);
  if (w >= 0) {
    // 조표에 포함된 흰 건반 이명(E#, B# 등)은 쓰지 않는다: 흰 건반은 항상 제자리 철자
    return mk(w, 0, oct);
  }
  if (fifths < 0) { const up = SEMI.indexOf(pc + 1); return mk(up, -1, oct); }
  return mk(SEMI.indexOf(pc - 1), 1, oct);
}

export const KEY_NAMES = {
  '-7': 'C♭장조', '-6': 'G♭장조', '-5': 'D♭장조', '-4': 'A♭장조', '-3': 'E♭장조', '-2': 'B♭장조', '-1': 'F장조',
  0: 'C장조 / A단조', 1: 'G장조 / E단조', 2: 'D장조 / B단조', 3: 'A장조', 4: 'E장조', 5: 'B장조', 6: 'F♯장조', 7: 'C♯장조'
};
export function keyHint(fifths) {
  const a = keyAlters(fifths), names = [];
  const order = fifths > 0 ? SHARP_ORDER : FLAT_ORDER;
  for (let i = 0; i < Math.abs(fifths); i++) names.push(KO[order[i]] + accSign(a[order[i]]));
  return names.length ? `조표: ${names.join(' ')} — 따로 표시가 없어도 이 음들은 항상 이렇게 칩니다` : '조표 없음 — 흰 건반 위주';
}
