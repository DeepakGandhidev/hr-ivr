import { requestExtras } from '@pratibha/shared/ai';
import { aiClient, aiTargetFor } from '../lib/anthropicClient.js';
import { noteOwnModelFailure } from '../notify/aiKeyFailed.js';

/**
 * CV screening's model call. Uses the workspace's own model when it has one
 * switched on, and the platform's portal model otherwise - or when the
 * workspace's key fails, so a screening is never lost to a customer's key.
 */
export class LlmProvider {
  constructor(config, logger) {
    this.config = config;
    this.logger = logger;
  }

  async complete({ system, messages, tools, toolChoice, maxTokens = 1024, temperature = 0.2, aiConfig = null, tenantId = null }) {
    const started = Date.now();
    const run = (target) => aiClient(this.config, target).messages.create({
      model: target.model,
      max_tokens: maxTokens,
      ...requestExtras(target, temperature),
      system,
      messages,
      ...(tools?.length ? { tools } : {}),
      ...(toolChoice ? { tool_choice: toolChoice } : {}),
    });

    let target = aiTargetFor({ aiConfig }, 'portal');
    if (!target.model) target.model = this.config.anthropic.model;
    let response;
    try {
      response = await run(target);
    } catch (err) {
      if (target.source !== 'tenant') throw err;
      this.logger?.warn?.({ err: err.message, tenantId }, 'Own AI model failed on CV screening; using the platform model');
      void noteOwnModelFailure(tenantId, err, { logger: this.logger });
      target = aiTargetFor(null, 'portal');
      if (!target.model) target.model = this.config.anthropic.model;
      response = await run(target);
    }

    const usage = response.usage ?? {};
    return {
      content: response.content,
      stopReason: response.stop_reason,
      usage: {
        inputTokens: usage.input_tokens ?? 0,
        outputTokens: usage.output_tokens ?? 0,
      },
      latencyMs: Date.now() - started,
      model: target.model,
    };
  }
}
