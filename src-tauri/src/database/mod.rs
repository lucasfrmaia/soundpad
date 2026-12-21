use std::path::Path;
use chrono::Utc;
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::errors::{AppError, AppResult};
use crate::settings::AppSettings;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SoundRecord {
    pub id: String,
    pub file_path: String,
    pub file_hash: String,
    pub title: String,
    pub file_name: String,
    pub format: String,
    pub duration_ms: f64,
    pub sample_rate: u32,
    pub channels: u16,
    pub file_size_bytes: u64,
    pub is_favorite: bool,
    pub volume_gain: f32,
    pub speed_ratio: f32,
    pub play_count: u32,
    pub custom_order: i64,
    pub hotkey: Option<String>,
    pub is_missing: bool,
    pub created_at: String,
    pub updated_at: String,
    pub last_played_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CollectionRecord {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub sort_order: i64,
    pub sound_ids: Vec<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WaveformCacheRecord {
    pub sound_id: String,
    pub peaks_low: Vec<f32>,
    pub peaks_med: Vec<f32>,
    pub peaks_high: Vec<f32>,
}

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open(db_path: &Path) -> AppResult<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(db_path)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;",
        )?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        Ok(db)
    }

    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch("PRAGMA foreign_keys = ON;")?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        Ok(db)
    }

    fn init_schema(&self) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS sounds (
                id TEXT PRIMARY KEY,
                file_path TEXT NOT NULL UNIQUE,
                file_hash TEXT NOT NULL,
                title TEXT NOT NULL,
                file_name TEXT NOT NULL,
                format TEXT NOT NULL,
                duration_ms REAL NOT NULL DEFAULT 0.0,
                sample_rate INTEGER NOT NULL DEFAULT 48000,
                channels INTEGER NOT NULL DEFAULT 2,
                file_size_bytes INTEGER NOT NULL DEFAULT 0,
                is_favorite INTEGER NOT NULL DEFAULT 0,
                volume_gain REAL NOT NULL DEFAULT 1.0,
                speed_ratio REAL NOT NULL DEFAULT 1.0,
                play_count INTEGER NOT NULL DEFAULT 0,
                custom_order INTEGER NOT NULL DEFAULT 0,
                hotkey TEXT,
                is_missing INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                last_played_at TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_sounds_favorite ON sounds(is_favorite);
            CREATE INDEX IF NOT EXISTS idx_sounds_custom_order ON sounds(custom_order ASC);
            CREATE INDEX IF NOT EXISTS idx_sounds_file_hash ON sounds(file_hash);

            CREATE TABLE IF NOT EXISTS waveform_cache (
                sound_id TEXT PRIMARY KEY REFERENCES sounds(id) ON DELETE CASCADE,
                peaks_version INTEGER NOT NULL DEFAULT 1,
                peaks_low_json TEXT NOT NULL,
                peaks_med_json TEXT NOT NULL,
                peaks_high_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS collections (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                icon TEXT NOT NULL DEFAULT 'folder',
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS collection_sounds (
                collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
                sound_id TEXT NOT NULL REFERENCES sounds(id) ON DELETE CASCADE,
                position INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (collection_id, sound_id)
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS download_history (
                id TEXT PRIMARY KEY,
                source_url TEXT NOT NULL,
                platform TEXT NOT NULL,
                title TEXT NOT NULL,
                status TEXT NOT NULL,
                output_sound_id TEXT,
                error_message TEXT,
                created_at TEXT NOT NULL
            );",
        )?;
        Ok(())
    }

    pub fn load_settings(&self) -> AppResult<AppSettings> {
        let conn = self.conn.lock();
        let raw: Option<String> = conn
            .query_row(
                "SELECT value_json FROM settings WHERE key = 'app_settings'",
                [],
                |row| row.get(0),
            )
            .optional()?;

        if let Some(json_str) = raw {
            let mut parsed: AppSettings = serde_json::from_str(&json_str).unwrap_or_default();
            parsed.master_volume = parsed.master_volume.clamp(0.0, 1.0);
            parsed.mic_volume = parsed.mic_volume.clamp(0.0, 1.0);
            parsed.monitor_volume = parsed.monitor_volume.clamp(0.0, 2.0);
            Ok(parsed)
        } else {
            let defaults = AppSettings::default();
            drop(conn);
            self.save_settings(&defaults)?;
            Ok(defaults)
        }
    }

    pub fn save_settings(&self, settings: &AppSettings) -> AppResult<()> {
        let conn = self.conn.lock();
        let json_str = serde_json::to_string(settings).map_err(|e| {
            AppError::Database(if crate::i18n::is_en() {
                format!("Failed to serialize settings: {e}")
            } else {
                format!("Falha ao serializar configurações: {e}")
            })
        })?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO settings (key, value_json, updated_at)
             VALUES ('app_settings', ?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
            params![json_str, now],
        )?;
        Ok(())
    }

    pub fn list_sounds(&self) -> AppResult<Vec<SoundRecord>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, file_path, file_hash, title, file_name, format, duration_ms,
                    sample_rate, channels, file_size_bytes, is_favorite, volume_gain,
                    speed_ratio, play_count, custom_order, hotkey, is_missing,
                    created_at, updated_at, last_played_at
             FROM sounds
             WHERE is_missing = 0
             ORDER BY custom_order ASC, created_at DESC",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok(SoundRecord {
                id: row.get(0)?,
                file_path: row.get(1)?,
                file_hash: row.get(2)?,
                title: row.get(3)?,
                file_name: row.get(4)?,
                format: row.get(5)?,
                duration_ms: row.get(6)?,
                sample_rate: row.get(7)?,
                channels: row.get(8)?,
                file_size_bytes: row.get::<_, i64>(9)? as u64,
                is_favorite: row.get::<_, i32>(10)? != 0,
                volume_gain: row.get::<_, f32>(11)?.clamp(0.0, 1.0),
                speed_ratio: row.get::<_, f32>(12)?.clamp(0.10, 2.0),
                play_count: row.get(13)?,
                custom_order: row.get(14)?,
                hotkey: row.get(15)?,
                is_missing: row.get::<_, i32>(16)? != 0,
                created_at: row.get(17)?,
                updated_at: row.get(18)?,
                last_played_at: row.get(19)?,
            })
        })?;

        let mut list = Vec::new();
        for item in rows {
            list.push(item?);
        }
        Ok(list)
    }

    pub fn get_sound(&self, id: &str) -> AppResult<SoundRecord> {
        let conn = self.conn.lock();
        conn.query_row(
            "SELECT id, file_path, file_hash, title, file_name, format, duration_ms,
                    sample_rate, channels, file_size_bytes, is_favorite, volume_gain,
                    speed_ratio, play_count, custom_order, hotkey, is_missing,
                    created_at, updated_at, last_played_at
             FROM sounds WHERE id = ?1",
            params![id],
            |row| {
                Ok(SoundRecord {
                    id: row.get(0)?,
                    file_path: row.get(1)?,
                    file_hash: row.get(2)?,
                    title: row.get(3)?,
                    file_name: row.get(4)?,
                    format: row.get(5)?,
                    duration_ms: row.get(6)?,
                    sample_rate: row.get(7)?,
                    channels: row.get(8)?,
                    file_size_bytes: row.get::<_, i64>(9)? as u64,
                    is_favorite: row.get::<_, i32>(10)? != 0,
                    volume_gain: row.get::<_, f32>(11)?.clamp(0.0, 1.0),
                    speed_ratio: row.get::<_, f32>(12)?.clamp(0.10, 2.0),
                    play_count: row.get(13)?,
                    custom_order: row.get(14)?,
                    hotkey: row.get(15)?,
                    is_missing: row.get::<_, i32>(16)? != 0,
                    created_at: row.get(17)?,
                    updated_at: row.get(18)?,
                    last_played_at: row.get(19)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| {
            AppError::NotFound(if crate::i18n::is_en() {
                format!("Audio not found: {id}")
            } else {
                format!("Áudio não encontrado: {id}")
            })
        })
    }

    pub fn upsert_sound(&self, record: &SoundRecord) -> AppResult<SoundRecord> {
        let conn = self.conn.lock();

        // Check if file_path already exists
        let existing_by_path: Option<String> = conn
            .query_row(
                "SELECT id FROM sounds WHERE file_path = ?1",
                params![record.file_path],
                |row| row.get(0),
            )
            .optional()?;

        if let Some(existing_id) = existing_by_path {
            conn.execute(
                "UPDATE sounds
                 SET file_hash = ?1, file_name = ?2, format = ?3, duration_ms = ?4,
                     sample_rate = ?5, channels = ?6, file_size_bytes = ?7,
                     is_missing = 0, updated_at = ?8
                 WHERE id = ?9",
                params![
                    record.file_hash,
                    record.file_name,
                    record.format,
                    record.duration_ms,
                    record.sample_rate,
                    record.channels,
                    record.file_size_bytes as i64,
                    record.updated_at,
                    existing_id
                ],
            )?;
            drop(conn);
            return self.get_sound(&existing_id);
        }

        // Check if a missing sound has the exact same file_hash (renamed file reconciliation!)
        let renamed_id: Option<String> = conn
            .query_row(
                "SELECT id FROM sounds WHERE file_hash = ?1 AND is_missing = 1 LIMIT 1",
                params![record.file_hash],
                |row| row.get(0),
            )
            .optional()?;

        if let Some(reconciled_id) = renamed_id {
            conn.execute(
                "UPDATE sounds
                 SET file_path = ?1, title = ?2, file_name = ?3, is_missing = 0, updated_at = ?4
                 WHERE id = ?5",
                params![
                    record.file_path,
                    record.title,
                    record.file_name,
                    record.updated_at,
                    reconciled_id
                ],
            )?;
            drop(conn);
            return self.get_sound(&reconciled_id);
        }

        // Get next custom_order
        let max_order: Option<i64> = conn
            .query_row("SELECT MAX(custom_order) FROM sounds", [], |row| row.get(0))
            .optional()?
            .flatten();
        let next_order = max_order.unwrap_or(0) + 1;

        conn.execute(
            "INSERT INTO sounds (
                id, file_path, file_hash, title, file_name, format, duration_ms,
                sample_rate, channels, file_size_bytes, is_favorite, volume_gain,
                speed_ratio, play_count, custom_order, hotkey, is_missing,
                created_at, updated_at, last_played_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                ?8, ?9, ?10, ?11, ?12,
                ?13, ?14, ?15, ?16, 0,
                ?17, ?18, ?19
            )",
            params![
                record.id,
                record.file_path,
                record.file_hash,
                record.title,
                record.file_name,
                record.format,
                record.duration_ms,
                record.sample_rate,
                record.channels,
                record.file_size_bytes as i64,
                if record.is_favorite { 1 } else { 0 },
                record.volume_gain,
                record.speed_ratio,
                record.play_count,
                next_order,
                record.hotkey,
                record.created_at,
                record.updated_at,
                record.last_played_at
            ],
        )?;
        drop(conn);
        self.get_sound(&record.id)
    }

    pub fn set_favorite(&self, id: &str, is_favorite: bool) -> AppResult<SoundRecord> {
        {
            let conn = self.conn.lock();
            let now = Utc::now().to_rfc3339();
            conn.execute(
                "UPDATE sounds SET is_favorite = ?1, updated_at = ?2 WHERE id = ?3",
                params![if is_favorite { 1 } else { 0 }, now, id],
            )?;
        }
        self.get_sound(id)
    }

    pub fn set_sound_hotkey(&self, id: &str, hotkey: Option<&str>) -> AppResult<SoundRecord> {
        {
            let conn = self.conn.lock();
            let now = Utc::now().to_rfc3339();
            if let Some(combo) = hotkey {
                // Ensure no other sound keeps the same hotkey (case-insensitive)
                conn.execute(
                    "UPDATE sounds SET hotkey = NULL, updated_at = ?1
                     WHERE id != ?2 AND hotkey IS NOT NULL AND LOWER(hotkey) = LOWER(?3)",
                    params![now, id, combo],
                )?;
            }
            conn.execute(
                "UPDATE sounds SET hotkey = ?1, updated_at = ?2 WHERE id = ?3",
                params![hotkey, now, id],
            )?;
        }
        self.get_sound(id)
    }

    pub fn update_sound_params(
        &self,
        id: &str,
        volume_gain: Option<f32>,
        speed_ratio: Option<f32>,
    ) -> AppResult<SoundRecord> {
        {
            let conn = self.conn.lock();
            let now = Utc::now().to_rfc3339();
            if let Some(vol) = volume_gain {
                let clamped = vol.clamp(0.0, 1.0);
                conn.execute(
                    "UPDATE sounds SET volume_gain = ?1, updated_at = ?2 WHERE id = ?3",
                    params![clamped, now, id],
                )?;
            }
            if let Some(spd) = speed_ratio {
                let clamped = spd.clamp(0.10, 2.00);
                conn.execute(
                    "UPDATE sounds SET speed_ratio = ?1, updated_at = ?2 WHERE id = ?3",
                    params![clamped, now, id],
                )?;
            }
        }
        self.get_sound(id)
    }

    pub fn increment_play_count(&self, id: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE sounds SET play_count = play_count + 1, last_played_at = ?1 WHERE id = ?2",
            params![now, id],
        )?;
        Ok(())
    }

    pub fn rename_sound(&self, id: &str, new_title: &str, new_path: Option<&str>, new_file_name: Option<&str>) -> AppResult<SoundRecord> {
        {
            let conn = self.conn.lock();
            let now = Utc::now().to_rfc3339();
            if let (Some(p), Some(fname)) = (new_path, new_file_name) {
                conn.execute(
                    "UPDATE sounds SET title = ?1, file_path = ?2, file_name = ?3, updated_at = ?4 WHERE id = ?5",
                    params![new_title, p, fname, now, id],
                )?;
            } else {
                conn.execute(
                    "UPDATE sounds SET title = ?1, updated_at = ?2 WHERE id = ?3",
                    params![new_title, now, id],
                )?;
            }
        }
        self.get_sound(id)
    }

    pub fn remove_sound_from_library(&self, id: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM sounds WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn mark_missing_by_path(&self, file_path: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE sounds SET is_missing = 1, updated_at = ?1 WHERE file_path = ?2",
            params![now, file_path],
        )?;
        Ok(())
    }

    pub fn update_custom_order(&self, ordered_ids: &[String]) -> AppResult<()> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        for (idx, sound_id) in ordered_ids.iter().enumerate() {
            tx.execute(
                "UPDATE sounds SET custom_order = ?1 WHERE id = ?2",
                params![idx as i64, sound_id],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn save_waveform_cache(&self, cache: &WaveformCacheRecord) -> AppResult<()> {
        let conn = self.conn.lock();
        let low_json = serde_json::to_string(&cache.peaks_low).unwrap_or_else(|_| "[]".into());
        let med_json = serde_json::to_string(&cache.peaks_med).unwrap_or_else(|_| "[]".into());
        let high_json = serde_json::to_string(&cache.peaks_high).unwrap_or_else(|_| "[]".into());
        let now = Utc::now().to_rfc3339();

        conn.execute(
            "INSERT INTO waveform_cache (sound_id, peaks_version, peaks_low_json, peaks_med_json, peaks_high_json, updated_at)
             VALUES (?1, 1, ?2, ?3, ?4, ?5)
             ON CONFLICT(sound_id) DO UPDATE SET
                peaks_low_json = excluded.peaks_low_json,
                peaks_med_json = excluded.peaks_med_json,
                peaks_high_json = excluded.peaks_high_json,
                updated_at = excluded.updated_at",
            params![cache.sound_id, low_json, med_json, high_json, now],
        )?;
        Ok(())
    }

    pub fn get_waveform_cache(&self, sound_id: &str) -> AppResult<Option<WaveformCacheRecord>> {
        let conn = self.conn.lock();
        let row: Option<(String, String, String)> = conn
            .query_row(
                "SELECT peaks_low_json, peaks_med_json, peaks_high_json FROM waveform_cache WHERE sound_id = ?1",
                params![sound_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;

        if let Some((low_str, med_str, high_str)) = row {
            Ok(Some(WaveformCacheRecord {
                sound_id: sound_id.to_string(),
                peaks_low: serde_json::from_str(&low_str).unwrap_or_default(),
                peaks_med: serde_json::from_str(&med_str).unwrap_or_default(),
                peaks_high: serde_json::from_str(&high_str).unwrap_or_default(),
            }))
        } else {
            Ok(None)
        }
    }

    pub fn list_collections(&self) -> AppResult<Vec<CollectionRecord>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, icon, sort_order, created_at FROM collections ORDER BY sort_order ASC, created_at ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, String>(4)?,
            ))
        })?;

        let mut collections = Vec::new();
        for r in rows {
            let (id, name, icon, sort_order, created_at) = r?;
            let mut sub = conn.prepare(
                "SELECT sound_id FROM collection_sounds WHERE collection_id = ?1 ORDER BY position ASC",
            )?;
            let s_rows = sub.query_map(params![id], |sr| sr.get::<_, String>(0))?;
            let mut sound_ids = Vec::new();
            for s in s_rows {
                sound_ids.push(s?);
            }
            collections.push(CollectionRecord {
                id,
                name,
                icon,
                sort_order,
                sound_ids,
                created_at,
            });
        }
        Ok(collections)
    }

    pub fn create_collection(&self, name: &str, icon: &str) -> AppResult<CollectionRecord> {
        let id = uuid::Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        {
            let conn = self.conn.lock();
            conn.execute(
                "INSERT INTO collections (id, name, icon, sort_order, created_at) VALUES (?1, ?2, ?3, 0, ?4)",
                params![id, name, icon, now],
            )?;
        }
        Ok(CollectionRecord {
            id,
            name: name.to_string(),
            icon: icon.to_string(),
            sort_order: 0,
            sound_ids: Vec::new(),
            created_at: now,
        })
    }

    pub fn toggle_sound_in_collection(&self, collection_id: &str, sound_id: &str) -> AppResult<bool> {
        let conn = self.conn.lock();
        let exists: Option<i32> = conn
            .query_row(
                "SELECT 1 FROM collection_sounds WHERE collection_id = ?1 AND sound_id = ?2",
                params![collection_id, sound_id],
                |r| r.get(0),
            )
            .optional()?;

        if exists.is_some() {
            conn.execute(
                "DELETE FROM collection_sounds WHERE collection_id = ?1 AND sound_id = ?2",
                params![collection_id, sound_id],
            )?;
            Ok(false)
        } else {
            conn.execute(
                "INSERT INTO collection_sounds (collection_id, sound_id, position) VALUES (?1, ?2, 0)",
                params![collection_id, sound_id],
            )?;
            Ok(true)
        }
    }
}
