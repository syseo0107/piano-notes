// 재생 엔진. 오디오 시계(AudioContext.currentTime)를 기준으로 150ms 앞까지 미리 예약하는
// look-ahead 스케줄러라서 setInterval 지연이 쌓여도 박이 밀리지 않는다.
// 박자표가 바뀌어도 위치는 '곡 전체 박(4분음표 단위)'으로만 계산하므로 드리프트가 없다.
import { ctx, out, piano, click } from './audio.js';
import { events, measureAt } from './model.js';

const AHEAD = 0.15;

export class Player {
  constructor() {
    this.playing = false; this.bpm = 80; this.speed = 1;
    this.metro = false; this.countIn = true; this.hand = 'B'; this.otherSound = true;
    this.loop = null; // {a, b} 마디 번호(0부터, 포함)
    this.onEnd = null;
  }
  load(sc) { this.stop(); this.sc = sc; this.ev = events(sc); }
  spb() { return 60 / (this.bpm * this.speed); }
  measureAt(b) { return measureAt(this.sc, b); }
  unit(m) { return 4 / +m.time.split('/')[1]; } // 메트로놈 한 번 = 박자표 아래 숫자 한 박

  vel(e) {
    if (this.hand === 'B' || e.h === this.hand) return 0.8;
    return this.otherSound ? 0.28 : 0;
  }
  range() {
    const ms = this.sc.measures;
    if (this.loop) return [ms[this.loop.a].start, ms[this.loop.b].start + ms[this.loop.b].beats];
    return [0, this.sc.total];
  }
  lower(b) { // b 이상인 첫 이벤트 인덱스
    let lo = 0, hi = this.ev.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.ev[m].t < b - 1e-9) lo = m + 1; else hi = m; }
    return lo;
  }
  timeOf(b) { return this.seg.ctx + (b - this.seg.beat) * this.spb(); }
  beatNow() {
    if (!this.seg) return 0;
    const t = ctx().currentTime;
    const s = t < this.seg.ctx && this.prev ? this.prev : this.seg;
    return s.beat + (t - s.ctx) / this.spb();
  }
  countingIn() { return this.playing && !this.prev && ctx().currentTime < this.seg.ctx; }

  play(from) {
    this.stop();
    const a = ctx();
    this.bus = a.createGain(); this.bus.connect(out());
    const [lo, hi] = this.range();
    if (from < lo - 1e-9 || from >= hi - 1e-9) from = lo;
    let t0 = a.currentTime + 0.08;
    if (this.countIn) {
      const m = this.sc.measures[this.measureAt(from)], u = this.unit(m), n = Math.max(1, Math.round(m.full / u));
      for (let i = 0; i < n; i++) click(t0 + i * u * this.spb(), i === 0, this.bus);
      this.countBeats = { n, u, start: t0 };
      t0 += n * u * this.spb();
    } else this.countBeats = null;
    this.seg = { ctx: t0, beat: from }; this.prev = null;
    this.sched = from; this.idx = this.lower(from); this.nextClick = this.clickFrom(from);
    this.stopAt = null; this.playing = true;
    this.timer = setInterval(() => this.tick(), 25);
    this.tick();
  }
  clickFrom(b) {
    const ms = this.sc.measures, m = ms[this.measureAt(b)], u = this.unit(m);
    const c = m.start + Math.ceil((b - m.start - 1e-6) / u) * u;
    return c >= m.start + m.beats - 1e-6 ? (ms[m.i + 1] ? ms[m.i + 1].start : Infinity) : c;
  }
  tick() {
    if (!this.playing) return;
    const a = ctx(), horizon = a.currentTime + AHEAD;
    for (let guard = 0; guard < 4; guard++) {
      const [lo, end] = this.range();
      const hb = this.seg.beat + (horizon - this.seg.ctx) / this.spb();
      const lim = Math.min(hb, end);
      while (this.idx < this.ev.length && this.ev[this.idx].t < lim - 1e-9) {
        const e = this.ev[this.idx++];
        if (e.t < this.sched - 1e-9) continue;
        piano(e.midi, this.timeOf(e.t), e.d * this.spb(), this.vel(e), this.bus);
      }
      if (this.metro) {
        while (this.nextClick < lim - 1e-9) {
          const m = this.sc.measures[this.measureAt(this.nextClick)];
          click(this.timeOf(this.nextClick), Math.abs(this.nextClick - m.start) < 1e-6, this.bus);
          const n = this.nextClick + this.unit(m);
          this.nextClick = n >= m.start + m.beats - 1e-6 ? (this.sc.measures[m.i + 1]?.start ?? Infinity) : n;
        }
      } else this.nextClick = this.clickFrom(lim);
      this.sched = Math.max(this.sched, lim);
      if (hb < end) break;
      const endTime = this.timeOf(end);
      if (this.loop) { // 반복 구간: 끝 시각에 맞춰 새 구간을 이어 붙인다
        this.prev = this.seg; this.seg = { ctx: endTime, beat: lo };
        this.sched = lo; this.idx = this.lower(lo); this.nextClick = this.clickFrom(lo);
        continue;
      }
      this.stopAt = endTime;
      break;
    }
    if (this.stopAt && a.currentTime >= this.stopAt + 0.05) { this.stop(); this.onEnd?.(); }
  }
  // 템포를 바꿔도 현재 위치에서 이어지도록 기준점을 다시 잡는다
  rebase() {
    if (!this.playing || this.countingIn()) return;
    const b = this.beatNow();
    this.seg = { ctx: ctx().currentTime, beat: b }; this.prev = null;
    this.stopAt = null;
  }
  stop() {
    clearInterval(this.timer); this.timer = null;
    this.playing = false;
    if (this.bus) {
      const g = this.bus, a = ctx();
      g.gain.setTargetAtTime(0, a.currentTime, 0.03);
      setTimeout(() => { try { g.disconnect(); } catch (e) {} }, 300);
      this.bus = null;
    }
  }
  // 현재 울리는 음(화음 포함 전부)
  activeAt(b) {
    const res = [];
    for (let i = this.lower(b - 16); i < this.ev.length && this.ev[i].t <= b + 1e-9; i++) {
      const e = this.ev[i];
      if (b < e.t + e.d - 1e-9) res.push(e);
    }
    return res;
  }
}
