import { describe, expect, it } from 'vitest';
import { isBackchannel, soundsUnfinished, wordCount } from '../src/utils/overlap.js';

describe('what the candidate says over Pratibha', () => {
  it('knows a listening noise from an answer', () => {
    for (const t of ['Yeah.', 'Yes', 'Okay okay', 'Hmm', 'haan ji', 'हाँ जी', 'Right.', 'Uh-huh', 'Got it'])
      expect(isBackchannel(t), t).toBe(true);
    for (const t of ['Yes, I led a team of six.', 'What what else you ask?', 'No', 'I would like to skip that.', ''])
      expect(isBackchannel(t), t).toBe(false);
  });

  it('counts words in English and Hindi', () => {
    expect(wordCount('What what else you ask?')).toBe(5);
    expect(wordCount('हाँ, मैंने किया')).toBe(3);
  });
});

describe('an answer that trails off', () => {
  it('waits on the pauses from the 10 Dec demo call', () => {
    expect(soundsUnfinished('So every quarter we have a number that we have to achieve and we did that for multiple quarters and uh')).toBe(true);
    expect(soundsUnfinished('I gave them some time to check with the competition and')).toBe(true);
    expect(soundsUnfinished('We moved the timeline to five months, so')).toBe(true);
    expect(soundsUnfinished('मैंने टीम को संभाला और')).toBe(true);
  });

  it('does not wait on a finished answer or a question', () => {
    expect(soundsUnfinished('So we used custom CRM and I built that myself.')).toBe(false);
    expect(soundsUnfinished('What else did you ask?')).toBe(false);
    expect(soundsUnfinished('No that is all thank you.')).toBe(false);
  });
});

import { isFragment, isLikelyNoise } from '../src/utils/overlap.js';

describe('noise and fragments (18 Dec test calls)', () => {
  it('treats a word in another script, or bare punctuation, as noise', () => {
    expect(isLikelyNoise('ହୁଁ।')).toBe(true);
    expect(isLikelyNoise('. . ')).toBe(true);
    expect(isLikelyNoise('হ্যাঁ')).toBe(true);
    expect(isLikelyNoise('हाँ जी')).toBe(false);
    expect(isLikelyNoise('Android')).toBe(false);
    expect(isLikelyNoise('50-50.')).toBe(false);
  });

  it('knows "Sure", "hmm" and a lone "I" are not answers yet, but a real short answer is', () => {
    expect(isFragment('Sure')).toBe(true);
    expect(isFragment('. . hmm')).toBe(true);
    expect(isFragment('I')).toBe(true);
    expect(isFragment('Android')).toBe(false);
    expect(isFragment('LinkedIn')).toBe(false);
    expect(isFragment('Not yet.')).toBe(false);
    expect(isFragment('I built it myself.')).toBe(false);
  });
});
