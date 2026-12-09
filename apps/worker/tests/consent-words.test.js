import { describe, expect, it } from 'vitest';
import { isAffirmative, isNegative } from '../src/utils/consent.js';

describe('yes and no on the consent questions', () => {
  it.each([
    'Hmm, bilkul theek hai.', 'haan ji', 'yes', 'Yeah sure, go ahead', 'ok', 'theek hai chalega',
    'हाँ', 'जी हाँ, बिल्कुल', 'ठीक है', 'no problem', 'koi baat nahi', 'कोई बात नहीं', "I don't mind",
  ])('hears "%s" as yes', (said) => {
    expect(isAffirmative(said)).toBe(true);
    expect(isNegative(said)).toBe(false);
  });

  it.each([
    'no', 'nahi', 'नहीं', 'abhi nahi, baad mein', 'not now, I am busy', 'haan but later', 'हाँ पर अभी नहीं',
    'no problem, but not now',
  ])('hears "%s" as no', (said) => {
    expect(isNegative(said)).toBe(true);
    expect(isAffirmative(said)).toBe(false);
  });

  it.each(['What is this call about?', 'Who is calling?', 'kaun bol raha hai', 'यहाँ कहाँ से बोल रहे हैं', ''])('leaves "%s" to the model', (said) => {
    expect(isAffirmative(said)).toBe(false);
    expect(isNegative(said)).toBe(false);
  });
});
