-- Настройки и счётчики документов, перенесённых на таблицы: строка «документ.поле» → JSON.
CREATE TABLE IF NOT EXISTS app_settings (
  name VARCHAR(191) NOT NULL PRIMARY KEY,
  body_text LONGTEXT NOT NULL,
  updated_at VARCHAR(64) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
