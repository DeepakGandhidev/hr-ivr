import { describe, expect, it } from 'vitest';
import { escalationLine, scriptLine } from '../src/lib/toolExecutor.js';
import { isClosingRemark } from '../src/lib/screening.js';

describe('closing lines follow the call language', () => {
  it('ends a Hindi call in Hindi and a Hinglish call in Hinglish', () => {
    expect(escalationLine('not_engaging', 'hi')).toContain('अलविदा');
    expect(escalationLine('not_engaging', 'hinglish')).toMatch(/^Theek hai/);
    expect(escalationLine('not_engaging', 'en')).toMatch(/^Okay/);
    expect(escalationLine('not_engaging')).toMatch(/^Okay/);
  });

  it('treats another Indian language like Hinglish, as the rest of the call does', () => {
    expect(scriptLine('scripts.time_up', 'ta', 'x')).toMatch(/^Interview ka time/);
  });

  it('keeps the English line for a script with no Hindi version', () => {
    expect(scriptLine('scripts.closed', 'hi', 'fallback')).toMatch(/^Thanks for calling/);
  });

  it('still counts as a goodbye, so the call hangs up', () => {
    expect(isClosingRemark(escalationLine('not_engaging', 'hi'))).toBe(true);
    expect(isClosingRemark(escalationLine('not_engaging', 'hinglish'))).toBe(true);
  });
});
