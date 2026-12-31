-- Триггерные рассылки: trigger_mailings_store.json. config и copy_refresh_version — в app_settings (trigger_mailings_store.*).
CREATE TABLE IF NOT EXISTS trigger_queue (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  campaign_id VARCHAR(64) NULL,
  step_id VARCHAR(191) NULL,
  chain_id VARCHAR(191) NULL,
  tg_chat_id BIGINT NULL,
  tg_user_id BIGINT NULL,
  user_id BIGINT NULL,
  scheduled_at VARCHAR(64) NULL,
  priority DOUBLE NULL,
  variant_id VARCHAR(191) NULL,
  meta LONGTEXT NULL,
  sent_at VARCHAR(64) NULL,
  cancelled_at VARCHAR(64) NULL,
  cancel_reason VARCHAR(191) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_trigger_queue_seq (_seq),
  KEY idx_trigger_queue_chat (tg_chat_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS trigger_sent_log (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  campaign_id VARCHAR(64) NULL,
  step_id VARCHAR(191) NULL,
  variant_id VARCHAR(191) NULL,
  chain_id VARCHAR(191) NULL,
  tg_chat_id BIGINT NULL,
  tg_user_id BIGINT NULL,
  user_id BIGINT NULL,
  sent_at VARCHAR(64) NULL,
  message_id BIGINT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_trigger_sent_log_seq (_seq),
  KEY idx_trigger_sent_log_chat (tg_chat_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- stats: { campaign_id: { step: счётчики } }, user_meta: { tg_chat_id: meta } — значения JSON.
CREATE TABLE IF NOT EXISTS trigger_stats (
  k VARCHAR(191) NOT NULL PRIMARY KEY,
  v LONGTEXT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_trigger_stats_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS trigger_user_meta (
  k VARCHAR(191) NOT NULL PRIMARY KEY,
  v LONGTEXT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_trigger_user_meta_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
