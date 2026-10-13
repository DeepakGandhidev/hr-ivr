import type { SettingDef } from '../settingsRegistry.js';

/**
 * The AI's own step-by-step instructions on a call (group 'ai_steps'): what
 * it is told to do at each stage and after each tool result. Defaults are the
 * shipped instructions.
 */
export const AI_STEP_SETTINGS: SettingDef[] = [];
