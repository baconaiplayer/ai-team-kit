-- 0009_ai_call_usage：AI 呼叫多記難度、token、有沒有用上（schema aiteam）
--
-- agent_ai_calls 加欄位（全部可以是 null，舊資料與舊程式照跑）：
--   difficulty     實際用的難度 light／standard／heavy
--   input_tokens   送進去的 token（接頭有回才有）
--   output_tokens  回來的 token
--   ok             結果有沒有用上（規劃器：拿到能用的計畫；其他：沒出錯）；null＝舊資料
--   task_type      任務類型（只有照 difficulty.byType 分難度的呼叫才填，給「難度調整建議」用）
--   error          呼叫失敗（每個模型都掛了）的原因；有值的不算額度（countAiCalls 跳過）
-- 用量週報（usageReport）照難度、模型、員工統計次數、成功率、token、金額。
-- 權限同 0002：RLS 開、只 GRANT service_role。可重跑。

ALTER TABLE aiteam.agent_ai_calls ADD COLUMN IF NOT EXISTS difficulty text CHECK (difficulty IS NULL OR difficulty IN ('light', 'standard', 'heavy'));
ALTER TABLE aiteam.agent_ai_calls ADD COLUMN IF NOT EXISTS input_tokens integer;
ALTER TABLE aiteam.agent_ai_calls ADD COLUMN IF NOT EXISTS output_tokens integer;
ALTER TABLE aiteam.agent_ai_calls ADD COLUMN IF NOT EXISTS ok boolean;
ALTER TABLE aiteam.agent_ai_calls ADD COLUMN IF NOT EXISTS task_type text;
ALTER TABLE aiteam.agent_ai_calls ADD COLUMN IF NOT EXISTS error text;

DO $$
DECLARE t text; r text;
BEGIN
  -- 表沒有新增，照慣例把動到的表權限再對一次
  FOREACH t IN ARRAY ARRAY['agent_ai_calls'] LOOP
    EXECUTE format('ALTER TABLE aiteam.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE aiteam.%I FROM PUBLIC', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON TABLE aiteam.%I FROM %I', t, r);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE aiteam.%I TO service_role', t);
    END IF;
  END LOOP;
END $$;
