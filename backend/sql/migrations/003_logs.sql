-- Журнал сообщений и журнал оплат. Массивы (получатели, кнопки, user_ids) лежат JSON-текстом.
CREATE TABLE IF NOT EXISTS communication_messages (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  sent_at VARCHAR(64) NULL,
  automatic TINYINT(1) NULL,
  source_label VARCHAR(255) NULL,
  mode VARCHAR(16) NULL,
  segment_id VARCHAR(64) NULL,
  segment_name VARCHAR(255) NULL,
  text TEXT NULL,
  body_text MEDIUMTEXT NULL,
  title VARCHAR(255) NULL,
  mark_enabled TINYINT(1) NULL,
  mark_text VARCHAR(255) NULL,
  buttons LONGTEXT NULL,
  user_ids LONGTEXT NULL,
  has_photo TINYINT(1) NULL,
  photo_path VARCHAR(512) NULL,
  photo_mime VARCHAR(128) NULL,
  photo_name VARCHAR(255) NULL,
  recipients LONGTEXT NULL,
  sent INT NULL,
  attempted INT NULL,
  failed INT NULL,
  KEY idx_communication_messages_sent (sent_at),
  KEY idx_communication_messages_automatic (automatic)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS payment_session_logs (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  tg_chat_id BIGINT NULL,
  tg_user_id BIGINT NULL,
  tg_username VARCHAR(255) NULL,
  tg_first_name VARCHAR(255) NULL,
  target_user_id INT NULL,
  target_user_name VARCHAR(255) NULL,
  new_subscription_name VARCHAR(255) NULL,
  kind VARCHAR(32) NULL,
  plan_id INT NULL,
  status VARCHAR(32) NULL,
  channel VARCHAR(16) NULL,
  amount_rub INT NULL,
  amount_original_rub INT NULL,
  tariff_line TEXT NULL,
  plan_title TEXT NULL,
  discount_label TEXT NULL,
  created_at VARCHAR(64) NULL,
  updated_at VARCHAR(64) NULL,
  completed_at VARCHAR(64) NULL,
  KEY idx_payment_session_logs_chat (tg_chat_id),
  KEY idx_payment_session_logs_status (status),
  KEY idx_payment_session_logs_updated (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS payment_session_log_messages (
  session_id VARCHAR(128) NOT NULL,
  seq INT NOT NULL,
  at VARCHAR(64) NULL,
  direction VARCHAR(8) NULL,
  text TEXT NULL,
  has_photo TINYINT(1) NULL,
  PRIMARY KEY (session_id, seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
