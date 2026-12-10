// What the candidate says over Pratibha, and answers that trail off.
//
// From a live demo call (10 Dec): a "Yeah." said while she was mid-reply was
// queued and answered as a turn of its own after she finished, so she asked
// the question she had just asked a second time. And an answer that paused on
// "...and uh" was taken as finished: she said "Got it." over the rest of it.

const BACKCHANNEL_WORDS = new Set([
  'yeah', 'yes', 'yep', 'ya', 'yah', 'yup', 'ok', 'okay', 'okk', 'hmm', 'hm', 'hmmm', 'mm', 'mhm', 'mmhmm',
  'uh', 'huh', 'uhhuh', 'right', 'sure', 'alright', 'fine', 'correct', 'true', 'got', 'it', 'i', 'see',
  'haan', 'han', 'ha', 'haa', 'ji', 'jee', 'accha', 'achha', 'acha', 'theek', 'thik', 'hai', 'sahi',
  'हाँ', 'हां', 'जी', 'अच्छा', 'ठीक', 'है', 'हम्म', 'सही',
]);

const words = (text) =>
  String(text ?? '')
    .toLowerCase()
    .replace(/[-–—]/g, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

/** "Yeah.", "Okay okay", "haan ji", "हाँ जी": a listening noise, not an answer. */
export function isBackchannel(text) {
  const w = words(text);
  return w.length > 0 && w.length <= 3 && w.every((x) => BACKCHANNEL_WORDS.has(x));
}

export function wordCount(text) {
  return words(text).length;
}

// An answer that stops on a joining word or a filler is a pause, not the end.
const TRAILING = /(?:^|[\s,])(and|so|but|or|because|like|uh+|um+|umm+|er+|then|also|which|that|the|to|of|with|for|in|is|was|we|i|matlab|aur|toh|ki|ke|ka|par|लेकिन|और|तो|कि)[\s,.…-]*$/i;

/** Whether this final transcript sounds cut off mid-thought. A question never is. */
export function soundsUnfinished(text) {
  const t = String(text ?? '').trim();
  if (!t || /[?？]$/.test(t)) return false;
  return /(,|\.\.\.|…)$/.test(t) || TRAILING.test(t);
}
