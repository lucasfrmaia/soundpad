use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Error, Serialize, Deserialize, Clone)]
#[serde(tag = "code", content = "message")]
pub enum AppError {
    #[error("Erro no banco de dados: {0}")]
    Database(String),

    #[error("Erro de sistema de arquivos: {0}")]
    Io(String),

    #[error("Formato de áudio não suportado: {0}")]
    UnsupportedFormat(String),

    #[error("Falha ao decodificar áudio: {0}")]
    Decode(String),

    #[error("Erro no dispositivo de áudio: {0}")]
    AudioDevice(String),

    #[error("Erro de validação: {0}")]
    Validation(String),

    #[error("Erro de importação/download: {0}")]
    Download(String),

    #[error("Erro no editor de áudio: {0}")]
    Editor(String),

    #[error("Item não encontrado: {0}")]
    NotFound(String),
}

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
