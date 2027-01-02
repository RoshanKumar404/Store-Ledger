-- 011_v33_attendance_event.sql
-- Append-only staff attendance events (BE-A1)

CREATE TABLE IF NOT EXISTS attendance_event (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  work_date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('CHECK_IN', 'CHECK_OUT', 'MARK')),
  status text CHECK (status IN ('PRESENT', 'ABSENT', 'HALF_DAY', 'LEAVE', 'OFF')),
  at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  skew_seconds integer,
  marked_by uuid NOT NULL,
  note text CHECK (char_length(note) <= 200),
  CHECK ((kind = 'MARK') = (status IS NOT NULL)),
  FOREIGN KEY (shop_id, user_id) REFERENCES app_user (shop_id, id),
  FOREIGN KEY (shop_id, marked_by) REFERENCES app_user (shop_id, id)
);

CREATE INDEX IF NOT EXISTS ix_att_user_date
  ON attendance_event (shop_id, user_id, work_date, at);
