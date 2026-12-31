-- Ядро: документ data. Массивы — построчно (поля без своей колонки — в _extra),
-- настройки, счётчики next_*, referral_invites и test_subscription_used_tg_ids — в app_settings (data.*).
CREATE TABLE IF NOT EXISTS users (
  id BIGINT NOT NULL PRIMARY KEY,
  name TEXT NULL,
  sub_token TEXT NULL,
  vless_uuid TEXT NULL,
  tg_id TEXT NULL,
  created_at VARCHAR(64) NULL,
  updated_at VARCHAR(64) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_users_seq (_seq),
  KEY idx_users_sub_token (sub_token(64)),
  KEY idx_users_vless_uuid (vless_uuid(64)),
  KEY idx_users_tg_id (tg_id(32))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS servers (
  id BIGINT NOT NULL PRIMARY KEY,
  name TEXT NULL,
  host TEXT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_servers_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS payment_sessions (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tg_user_id BIGINT NULL,
  status VARCHAR(32) NULL,
  created_at VARCHAR(64) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_payment_sessions_seq (_seq),
  KEY idx_payment_sessions_tg (tg_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS shop_activity_log (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  user_id BIGINT NULL,
  created_at VARCHAR(64) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_shop_activity_log_seq (_seq),
  KEY idx_shop_activity_log_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS referral_rewards (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  inviter_user_id BIGINT NULL,
  created_at VARCHAR(64) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_referral_rewards_seq (_seq),
  KEY idx_referral_rewards_inviter (inviter_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS referral_admin_gifts (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  user_id BIGINT NULL,
  created_at VARCHAR(64) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_referral_admin_gifts_seq (_seq),
  KEY idx_referral_admin_gifts_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS referral_settings_history (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  created_at VARCHAR(64) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_referral_settings_history_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS promo_codes (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  code TEXT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_promo_codes_seq (_seq),
  KEY idx_promo_codes_code (code(64))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS promo_code_usages (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tg_user_id BIGINT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_promo_code_usages_seq (_seq),
  KEY idx_promo_code_usages_tg (tg_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS communication_segments (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_communication_segments_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dropper_sessions (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  user_id BIGINT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_dropper_sessions_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dropper_play_log (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  user_id BIGINT NULL,
  created_at VARCHAR(64) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_dropper_play_log_seq (_seq),
  KEY idx_dropper_play_log_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS roulette_prizes (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_roulette_prizes_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS roulette_spins (
  id BIGINT NOT NULL PRIMARY KEY,
  user_id BIGINT NULL,
  tg_user_id BIGINT NULL,
  status VARCHAR(32) NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_roulette_spins_seq (_seq),
  KEY idx_roulette_spins_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS game_ticket_transactions (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  user_id BIGINT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_game_ticket_transactions_seq (_seq),
  KEY idx_game_ticket_transactions_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS roulette_purchase_discounts (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  user_id BIGINT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_roulette_purchase_discounts_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS roulette_gb_piggy (
  user_id BIGINT NOT NULL PRIMARY KEY,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_roulette_gb_piggy_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS vpn_experiments (
  id BIGINT NOT NULL PRIMARY KEY,
  server_id BIGINT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_vpn_experiments_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
