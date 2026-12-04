import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Voice typing on top of the browser's own speech recogniser (Chrome, Edge and
 * Safari ship one; Firefox does not). Nothing is sent to our servers: the
 * browser transcribes and hands back text, which the caller inserts wherever
 * the caret is.
 */

interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: RecognitionAlternative;
}
interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}
interface RecognitionErrorEvent {
  error: string;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** The languages recruiters dictate in. BCP 47 tags the recogniser accepts. */
export const DICTATION_LANGUAGES: Array<{ code: string; label: string }> = [
  { code: "en-IN", label: "English" },
  { code: "hi-IN", label: "हिन्दी" },
];

export const STOPPED_MESSAGE = "Voice typing stopped. Press the microphone to start again.";
export const UNSUPPORTED_MESSAGE =
  "Voice typing is not available in this browser. Open this page in Chrome, Edge or Safari to dictate.";

/**
 * A spoken command as a regex. Boundaries are (^|\s) … (?=\s|$) rather than
 * \b: without the `u` flag \b only knows [A-Za-z0-9_], so \bनई लाइन\b could
 * never match between spaces. The `u` flag is rejected by TypeScript at this
 * project's ES5 target and lookbehind throws at parse time in Safari < 16.4,
 * so a consumed leading space is the portable word boundary for every script.
 */
const cmd = (words: string) => new RegExp(`(^|\\s)(?:${words})(?=\\s|$)`, "gi");

/**
 * Spoken punctuation and structure, so a description can be dictated end to
 * end without touching the keyboard. Matched case-insensitively on the final
 * transcript only, never on the interim text. "period" is deliberately not a
 * command: "notice period" and "probation period" are nouns in most JDs.
 */
const SPOKEN: Array<[RegExp, string]> = [
  [cmd("new paragraph|next paragraph|नया पैराग्राफ|नया पैरा|न्यू पैराग्राफ"), "$1\n\n"],
  [cmd("new line|next line|नई लाइन|नई पंक्ति|न्यू लाइन"), "$1\n"],
  [cmd("bullet point|new bullet|next bullet|bullet|बुलेट पॉइंट|बुलेट"), "$1\n- "],
  [cmd("full stop|पूर्ण विराम|फुल स्टॉप"), "."],
  [cmd("comma|कॉमा|अल्पविराम"), ","],
  [cmd("question mark|प्रश्न चिह्न"), "?"],
  [cmd("exclamation mark|विस्मयादिबोधक चिह्न"), "!"],
  [cmd("colon|कोलन"), ":"],
];

/** A final transcript as text ready to insert: commands applied, spacing tidy. */
export function spokenToText(transcript: string): string {
  let text = ` ${transcript.trim()} `;
  for (const [pattern, replacement] of SPOKEN) text = text.replace(pattern, replacement);
  return text
    .replace(/[ \t]+([.,?!:])/g, "$1") // no space before punctuation
    .replace(/[ \t]*\n[ \t]*/g, "\n") // no stray spaces around breaks
    .replace(/(- [^\n]*)\n{2,}(?=- )/g, "$1\n") // bullets stay one tight list
    .replace(/\n{3,}/g, "\n\n") // never more than one blank line
    .replace(/[ \t]{2,}/g, " ")
    .replace(/^[ \t]+|[ \t]+$/g, "");
}

export function useDictation(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [lang, setLang] = useState(DICTATION_LANGUAGES[0].code);
  // The live instance. Anything an older instance reports after it was
  // stopped or replaced is stale and ignored, so a late "end" from a stopped
  // session can never revive it beside the new one.
  const rec = useRef<Recognition | null>(null);
  // Whether the person wants to keep listening: the recogniser ends itself
  // after a pause, so we start it again until they press stop.
  const wanted = useRef(false);
  // When the current session started and how many sessions in a row died
  // within a second: a recogniser that cannot keep a session open (another tab
  // holds the microphone, the browser keeps ending it) must not restart forever.
  const startedAt = useRef(0);
  const shortEnds = useRef(0);
  const handler = useRef(onText);
  handler.current = onText;

  useEffect(() => {
    setSupported(recognitionCtor() !== null);
  }, []);

  const stop = useCallback(() => {
    wanted.current = false;
    const r = rec.current;
    rec.current = null;
    setListening(false);
    setInterim("");
    r?.stop();
  }, []);

  const start = useCallback(() => {
    if (wanted.current) return; // one session at a time
    const Ctor = recognitionCtor();
    if (!Ctor) {
      setError(UNSUPPORTED_MESSAGE);
      return;
    }
    setError(null);
    const r = new Ctor();
    r.lang = lang;
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;

    const giveUp = (message: string | null) => {
      wanted.current = false;
      rec.current = null;
      setListening(false);
      setInterim("");
      if (message) setError(message);
    };

    r.onresult = (e) => {
      let finalText = "";
      let interimText = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        const transcript = result[0]?.transcript ?? "";
        if (result.isFinal) finalText += transcript;
        else interimText += transcript;
      }
      // Interim text only from the live instance; a last final from a stopped
      // one is still the person's words.
      if (rec.current === r) setInterim(interimText.trim());
      const text = spokenToText(finalText);
      if (text) handler.current(text);
    };
    r.onerror = (e) => {
      if (rec.current !== r) return; // an instance we already stopped or replaced
      if (e.error === "no-speech" || e.error === "aborted") return;
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        giveUp("Microphone access is blocked. Allow it in your browser's site settings, then try again.");
      } else if (e.error === "network") {
        giveUp("Voice typing needs an internet connection.");
      } else if (e.error === "audio-capture") {
        giveUp("No microphone was found.");
      } else {
        giveUp(STOPPED_MESSAGE);
      }
    };
    r.onend = () => {
      if (rec.current !== r) return; // stale end: never revive this instance
      if (!wanted.current) {
        rec.current = null;
        setListening(false);
        setInterim("");
        return;
      }
      shortEnds.current = Date.now() - startedAt.current < 1000 ? shortEnds.current + 1 : 0;
      if (shortEnds.current >= 3) {
        giveUp(STOPPED_MESSAGE);
        return;
      }
      try {
        startedAt.current = Date.now();
        r.start();
      } catch {
        giveUp(STOPPED_MESSAGE);
      }
    };

    rec.current = r;
    wanted.current = true;
    startedAt.current = Date.now();
    shortEnds.current = 0;
    setListening(true);
    try {
      r.start();
    } catch {
      giveUp("Could not start voice typing.");
    }
  }, [lang]);

  // Leaving the page stops the microphone, and nothing the aborted instance
  // reports afterwards is acted on.
  useEffect(
    () => () => {
      wanted.current = false;
      const r = rec.current;
      rec.current = null;
      r?.abort?.();
    },
    []
  );

  const toggle = useCallback(() => {
    if (listening) stop();
    else start();
  }, [listening, start, stop]);

  return { supported, listening, interim, error, lang, setLang, start, stop, toggle };
}
