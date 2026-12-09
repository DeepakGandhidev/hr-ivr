import { describe, expect, it } from 'vitest';
import { isNarration, narrationFilter } from '../src/utils/narration.js';
import { splitSentences } from '../src/utils/speech.js';

// Verbatim from a live call on kimi-k2.6 (18 Nov 2026), sentence by sentence as
// the stream released them.
const NARRATED = [
  'The user has chosen Hindi.',
  "According to the instruction returned, I need to: Confirm the language choice Say the call takes about 10 minutes Ask whether now is a good time I should speak in Hindi (or Hinglish, since it's a phone",
  'conversation and natural spoken Hindi often includes English words).',
  'Let me keep it warm, professional, and concise - one or two sentences.',
  'I need to ask whether now is a good time and say the call takes about 10 minutes.',
  "This is the consent_time stage, and after they respond, I'll need to use record_time_consent.",
  'Let me craft this in natural spoken Hindi/Hinglish: "ठीक है, हम Hindi में बात करेंगे। ये call लगभग 10 मिनट की होगी, क्या अभी आपके पास time है?"',
];

const run = (sentences) => {
  const f = narrationFilter();
  return sentences.map((s) => f.take(s)).filter(Boolean);
};

describe('narration filter', () => {
  it('speaks only the real line from a narrated reply', () => {
    expect(run(NARRATED)).toEqual(['ठीक है, हम Hindi में बात करेंगे। ये call लगभग 10 मिनट की होगी, क्या अभी आपके पास time है?']);
  });

  it('drops the second narrated turn from the same call', () => {
    const turn = [
      'The user said they have time ("Haan, mere paas frame hai, okay" - they probably meant "time" but said "frame").',
      'I already recorded time consent.',
      'This is the consent_recording stage.',
      'I need to use record_recording_consent after they answer.',
      'Let me ask in Hindi/Hinglish: "धन्यवाद। इस call को record करने की permission देंगे ताकि team आपके answers को ठीक से review कर सके?"',
    ];
    expect(run(turn)).toEqual(['धन्यवाद। इस call को record करने की permission देंगे ताकि team आपके answers को ठीक से review कर सके?']);
  });

  it('recovers a quoted line split at a full stop', () => {
    const pieces = splitSentences('Let me phrase it simply: "Okay. We will continue in English." ');
    expect(run(pieces)).toEqual(['Okay.', 'We will continue in English.']);
  });

  it('drops planning the goodbye out loud (live call, 9 Dec)', () => {
    const turn = [
      'This is a natural end to the conversation.',
      'I should close warmly and end the call.',
      "Let me check if there's anything else needed - the screening is complete, practical questions are done, they had no questions, I gave the hear-back timeline, and I thanked them.",
      'I should just say a brief warm closing and end the call.',
      'Let me re-read...',
      'शुभकामनाएं, गुरांश। अलविदा।',
    ];
    expect(run(turn)).toEqual(['शुभकामनाएं, गुरांश। अलविदा।']);
  });

  it('leaves ordinary interview speech alone', () => {
    const lines = [
      'Thanks, Deepak. Could you tell me about your last role?',
      'Which tools do you use for state management in React?',
      'At this stage of your career, what are you looking for?',
      'I must say, that is a strong answer.',
      'I need to confirm the spelling of your email address.',
      'I need to ask you a couple more questions and then we are done.',
      'Should we continue in English?',
      "I'll escalate this to the team and they will email you.",
      'This is the final stage of the interview.',
      'ठीक है, हम हिंदी में बात करेंगे। यह कॉल लगभग 10 मिनट की होगी। क्या अभी आपके पास समय है?',
      'Main Hindi mein baat karungi.',
      'Let me check that I have this right: you can join in February?',
      'That is a good place to stop the first part.',
      'I should mention that the call is recorded.',
    ];
    for (const line of lines) expect(isNarration(line), line).toBe(false);
    expect(run(lines)).toEqual(lines);
  });
});
