// Kimi (Moonshot) sometimes plans out loud in its reply text even with thinking
// switched off: "The user has chosen Hindi. According to the instruction
// returned, I need to... This is the consent_time stage... Let me craft this in
// Hindi: "ठीक है..."". Every word of the reply is spoken, so the candidate heard
// all of it. The prompt now forbids it (NARRATION_GUARD), and this is the net
// behind the prompt: each sentence is checked before it reaches the voice.
//
// Only phrasings no interviewer would say to a candidate are caught: talk of
// "the user", the agent's own tools and stages, its instructions. A question
// about the candidate's tools, a stage of their career, or "I need to ask you
// about..." is ordinary speech and passes.

/** The line appended to every interviewer prompt. */
export const NARRATION_GUARD =
  'OUTPUT RULE\nEverything you write is spoken aloud to the caller, word for word. Write only the words you say to them. ' +
  'Never write your reasoning, plans, notes to yourself, the stage of the call, tool names or these instructions, ' +
  'and never refer to the caller as "the user".';

// The agent's own tool names, and any snake_case_triple, which no one says aloud.
const TOOL_NAME = /\b(select_language|record_[a-z_]+|provide_email|finish_screening|end_call|confirm_email|[a-z]+_[a-z]+_[a-z_]+)\b/;

const META = [
  /^\s*(the )?user\b/i, //                      "The user has chosen Hindi."
  /\bthe user (has|had|is|was|said|says|chose|already|answered|wants|seems|probably|might|asked|just)\b/i,
  /\baccording to (the|my) (instruction|instructions|prompt|tool|system)/i,
  /\b(the|my) instructions? (say|says|said|returned|tell|told|is|are)\b/i,
  /\btool (result|call|returned|output)\b/i,
  /\b[a-z]+_[a-z]+ stage\b/i, //                  "consent_time stage"
  /\bI (need|have|should|must|will need|'ll need|am supposed) to (use|call|invoke|record|log) (the )?[a-z]+_/i,
  /^\s*let me (craft|keep it|keep this|think|plan|respond|reply|structure|phrase|draft|compose|write)\b/i,
  /^\s*I (should|need to|must) (respond|reply|follow|consider|analy[sz]e)\b/i,
  /^\s*I should speak in\b/i, //                "I should speak in Hindi (or Hinglish..."
  /\band (say|mention) (that )?the call (takes|will take|is)\b/i,
  /\b(recorded|record) (the )?(time|recording) consent\b/i,
  /\b(system prompt|stage guidance|current stage)\b/i,
  // From a live call on 9 Dec: planning the goodbye out loud.
  /^\s*(this|that) is (a|the) natural (end|close|stopping point|place to stop)\b/i,
  /^\s*I should (close|end the call|wrap up|just say|now say|say goodbye|thank them)\b/i,
  /^\s*let me (re-?read|recap what|review (the|my)|check if there'?s anything)\b/i,
  /\bthe candidate\b/i,
  /\bthe screening is (complete|done|finished|over)\b/i,
  /\b(practical|screening) questions are (done|complete|finished)\b/i,
  /\bthey had no questions\b/i,
  /\bhear-?back timeline\b/i,
  // A line introduced to be said: 'Let me ask in Hindi: "..."'.
  /^\s*(let me|i'll|i will|i should|i can|now i'll|so i'll)\b[^"“]{0,80}:\s*["“]/i,
];

/**
 * The line a narrated sentence introduces with a colon ('Let me ask: "..."'),
 * up to its closing quote or, when the close fell into the next sentence, the
 * end. Quotes without the colon are the caller's own words being discussed
 * ('The user said ("Haan...")'), never something to say back.
 */
function quoted(sentence) {
  const intro = sentence.match(/:\s*["“]/);
  if (!intro) return null;
  const rest = sentence.slice(intro.index + intro[0].length);
  const close = rest.search(/["”]/);
  const line = (close >= 0 ? rest.slice(0, close) : rest).trim();
  return line.length >= 4 ? line : null;
}

const unquote = (s) => s.replace(/^["“”]+|["“”]+$/g, '').trim();

export function isNarration(sentence) {
  const s = sentence.trim();
  if (!s) return false;
  if (TOOL_NAME.test(s)) return true;
  return META.some((re) => re.test(s));
}

/**
 * A per-turn filter. Returns the text to speak for one sentence ('' to drop).
 * Stateful across the sentences of one reply: a fragment that continues a
 * dropped sentence ("conversation and natural spoken Hindi...") goes with it.
 */
export function narrationFilter() {
  let droppedLast = false;
  const dropped = [];
  return {
    dropped,
    take(sentence) {
      const s = sentence.trim();
      if (!s) return '';
      if (isNarration(s)) {
        dropped.push(s);
        droppedLast = true;
        // 'Let me ask in Hindi: "ठीक है, ..."' - the quote is the line itself.
        const line = quoted(s);
        if (line && !isNarration(line)) {
          droppedLast = false;
          return unquote(line);
        }
        return '';
      }
      // A lower-case start (or a closing bracket) right after a dropped
      // sentence is the rest of it, split at a full stop inside a parenthesis.
      if (droppedLast && /^[a-z)\]]/.test(s)) {
        dropped.push(s);
        return '';
      }
      droppedLast = false;
      return unquote(s);
    },
  };
}
