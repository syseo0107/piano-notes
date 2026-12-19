// 악보 사진 → 악보 데이터(JSON). claude.ai에서 열었을 때만 쓸 수 있는 'sample' 기능으로 Claude에게 사진을 읽힌다.
export const samplePromise = (async () => {
  try {
    const s = await window.claude?.use?.('sample');
    if (!s) return null;
    const lim = await s.limits?.().catch(() => null);
    return lim && lim.images === false ? null : s;
  } catch (e) { return null; }
})();

const PROMPT = `You are an expert music engraver doing optical music recognition of a PHOTO of a printed piano score (grand staff: upper staff = right hand, lower staff = left hand). The photo may be tilted, curved or unevenly lit; read carefully.

Transcribe EVERY measure on the page, system by system from top to bottom, left to right. Return ONLY a JSON object, no prose:
{"title": string or null,
 "fifths": integer key signature (+1 per sharp, -1 per flat),
 "measures": [ {"time": "4/4", "beats": number (only for an incomplete pickup measure: its real length in quarter notes),
   "notes": [ {"h": "R" or "L", "s": onset from the start of the measure in quarter notes, "d": duration in quarter notes (eighth = 0.5, dotted quarter = 1.5, sixteenth = 0.25), "p": ["G4", "B4"], "f": "1" } ] } ] }

Rules:
- "h": "R" for notes on the upper staff, "L" for notes on the lower staff (by staff, not by stem).
- "p": the pitch that is actually PLAYED, with octave (middle C = C4). Apply the key signature (e.g. with one sharp every F is "F#") and any accidental earlier in the same measure on the same line/space. Use "#", "b", "##", "bb"; write naturals as plain letters.
- Notes of one hand struck together (a chord, or several voices on one staff starting at the same time with the same length) go in one entry. Different lengths = separate entries.
- Rests are omitted (their time is simply skipped, so "s" values keep the real position). Tied notes are merged into one longer note. Ignore grace notes, dynamics, pedal marks and lyrics.
- "time" is the time signature in force; repeat it on every measure. Keep measures in printed order and do not expand repeats.
- "f": the printed fingering number for that note if there is one, else omit.
- Within each measure the onsets + durations of each hand should add up to the time signature. If a note is unclear, give your best guess; never skip a measure.`;

export async function recognizePage(sample, blob, onProgress, signal) {
  const r = await sample(PROMPT, {
    images: [blob], modelTier: 'complex', cache: false, signal,
    onText: ({ text }) => onProgress?.(text.length)
  });
  return parseJSON(r.text || '');
}

export function parseJSON(t) {
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('사진에서 악보를 읽지 못했어요. 더 밝게, 정면에서, 한 페이지씩 찍은 사진으로 다시 해 보세요.');
  try { return JSON.parse(t.slice(a, b + 1)); }
  catch (e) { throw new Error('인식 결과가 중간에 끊겼어요. 사진을 위·아래 절반씩 나눠 찍어 다시 시도해 보세요.'); }
}

export function errorText(e) {
  if (e?.code === 'not_granted') return 'AI 사용이 허용되지 않았어요. 다시 누르면 허용 창이 뜹니다.';
  if (e?.code === 'rate_limited') return '요청이 많아 잠시 막혔어요. 1~2분 뒤에 다시 시도해 주세요.';
  if (e?.name === 'AbortError') return '읽기를 취소했어요.';
  return e?.message || '알 수 없는 오류가 났어요.';
}

// 큰 사진은 긴 변 2000px JPEG로 줄여 보낸다
export async function downscale(file, max = 2000) {
  let src;
  try { src = await createImageBitmap(file); }
  catch (e) {
    src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('이 사진 형식은 열 수 없어요. JPG나 PNG로 바꿔 주세요. (아이폰 HEIC는 공유 → JPEG로 저장)')); im.src = URL.createObjectURL(file); });
  }
  const w = src.width, h = src.height, k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
  if (!blob) throw new Error('사진을 처리하지 못했어요.');
  return { blob, url: URL.createObjectURL(blob), name: file.name || '사진' };
}
