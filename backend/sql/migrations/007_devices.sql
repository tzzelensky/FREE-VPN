-- Лимит устройств: device_limit_store.json. settings — в app_settings (device_limit_store.settings).
CREATE TABLE IF NOT EXISTS device_slot_purchases (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  user_id BIGINT NULL,
  subscription_id BIGINT NULL,
  payment_id VARCHAR(191) NULL,
  slots_count INT NULL,
  price_per_slot DOUBLE NULL,
  amount_total DOUBLE NULL,
  status VARCHAR(32) NULL,
  activated_at VARCHAR(64) NULL,
  expires_at BIGINT NULL,
  admin_comment TEXT NULL,
  created_at VARCHAR(64) NULL,
  updated_at VARCHAR(64) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_device_slot_purchases_seq (_seq),
  KEY idx_device_slot_purchases_payment (payment_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS device_limit_events (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  user_id BIGINT NULL,
  subscription_id BIGINT NULL,
  device_id TEXT NULL,
  event_type VARCHAR(64) NULL,
  message TEXT NULL,
  metadata_json LONGTEXT NULL,
  created_at VARCHAR(64) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_device_limit_events_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- recent_sub_hits: { user_id: { ip, ua, did, at } }.
CREATE TABLE IF NOT EXISTS device_recent_sub_hits (
  k VARCHAR(191) NOT NULL PRIMARY KEY,
  v LONGTEXT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_device_recent_sub_hits_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
