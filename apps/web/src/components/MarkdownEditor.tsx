"use client";

import { useEffect, useRef, useState } from "react";
import Markdown from "@/components/Markdown";
import { NavIcon } from "@/components/NavIcons";
import { DICTATION_LANGUAGES, useDictation } from "@/lib/useDictation";

const DICT_HINT = "Say “new line”, “bullet point” or “full stop” as you go.";

/**
 * The JD body editor.
 *
 * Markdown with a formatting toolbar rather than a WYSIWYG surface, because
 * `bodyMd` is markdown everywhere else it is used — the careers page renders
 * it, and the screening prompt feeds it to the model as the role definition.
 * Storing HTML here would put every new JD in a different format from every
 * existing one, and the screening prompt would start reading tags as
 * requirements.
 *
 * The toolbar inserts the syntax around the selection, so nobody needs to know
 * markdown to make a heading, and the preview shows what it becomes.
 */
export default function MarkdownEditor({
  value,
  onChange,
  disabled,
  rows = 18,
  label,
  initialPreview = false,
  dictation = false,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  rows?: number;
  label?: string;
  /** Open on the rendered view, for screens where reading comes first. */
  initialPreview?: boolean;
  /** A microphone in the toolbar: speak, and the words land at the caret. */
  dictation?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const [preview, setPreview] = useState(initialPreview);
  // The latest value, for callers that fire between renders (the recogniser).
  const latest = useRef(value);
  latest.current = value;

  /** Wrap the selection, or insert a placeholder when nothing is selected. */
  function wrap(before: string, after = before, placeholder = "text") {
    const el = ref.current;
    if (!el) return;

    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end) || placeholder;
    const next = value.slice(0, start) + before + selected + after + value.slice(end);

    onChange(next);

    // Put the caret back around what was just wrapped, so the selection stays
    // usable instead of collapsing to the end of the document.
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  }

  /** Prefix each selected line, for headings and lists. */
  function prefixLines(prefix: string | ((i: number) => string)) {
    const el = ref.current;
    if (!el) return;

    const start = value.lastIndexOf("\n", el.selectionStart - 1) + 1;
    const end = value.indexOf("\n", el.selectionEnd);
    const stop = end === -1 ? value.length : end;

    const block = value.slice(start, stop) || "text";
    const prefixed = block
      .split("\n")
      .map((line, i) => (typeof prefix === "string" ? prefix : prefix(i)) + line)
      .join("\n");

    onChange(value.slice(0, start) + prefixed + value.slice(stop));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start, start + prefixed.length);
    });
  }

  /**
   * Drop dictated text at the caret (or at the end when the textarea is not
   * mounted), with the spacing and capital a typist would have used.
   */
  function insertSpoken(text: string) {
    const current = latest.current;
    const el = ref.current;
    const start = el ? el.selectionStart : current.length;
    const end = el ? el.selectionEnd : current.length;
    // Spoken punctuation ("full stop" said after a pause) attaches to the word
    // before the caret: drop the space(s) between them and insert there.
    const punctFirst = /^[.,?!:]/.test(text);
    const before = punctFirst ? current.slice(0, start).replace(/[ \t]+$/, "") : current.slice(0, start);
    const after = current.slice(end);

    const capitalise = (s: string) => s.replace(/^(\s*(?:- )?)(\S)/, (_m, lead: string, ch: string) => lead + ch.toUpperCase());
    // A new line or bullet inside the dictation starts a sentence too.
    let piece = text.replace(/(\n+(?:- )?)(\S)/g, (_m, lead: string, ch: string) => lead + ch.toUpperCase());
    const atLineStart = before === "" || /\n\s*$/.test(before);
    const afterSentence = /[.!?]\s*$/.test(before);
    if (atLineStart || afterSentence) piece = capitalise(piece);
    if (!atLineStart && !punctFirst && !/\s$/.test(before) && !/^\n/.test(piece)) piece = ` ${piece}`;
    if (after && !/^\s/.test(after) && !/\n$/.test(piece)) piece = `${piece} `;

    const next = before + piece + after;
    latest.current = next;
    onChange(next);
    const caret = before.length + piece.length;
    requestAnimationFrame(() => {
      const node = ref.current;
      if (!node) return;
      node.setSelectionRange(caret, caret);
      // Chrome does not scroll a textarea for a programmatic edit; re-focusing
      // brings the caret back into view once the words run past the fold.
      if (document.activeElement === node) {
        node.blur();
        node.focus();
      }
    });
  }

  const dict = useDictation(insertSpoken);

  // What a screen reader hears when voice typing turns on, off or fails. It
  // lives in an always-mounted status element (a region inserted together with
  // its text is announced inconsistently, a removed one not at all), and the
  // interim text stays out of it: the browser revises that several times a second.
  const [announce, setAnnounce] = useState("");
  useEffect(() => {
    if (dict.error) setAnnounce(dict.error);
    else if (dict.listening) setAnnounce(`Voice typing on. ${DICT_HINT}`);
    else setAnnounce((prev) => (prev ? "Voice typing off." : ""));
  }, [dict.listening, dict.error]);

  function startDictation() {
    if (!dict.listening && dict.supported) {
      // Speaking is editing: leave the preview before the first word lands, and
      // put the caret where the words will land. A textarea just mounted from
      // the preview starts at the end; one that is already open keeps the
      // caret the recruiter placed.
      const fresh = preview;
      setPreview(false);
      requestAnimationFrame(() => {
        const el = ref.current;
        if (!el) return;
        if (fresh) el.setSelectionRange(el.value.length, el.value.length);
        el.focus(); // focus() is what scrolls the caret into view
      });
    }
    dict.toggle();
  }

  return (
    <div className="md-editor">
      <div className="md-toolbar">
        <button type="button" className="sm ghost" disabled={disabled || preview}
          onClick={() => wrap("**")} title="Bold" aria-label="Bold"><strong>B</strong></button>
        <button type="button" className="sm ghost" disabled={disabled || preview}
          onClick={() => wrap("_")} title="Italic" aria-label="Italic"><em>I</em></button>
        <button type="button" className="sm ghost" disabled={disabled || preview}
          onClick={() => prefixLines("## ")} title="Heading" aria-label="Heading">H</button>
        <button type="button" className="sm ghost" disabled={disabled || preview}
          onClick={() => prefixLines("- ")} title="Bullet list" aria-label="Bullet list">• List</button>
        <button type="button" className="sm ghost" disabled={disabled || preview}
          onClick={() => prefixLines((i) => `${i + 1}. `)} title="Numbered list" aria-label="Numbered list">1. List</button>
        <button type="button" className="sm ghost" disabled={disabled || preview}
          onClick={() => wrap("[", "](https://)", "link text")} title="Link" aria-label="Link">Link</button>

        {dictation && (
          <span className="md-dict">
            <button
              type="button"
              className={`sm ghost md-mic${dict.listening ? " is-on" : ""}`}
              disabled={disabled}
              aria-disabled={!dict.supported || undefined}
              aria-pressed={dict.listening}
              title={
                !dict.supported
                  ? "Dictation needs Chrome, Edge or Safari"
                  : dict.listening
                    ? "Stop dictating"
                    : "Speak, and the words are typed at the cursor"
              }
              onClick={startDictation}
            >
              <NavIcon name="interview" size={14} />
              Dictate
            </button>
            <select
              className="md-dict-lang"
              aria-label="Voice typing language"
              title="Voice typing language"
              value={dict.lang}
              onChange={(e) => dict.setLang(e.target.value)}
              disabled={disabled || !dict.supported || dict.listening}
            >
              {DICTATION_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </span>
        )}

        {/* A toggle rather than a second pane: side by side at this width would
            halve both, and the JD is the widest thing on the page. */}
        <button
          type="button"
          className={preview ? "sm" : "sm ghost"}
          style={{ marginLeft: "auto" }}
          onClick={() => {
            // The rendered view has no caret to dictate into, so switch the
            // microphone off before the textarea unmounts.
            if (!preview && dict.listening) dict.stop();
            setPreview((p) => !p);
          }}
        >
          {preview ? "Edit" : "Preview"}
        </button>
      </div>

      {dictation && (
        <span className="md-dict-sr" role="status">
          {announce}
        </span>
      )}
      {dictation && (dict.listening || dict.error) && (
        <div className={`md-dict-status${dict.error ? " is-error" : ""}`}>
          {dict.error ? (
            <>
              <NavIcon name="alert" size={14} />
              {dict.error}
            </>
          ) : (
            <>
              <span className="md-dict-dot" aria-hidden />
              {dict.interim ? <em>{dict.interim}</em> : <span>Listening. {DICT_HINT}</span>}
            </>
          )}
        </div>
      )}

      {preview ? (
        <div className="md-preview">
          {value.trim() ? <Markdown source={value} /> : <p className="subtle">Nothing to preview yet.</p>}
        </div>
      ) : (
        <textarea
          ref={ref}
          aria-label={label ?? "Job description"}
          value={value}
          rows={rows}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && dict.listening) dict.stop();
          }}
          style={{ fontFamily: "inherit", lineHeight: 1.55 }}
        />
      )}
    </div>
  );
}
