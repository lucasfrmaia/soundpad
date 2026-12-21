use std::sync::atomic::{AtomicBool, Ordering};

static IS_ENGLISH: AtomicBool = AtomicBool::new(false);

/// Sets the active backend localization language from a locale tag (e.g. "pt-BR", "en-US").
pub fn set_language(lang: &str) {
    let en = lang.trim().to_ascii_lowercase().starts_with("en");
    IS_ENGLISH.store(en, Ordering::Relaxed);
}

/// Returns `true` when English (`en-*`) is active, or `false` for Portuguese (`pt-BR`).
#[inline]
pub fn is_en() -> bool {
    IS_ENGLISH.load(Ordering::Relaxed)
}

/// Selects between Portuguese (`pt`) and English (`en`) strings based on the active app language.
#[inline]
pub fn tr<'a>(pt: &'a str, en: &'a str) -> &'a str {
    if is_en() {
        en
    } else {
        pt
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::errors::AppError;

    #[test]
    fn test_backend_i18n_switches_between_pt_and_en() {
        set_language("pt-BR");
        assert!(!is_en());
        assert_eq!(tr("Erro", "Error"), "Erro");
        assert!(AppError::NotFound("x".into())
            .to_string()
            .starts_with("Item não encontrado:"));

        set_language("en-US");
        assert!(is_en());
        assert_eq!(tr("Erro", "Error"), "Error");
        assert!(AppError::NotFound("x".into())
            .to_string()
            .starts_with("Item not found:"));

        // Restore default
        set_language("pt-BR");
    }
}
