-- Обращения в поддержку. Массивы путей и file_id лежат JSON-текстом.
CREATE TABLE IF NOT EXISTS support_appeals (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  tg_chat_id BIGINT NULL,
  tg_user_id BIGINT NULL,
  tg_username VARCHAR(255) NULL,
  tg_first_name VARCHAR(255) NULL,
  user_id INT NULL,
  text TEXT NULL,
  photo_file_ids LONGTEXT NULL,
  photo_paths LONGTEXT NULL,
  status VARCHAR(16) NULL,
  source VARCHAR(16) NULL,
  created_at VARCHAR(64) NULL,
  updated_at VARCHAR(64) NULL,
  taken_at VARCHAR(64) NULL,
  closed_at VARCHAR(64) NULL,
  admin_reply_text TEXT NULL,
  admin_reply_photo_paths LONGTEXT NULL,
  KEY idx_support_appeals_status (status),
  KEY idx_support_appeals_tg_user (tg_user_id),
  KEY idx_support_appeals_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
