-- Добавление полей синхронизации по ссылке в группы конфиг-хранилища и белых списков
-- Используется стандартный синтаксис ADD COLUMN (совместимо и с MySQL 8.0, и с MariaDB;
-- повторное применение защищено таблицей schema_migrations и обработкой ER_DUP_FIELDNAME в documentStorageWorker).
ALTER TABLE config_vault_groups ADD COLUMN source_url TEXT NULL;
ALTER TABLE config_vault_groups ADD COLUMN last_synced_at VARCHAR(64) NULL;
ALTER TABLE config_vault_groups ADD COLUMN last_sync_status VARCHAR(16) NULL;
ALTER TABLE config_vault_groups ADD COLUMN last_sync_error TEXT NULL;

ALTER TABLE whitelist_groups ADD COLUMN source_url TEXT NULL;
ALTER TABLE whitelist_groups ADD COLUMN last_synced_at VARCHAR(64) NULL;
ALTER TABLE whitelist_groups ADD COLUMN last_sync_status VARCHAR(16) NULL;
ALTER TABLE whitelist_groups ADD COLUMN last_sync_error TEXT NULL;
