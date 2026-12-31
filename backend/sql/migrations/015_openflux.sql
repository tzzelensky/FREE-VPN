-- Таблица каналов OpenFlux для обхода блокировок белых списков
CREATE TABLE IF NOT EXISTS openflux_channels (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  server_id BIGINT NULL,
  channel_name VARCHAR(128) NULL,
  carrier_type VARCHAR(32) NULL,
  carrier_url TEXT NULL,
  direct_port INT NULL,
  mode VARCHAR(16) NULL,
  `key` VARCHAR(128) NULL,
  status VARCHAR(32) NULL,
  share_link TEXT NULL,
  qr_svg LONGTEXT NULL,
  created_at VARCHAR(64) NULL,
  updated_at VARCHAR(64) NULL,
  last_error TEXT NULL,
  is_rescue TINYINT(1) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_openflux_channels_seq (_seq),
  KEY idx_openflux_channels_server (server_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
