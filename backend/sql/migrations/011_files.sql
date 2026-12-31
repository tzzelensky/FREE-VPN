-- Файловые сторы: история триггерных рассылок (trigger_mailings_history.json) и AI-логи (ai_chat_logs.json).
-- panel_secrets.json целиком ложится в app_settings.
CREATE TABLE IF NOT EXISTS trigger_history (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  sent_at VARCHAR(64) NULL,
  campaign_id VARCHAR(64) NULL,
  campaign_title TEXT NULL,
  step_id VARCHAR(191) NULL,
  step_name TEXT NULL,
  variant_id VARCHAR(191) NULL,
  text_preview TEXT NULL,
  has_image TINYINT(1) NULL,
  tg_chat_id BIGINT NULL,
  tg_user_id BIGINT NULL,
  user_id BIGINT NULL,
  user_name TEXT NULL,
  delivered TINYINT(1) NULL,
  is_test TINYINT(1) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_trigger_history_seq (_seq),
  KEY idx_trigger_history_campaign (campaign_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_chat_logs (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  ts BIGINT NULL,
  chatId BIGINT NULL,
  tgUserId BIGINT NULL,
  username TEXT NULL,
  prompt TEXT NULL,
  reply TEXT NULL,
  ok TINYINT(1) NULL,
  error TEXT NULL,
  model VARCHAR(191) NULL,
  latencyMs BIGINT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_ai_chat_logs_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
