-- 0008_budget_reserve：花錢的動作改成「執行前原子預留預算」（schema aiteam）
--
-- agent_approvals.estimated_cost：送待確認時的預估金額。決定人同意那一刻照這個數字預留，預算不夠就不執行（原本同意後執行的花費完全沒算進預算）。
-- agent_budget_reserve()：預算 > 0 且 spent + 金額 <= budget 才加進 spent、回 true；不夠回 false、不加。
--   一個 UPDATE … WHERE 做完判斷與加總，同時多筆也不會一起超支（原本先讀再加，兩筆同時讀到「還夠」就會超）。
--   做完照實際金額多退少補（agent_budget_add_spent 帶差額，可以是負數）。
-- 權限同 0001：RLS 開、只 GRANT service_role。可重跑。

ALTER TABLE aiteam.agent_approvals ADD COLUMN IF NOT EXISTS estimated_cost numeric;

CREATE OR REPLACE FUNCTION aiteam.agent_budget_reserve(p_agent text, p_month date, p_budget numeric, p_amount numeric)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = aiteam, pg_temp
AS $$
BEGIN
  INSERT INTO aiteam.agent_budgets (agent_id, month, budget, spent)
  VALUES (p_agent, p_month, COALESCE(p_budget, 0), 0)
  ON CONFLICT (agent_id, month) DO NOTHING;
  UPDATE aiteam.agent_budgets
     SET spent = spent + p_amount, updated_at = now()
   WHERE agent_id = p_agent AND month = p_month
     AND p_amount > 0 AND budget > 0 AND spent + p_amount <= budget;
  RETURN FOUND;
END $$;

REVOKE ALL ON FUNCTION aiteam.agent_budget_reserve(text, date, numeric, numeric) FROM PUBLIC;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION aiteam.agent_budget_reserve(text, date, numeric, numeric) FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION aiteam.agent_budget_reserve(text, date, numeric, numeric) TO service_role;
  END IF;

  -- 表沒有新增，照慣例把動到的表權限再對一次
  FOREACH t IN ARRAY ARRAY['agent_approvals'] LOOP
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
