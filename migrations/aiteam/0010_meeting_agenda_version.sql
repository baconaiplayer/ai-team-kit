-- 0010_meeting_agenda_version：老闆會議的議程加樂觀鎖（schema aiteam）
--
-- owner_meetings.agenda_version：每次改 agenda 加 1。寫議程時帶「讀到的版本」，被別人先改了就不寫、重讀再做；
--   兩位決定人幾乎同時投票（或投票與排程巡查同時）不會互相蓋掉對方的票。
-- 權限同 0001：RLS 開、只 GRANT service_role。可重跑。

ALTER TABLE aiteam.owner_meetings ADD COLUMN IF NOT EXISTS agenda_version integer NOT NULL DEFAULT 0;

DO $$
DECLARE t text; r text;
BEGIN
  -- 表沒有新增，照慣例把動到的表權限再對一次
  FOREACH t IN ARRAY ARRAY['owner_meetings'] LOOP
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
