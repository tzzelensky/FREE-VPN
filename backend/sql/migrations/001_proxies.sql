-- Telegram-прокси: строки, история проверок, события. Настройки и счётчики id остаются в документе telegram_proxies.
CREATE TABLE IF NOT EXISTS telegram_proxies (
  id INT NOT NULL PRIMARY KEY,
  server_id INT NOT NULL,
  name VARCHAR(255) NULL,
  type VARCHAR(16) NULL,
  host VARCHAR(255) NULL,
  port INT NULL,
  username VARCHAR(255) NULL,
  password VARCHAR(255) NULL,
  secret VARCHAR(512) NULL,
  auth_enabled TINYINT(1) NULL,
  active TINYINT(1) NULL,
  status VARCHAR(16) NULL,
  last_check_at VARCHAR(64) NULL,
  last_latency_ms INT NULL,
  last_error TEXT NULL,
  service_name VARCHAR(255) NULL,
  config_path VARCHAR(255) NULL,
  last_notified_status VARCHAR(16) NULL,
  created_at VARCHAR(64) NULL,
  updated_at VARCHAR(64) NULL,
  deleted_at VARCHAR(64) NULL,
  KEY idx_telegram_proxies_server (server_id),
  KEY idx_telegram_proxies_deleted (deleted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS telegram_proxy_checks (
  id INT NOT NULL PRIMARY KEY,
  proxy_id INT NOT NULL,
  checked_at VARCHAR(64) NULL,
  status VARCHAR(16) NULL,
  latency_ms INT NULL,
  error_message TEXT NULL,
  triggered_by VARCHAR(16) NULL,
  notification_sent TINYINT(1) NULL,
  KEY idx_telegram_proxy_checks_proxy (proxy_id, id),
  KEY idx_telegram_proxy_checks_checked (checked_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS telegram_proxy_events (
  id INT NOT NULL PRIMARY KEY,
  proxy_id INT NULL,
  server_id INT NULL,
  event_type VARCHAR(80) NULL,
  message TEXT NULL,
  created_at VARCHAR(64) NULL,
  KEY idx_telegram_proxy_events_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
