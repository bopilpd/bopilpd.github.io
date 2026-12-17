-- 방명록 DB (Cloudflare D1)
-- 처음 한 번만 실행하면 됩니다. 다시 실행해도 기존 글은 지워지지 않아요.

CREATE TABLE IF NOT EXISTS notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  body       TEXT    NOT NULL,
  pw_hash    TEXT    NOT NULL,              -- 작성자 비밀번호 (원문은 저장 안 함, PBKDF2 해시만)
  pw_salt    TEXT    NOT NULL,
  ip_hash    TEXT    NOT NULL,              -- IP도 원문 저장 안 함 (비밀 키로 해시)
  status     TEXT    NOT NULL DEFAULT 'public',   -- public | pending
  created_at INTEGER NOT NULL               -- ms
);
CREATE INDEX IF NOT EXISTS idx_notes_status ON notes(status, id DESC);
CREATE INDEX IF NOT EXISTS idx_notes_ip     ON notes(ip_hash, created_at);

-- 공개 방식 스위치: open = 바로 공개, approval = 승인 후 공개
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR IGNORE INTO settings (key, value) VALUES ('mode', 'open');

-- 비밀번호 틀린 기록 (마구 찍어보기 막기)
CREATE TABLE IF NOT EXISTS fails (ip_hash TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_fails ON fails(ip_hash, ts);
