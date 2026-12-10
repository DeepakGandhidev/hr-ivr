-- From a live demo call (10 Dec): every reply opened with "Got it.", and she
-- read out the job summary to a candidate who had just said they knew the JD.
-- A new version of the interviewer prompt; the old one stays for rollback.
-- If the wording was edited since, the replace() calls simply change nothing.
WITH cur AS (
  SELECT body::jsonb AS b, version FROM "prompt_templates"
  WHERE "key" = 'interviewer_system' AND "active"
  ORDER BY version DESC LIMIT 1
), edited AS (
  SELECT version,
    jsonb_set(jsonb_set(b,
      '{blocks,core}',
      to_jsonb(replace(b #>> '{blocks,core}',
        'Acknowledge with something neutral - "got it", "thanks", "understood" - and move on.',
        'Acknowledge with something neutral and move on. Do not start every reply the same way: use "got it", "thanks", "okay", "understood", "right" or "I see" in turn, and often skip the acknowledgement and go straight to the next question.'
        || E'\n' || '- If the candidate asks you to repeat or did not catch something, repeat the question once in simpler words. Do not say the line cut out just because they paused or gave a short reply.'))),
      '{blocks,role_intro}',
      to_jsonb(replace(b #>> '{blocks,role_intro}',
        'Then begin the questions.',
        'Then begin the questions. If the candidate has already said they know the role or the job description, do not summarise it: say you will skip ahead and ask your first question.'))
    ) AS b
  FROM cur
)
INSERT INTO "prompt_templates" ("id", "key", "version", "body", "active", "created_at")
SELECT 'ptb_interviewer_' || (version + 1), 'interviewer_system', version + 1, b::text, true, now()
FROM edited
WHERE b IS DISTINCT FROM (SELECT b FROM cur);

UPDATE "prompt_templates" SET "active" = false
WHERE "key" = 'interviewer_system' AND "active"
  AND version < (SELECT max(version) FROM "prompt_templates" WHERE "key" = 'interviewer_system');
