// Web Audio 합성 피아노. 첫 클릭 이후 AudioContext를 만들고 resume 한다.
let ac = null, master = null;

export function ctx() {
  if (!ac) {
    // 아이폰 무음 스위치가 켜져 있어도 소리가 나도록 오디오 세션을 '재생'으로 지정(사파리 16.4+)
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
    ac = new (window.AudioContext || window.webkitAudioContext)();
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 3;
    const g = ac.createGain(); g.gain.value = 0.9;
    comp.connect(g); g.connect(ac.destination);
    master = comp;
  }
  if (ac.state === 'suspended') ac.resume().catch(() => {});
  return ac;
}
export const out = () => { ctx(); return master; };

// 여러 배음 + 저역통과 필터 감쇠로 피아노에 가까운 소리를 만든다.
export function piano(midi, when, dur, vel = 0.8, dest) {
  if (vel <= 0) return;
  const a = ctx(), t = Math.max(when, a.currentTime);
  const f = 440 * 2 ** ((midi - 69) / 12);
  const decay = Math.max(0.6, 2.6 - (midi - 48) / 28);       // 낮은 음일수록 길게 울림
  const end = t + Math.max(0.25, Math.min(decay, dur + 0.3));
  const g = a.createGain(), lp = a.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(Math.min(14000, f * 10), t);
  lp.frequency.exponentialRampToValueAtTime(Math.max(400, f * 2), t + 0.8);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.32 * vel, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.11 * vel, t + 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  lp.connect(g); g.connect(dest || out());
  const parts = [[1, 1, 'triangle', 0], [1, 0.5, 'sine', 3], [2, 0.32, 'sine', 0], [3, 0.12, 'sine', 0], [4, 0.06, 'sine', 0], [6, 0.025, 'sine', 0]];
  for (const [h, amp, type, cents] of parts) {
    const o = a.createOscillator(), og = a.createGain();
    o.type = type; o.frequency.value = f * h; o.detune.value = cents;
    og.gain.value = amp;
    o.connect(og); og.connect(lp);
    o.start(t); o.stop(end + 0.05);
  }
}

export function click(when, accent, dest) {
  const a = ctx(), t = Math.max(when, a.currentTime);
  const o = a.createOscillator(), g = a.createGain();
  o.type = 'square'; o.frequency.value = accent ? 1760 : 1180;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(accent ? 0.22 : 0.12, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  o.connect(g); g.connect(dest || out());
  o.start(t); o.stop(t + 0.06);
}
