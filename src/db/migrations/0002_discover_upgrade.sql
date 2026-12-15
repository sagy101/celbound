-- Earlier versions saved taste before ranking but kept attempts in memory.
-- A clean upgrade starts one conservative wait, never a fabricated paid attempt.
INSERT INTO kv (key, value)
SELECT 'discover/ranking', json_object('upgradedAt', CAST(round(unixepoch('subsec') * 1000) AS INTEGER))
FROM kv WHERE key = 'discover/profile'
ON CONFLICT(key) DO NOTHING;
