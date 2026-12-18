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

// Calls run in English, Hindi or Hinglish: Latin or Devanagari letters. On a
// noisy line the recogniser (language "auto") turns hiss into a word of Odia,
// Bengali or Tamil ("ହୁଁ।" on 18 Dec), and she took it as an answer and moved on.
const OTHER_SCRIPT = /[\u0980-\u0DFF\u0600-\u06FF\u0E00-\u0E7F]/u;
// Devanagari letters, not its danda (।), which other Indic scripts use too.
const OUR_SCRIPT = /[A-Za-z\u0900-\u0963\u0966-\u097F]/u;

/** A final transcript that is line noise rather than speech: punctuation only, or a few words in a script the call is not in. */
export function isLikelyNoise(text) {
  const w = words(text);
  if (w.length === 0) return true;
  const t = String(text);
  return w.length <= 4 && OTHER_SCRIPT.test(t) && !OUR_SCRIPT.test(t);
}

/**
 * Not yet an answer: "Sure", "Okay", "Hmm", or a lone "I" / "so" - the sound
 * of someone about to start, or noise heard as a word. On 18 Dec "Sure" to an
 * open question got "I see. Let's move on."
 */
export function isFragment(text) {
  return isBackchannel(text) || (wordCount(text) <= 2 && soundsUnfinished(text));
}

/** What the model is told when only a fragment was heard and then nothing. */
export const FRAGMENT_NOTE =
  '[Only this short reply was heard, then silence. If your last question needs more than a yes or no, it has not been answered yet: ' +
  'invite them to go ahead and take their time, or ask it again in simpler words. Do not move on to the next question.]';
