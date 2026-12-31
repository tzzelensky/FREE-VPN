-- Опросы: surveys_store.json. _extra — поля без колонки, явные null и значения не того типа (JSON), _seq — порядок массива.
CREATE TABLE IF NOT EXISTS surveys (
  id BIGINT NOT NULL PRIMARY KEY,
  title TEXT NULL,
  message_text LONGTEXT NULL,
  photo_path TEXT NULL,
  allow_feedback TINYINT(1) NULL,
  created_at BIGINT NULL,
  created_by VARCHAR(191) NULL,
  sent_at BIGINT NULL,
  status VARCHAR(32) NULL,
  recipient_mode VARCHAR(32) NULL,
  recipient_user_id BIGINT NULL,
  recipient_user_ids LONGTEXT NULL,
  recipient_segment_id VARCHAR(191) NULL,
  recipients_count INT NULL,
  delivered_count INT NULL,
  answered_count INT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_surveys_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS survey_recipients (
  id BIGINT NOT NULL PRIMARY KEY,
  survey_id BIGINT NULL,
  user_id BIGINT NULL,
  telegram_chat_id BIGINT NULL,
  status VARCHAR(32) NULL,
  sent_at BIGINT NULL,
  error_message TEXT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_survey_recipients_seq (_seq),
  KEY idx_survey_recipients_survey (survey_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS survey_responses (
  id BIGINT NOT NULL PRIMARY KEY,
  survey_id BIGINT NULL,
  recipient_id BIGINT NULL,
  user_id BIGINT NULL,
  telegram_chat_id BIGINT NULL,
  rating INT NULL,
  feedback_text LONGTEXT NULL,
  rating_answered_at BIGINT NULL,
  feedback_answered_at BIGINT NULL,
  created_at BIGINT NULL,
  updated_at BIGINT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_survey_responses_seq (_seq),
  KEY idx_survey_responses_survey (survey_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS survey_pending_feedback (
  id BIGINT NOT NULL PRIMARY KEY,
  survey_id BIGINT NULL,
  recipient_id BIGINT NULL,
  response_id BIGINT NULL,
  telegram_chat_id BIGINT NULL,
  expires_at BIGINT NULL,
  created_at BIGINT NULL,
  _extra LONGTEXT NULL,
  _seq BIGINT NOT NULL DEFAULT 0,
  KEY idx_survey_pending_seq (_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
