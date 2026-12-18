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

// Sounds, not words: someone thinking, or noise heard as a syllable.
const FILLER_WORDS = new Set(['uh', 'uhh', 'um', 'umm', 'hmm', 'hm', 'hmmm', 'mm', 'mmm', 'mhm', 'er', 'erm', 'ah', 'aa', 'हम्म', 'अ']);

/** "Hmm", "uh", a lone "I" or "so": they are about to answer, or it was noise. */
export function isFiller(text) {
  const w = words(text);
  if (w.length === 0) return false;
  if (w.every((x) => FILLER_WORDS.has(x))) return true;
  return w.length <= 2 && soundsUnfinished(text);
}

/** "Yes", "Okay", "Sure", "haan ji": an answer to a yes/no question, or a cue that they heard. */
export function isAck(text) {
  return isBackchannel(text) && !isFiller(text);
}

const HELLO_WORDS = new Set(['hello', 'helo', 'hallo', 'hullo', 'hi', 'hey', 'are', 'you', 'there', 'can', 'hear', 'me', 'ma', 'am', 'mam', 'maam', 'sir',
  'हेलो', 'हैलो', 'हलो', 'हेल्लो']);
const HELLO = /^(hello|helo|hallo|hullo|हेलो|हैलो|हलो|हेल्लो)$/;

/** "Hello? Hello hello": they cannot hear her, or think the line went quiet. */
export function isHello(text) {
  const w = words(text);
  return w.length > 0 && w.length <= 6 && w.some((x) => HELLO.test(x)) && w.every((x) => HELLO_WORDS.has(x));
}

/** Words that mean the candidate is really talking over her: enough to stop and listen. */
export function isRealSpeech(text) {
  const w = words(text);
  return w.length > 0 && !isLikelyNoise(text) && !isBackchannel(text) && !isFiller(text);
}

// What the model is told alongside a reply that is not yet an answer. The
// transcript keeps only what was said; these go to the model alone.
export const FILLER_NOTE =
  '[Only a thinking sound was heard, then silence. They are about to answer. Say only a few words, such as "Take your time" or "Please go ahead". Do not repeat the question and do not move on.]';
export const ACK_NOTE =
  '[Only this short reply was heard. If your last question can be answered with yes or no, take it as the answer and carry on. ' +
  'If it needs more than that, say only "Please go ahead" and wait. Do not move on to the next question.]';
export const HELLO_NOTE =
  '[The candidate is saying hello: they may not have heard you, or the line went quiet. Say your last question again, shorter. ' +
  'Do not say the line is bad and do not ask them to call back.]'
