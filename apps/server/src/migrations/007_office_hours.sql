-- 007_office_hours.sql
-- Adds configurable office hours (HH:MM IST) for automatic staff logout outside shift hours.
ALTER TABLE shop
  ADD COLUMN IF NOT EXISTS office_start_time VARCHAR(5),
  ADD COLUMN IF NOT EXISTS office_end_time VARCHAR(5);
