-- 0005_ci：自動測試接進 AI 團隊（schema aiteam）
--
-- ci_runs：CI 開始、結束各回報一次（templates/api/ci-report.ts）。
--   開始 → 一列 running＋後台測試員一張 ci_run 任務「跑測試中」
--   結束 → 結果寫回；有失敗派 ci_fix 給技術長（同一條分支一張，沒修好的併進去）；全過 → 同一條分支還開著的 ci_fix 自動結案
-- results：各組結果 { 組名: success｜failure｜cancelled｜skipped }（專案自己決定有幾組）。
-- 權限同 0001。可重跑。

CREATE TABLE IF NOT EXISTS aiteam.ci_runs (
  run_id       bigint PRIMARY KEY,                            -- CI 的 run id
  attempt      integer NOT NULL DEFAULT 1,
  branch       text NOT NULL,
  sha          text NOT NULL,
  event        text NOT NULL,                                 -- push｜schedule（夜間巡檢）｜workflow_dispatch｜pull_request｜smoke
  commit_title text,
  run_url      text,
  status       text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'passed', 'failed', 'cancelled')),
  results      jsonb NOT NULL DEFAULT '{}'::jsonb,
  failed_tests text[] NOT NULL DEFAULT '{}',
  failed_count integer NOT NULL DEFAULT 0,
  qa_task_id   uuid,
  cto_task_id  uuid,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX IF NOT EXISTS idx_aiteam_ci_runs_started ON aiteam.ci_runs (started_at DESC);
CREATE INDEX IF NOT EXISTS idx_aiteam_ci_runs_branch  ON aiteam.ci_runs (branch, started_at DESC);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ci_runs'] LOOP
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
