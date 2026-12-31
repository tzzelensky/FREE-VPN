-- Ежедневный подарок: daily_gift_store.json. config — в app_settings (daily_gift_store.config).
CREATE TABLE IF NOT EXISTS daily_gift_prizes (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  title TEXT NULL,
  type VARCHAR(32) NULL,
  value TEXT NULL,
  description TEXT NULL,
  active TINYINT(1) NULL,
  weight DOUBLE NULL,
  valid_from VARCHAR(64) NULL,
  valid_until VARCHAR(64) NULL,
  max_total_claims INT NULL,
  max_per_user INT NULL,
  claims_count INT NULL,
  golden TINYINT(1) NULL,
  created_at VARCHAR(64) NULL,
  updated_at VARCHAR(64) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_daily_gift_prizes_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS daily_gift_schedules (
  day_key VARCHAR(32) NOT NULL PRIMARY KEY,
  prize_id VARCHAR(191) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_daily_gift_schedules_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS daily_gift_day_assignments (
  day_key VARCHAR(32) NOT NULL PRIMARY KEY,
  prize_id VARCHAR(191) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_daily_gift_day_assignments_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS daily_gift_claims (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tg_user_id BIGINT NULL,
  tg_username VARCHAR(191) NULL,
  user_id BIGINT NULL,
  day_key VARCHAR(32) NULL,
  prize_id VARCHAR(191) NULL,
  prize_type VARCHAR(32) NULL,
  prize_title TEXT NULL,
  prize_value TEXT NULL,
  prize_description TEXT NULL,
  prize_golden TINYINT(1) NULL,
  status VARCHAR(16) NULL,
  error_message TEXT NULL,
  credit_mode VARCHAR(16) NULL,
  opened_at VARCHAR(64) NULL,
  applied_at VARCHAR(64) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_daily_gift_claims_seq (_seq),
  KEY idx_daily_gift_claims_user_day (tg_user_id, day_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS daily_gift_reminders (
  tg_user_id BIGINT NOT NULL PRIMARY KEY,
  enabled TINYINT(1) NULL,
  updated_at VARCHAR(64) NULL,
  last_notify_day_key VARCHAR(32) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_daily_gift_reminders_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS daily_gift_events (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tg_user_id BIGINT NULL,
  event VARCHAR(191) NULL,
  detail TEXT NULL,
  created_at VARCHAR(64) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_daily_gift_events_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
