// Yes and no, as candidates say them on the consent questions: English, Hindi
// in Devanagari (how the recogniser writes Hindi) and romanised Hinglish.
//
// Used to move the call through its two consent steps when the model answers
// the candidate without calling the consent tools, which kimi-k2.6 did on a
// live call: it took "bilkul theek hai" as its cue to start interviewing,
// never asked to record, and the whole interview ran with the call still at
// "is now a good time?" (so no report). A reply that is neither clearly yes
// nor clearly no is left to the model as before.

// JavaScript's \b does not see Devanagari as word characters, so a Hindi word
// is matched only when no Devanagari letter or sign touches it on either side
// ("हाँ" must not match inside "यहाँ").
const deva = (words) => new RegExp(`(?<![\\u0900-\\u097F])(${words.join('|')})(?![\\u0900-\\u097F])`);

// Yeses built from a "no" word: they must win over the refusal check.
const YES_IDIOMS = [
  /\b(no problem|no problems|no issue|no issues|no worries|not at all|i don'?t mind|don'?t mind|why not)\b/i,
  /\b(koi baat nahi|koi baat nahin|koi dikkat nahi|koi problem nahi|koi issue nahi|dikkat nahi)\b/i,
  deva(['कोई बात नहीं', 'कोई दिक्कत नहीं', 'कोई प्रॉब्लम नहीं', 'कोई परेशानी नहीं']),
];

const YES = [
  /\b(yes|yeah|yep|yup|sure|ok|okay|fine|alright|go ahead|of course|absolutely|definitely|please do|no problem|carry on)\b/i,
  /\b(haan|haa|han|ha ji|haanji|haan ji|ji haan|ji|bilkul|theek hai|thik hai|theek|thik|chalega|chalo|kar sakte hain|kijiye|kariye)\b/i,
  deva(['हाँ', 'हां', 'जी', 'बिल्कुल', 'बिलकुल', 'ठीक है', 'ठीक', 'चलेगा', 'चलिए', 'ओके', 'यस', 'श्योर', 'कीजिए', 'करिए']),
];

const NO = [
  /\b(no|nope|nah|not now|not really|don'?t|do not|later|busy|another time|not a good time|call back|can'?t|cannot)\b/i,
  /\b(nahi|nahin|nahi ji|mat|baad mein|baad me|abhi nahi|busy hoon|time nahi)\b/i,
  deva(['नहीं', 'नही', 'मत', 'बाद में', 'अभी नहीं', 'व्यस्त']),
];

const clean = (text) => String(text ?? '').replace(/[।.!?,]+/g, ' ').replace(/\s+/g, ' ').trim();

const idiomatic = (t) => YES_IDIOMS.some((re) => re.test(t));

/** A clear no: any refusal word wins, since "haan, but not now" is a no. */
export function isNegative(text) {
  const t = clean(text);
  if (!t) return false;
  // "No problem", "koi baat nahi": the no-word is part of a yes. Take it out
  // and judge what is left, so "no problem, but not now" is still a no.
  const rest = YES_IDIOMS.reduce((acc, re) => acc.replace(new RegExp(re.source, 'gi'), ' '), t);
  return NO.some((re) => re.test(rest));
}

/** A clear yes, with no refusal anywhere in it. */
export function isAffirmative(text) {
  const t = clean(text);
  if (!t || isNegative(t)) return false;
  return idiomatic(t) || YES.some((re) => re.test(t));
}
