use std::fmt;
use serde::{Deserialize, Serialize};

use crate::i18n::tr;

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(tag = "code", content = "message")]
pub enum AppError {
    Database(String),
    Io(String),
    UnsupportedFormat(String),
    Decode(String),
    AudioDevice(String),
    Validation(String),
    Download(String),
    Editor(String),
    NotFound(String),
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            AppError::Database(msg) => {
                write!(f, "{}: {msg}", tr("Erro no banco de dados", "Database error"))
            }
            AppError::Io(msg) => {
                write!(f, "{}: {msg}", tr("Erro de sistema de arquivos", "File system error"))
            }
            AppError::UnsupportedFormat(msg) => {
                write!(f, "{}: {msg}", tr("Formato de áudio não suportado", "Unsupported audio format"))
            }
            AppError::Decode(msg) => {
                write!(f, "{}: {msg}", tr("Falha ao decodificar áudio", "Failed to decode audio"))
            }
            AppError::AudioDevice(msg) => {
                write!(f, "{}: {msg}", tr("Erro no dispositivo de áudio", "Audio device error"))
            }
            AppError::Validation(msg) => {
                write!(f, "{}: {msg}", tr("Erro de validação", "Validation error"))
            }
            AppError::Download(msg) => {
                write!(f, "{}: {msg}", tr("Erro de importação/download", "Import/download error"))
            }
            AppError::Editor(msg) => {
                write!(f, "{}: {msg}", tr("Erro no editor de áudio", "Audio editor error"))
            }
            AppError::NotFound(msg) => {
                write!(f, "{}: {msg}", tr("Item não encontrado", "Item not found"))
            }
        }
    }
}

impl std::error::Error for AppError {}

impl From<rusqlite::Error> for AppError {
    fn from(err: rusqlite::Error) -> Self {
        AppError::Database(err.to_string())
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        AppError::Io(err.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
