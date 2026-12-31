-- Отзывы о тестовой подписке (test_feedback_store.json) и отложенные рассылки (scheduled_mailings.json).
CREATE TABLE IF NOT EXISTS test_feedback_events (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  user_id BIGINT NULL,
  tg_id VARCHAR(64) NULL,
  user_name TEXT NULL,
  expiry_time BIGINT NULL,
  survey_sent_at VARCHAR(64) NULL,
  survey_send_ok TINYINT(1) NULL,
  rating INT NULL,
  rated_at VARCHAR(64) NULL,
  follow_up_sent_at VARCHAR(64) NULL,
  follow_up_send_ok TINYINT(1) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_test_feedback_seq (_seq),
  KEY idx_test_feedback_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS scheduled_mailings (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  status VARCHAR(32) NULL,
  send_at VARCHAR(64) NULL,
  created_at VARCHAR(64) NULL,
  error TEXT NULL,
  payload LONGTEXT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_scheduled_mailings_seq (_seq),
  KEY idx_scheduled_mailings_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
