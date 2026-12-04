//! Saving pasted/dropped images for a chat: validate, measure, write.

use std::path::Path;

use crate::events::Attachment;

pub const MAX_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_PER_MESSAGE: usize = 20;

pub fn extension(media_type: &str) -> Option<&'static str> {
    match media_type {
        "image/png" => Some("png"),
        "image/jpeg" => Some("jpg"),
        "image/gif" => Some("gif"),
        "image/webp" => Some("webp"),
        _ => None,
    }
}

/// Validates and writes an image to `<dir>/<chat_id>/<ulid>.<ext>`.
pub fn save(
    dir: &Path,
    chat_id: &str,
    media_type: &str,
    bytes: &[u8],
) -> Result<Attachment, String> {
    let ext = extension(media_type)
        .ok_or_else(|| "Images must be PNG, JPEG, GIF or WebP.".to_string())?;
    if bytes.len() > MAX_BYTES {
        return Err("Images must be 5 MB or smaller.".into());
    }
    if chat_id.is_empty() || !chat_id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("Invalid chat id.".into());
    }
    let size =
        imagesize::blob_size(bytes).map_err(|_| "That file isn't a readable image.".to_string())?;
    let folder = dir.join(chat_id);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let path = folder.join(format!("{}.{ext}", ulid::Ulid::new()));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(Attachment {
        path: path.display().to_string(),
        media_type: media_type.to_string(),
        width: size.width as u32,
        height: size.height as u32,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A tiny valid PNG of the given size.
    fn png(w: u32, h: u32) -> Vec<u8> {
        let mut v = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        v.extend(w.to_be_bytes());
        v.extend(h.to_be_bytes());
        v.extend([8, 2, 0, 0, 0, 0, 0, 0, 0]);
        v
    }

    #[test]
    fn accepts_the_four_image_types() {
        assert_eq!(extension("image/png"), Some("png"));
        assert_eq!(extension("image/jpeg"), Some("jpg"));
        assert_eq!(extension("image/gif"), Some("gif"));
        assert_eq!(extension("image/webp"), Some("webp"));
        assert_eq!(extension("image/bmp"), None);
    }

    #[test]
    fn saves_under_the_chat_and_reads_dimensions() {
        let dir = tempfile::tempdir().unwrap();
        let a = save(dir.path(), "chat1", "image/png", &png(640, 480)).unwrap();
        assert_eq!((a.width, a.height), (640, 480));
        assert_eq!(a.media_type, "image/png");
        assert!(a
            .path
            .starts_with(&dir.path().join("chat1").display().to_string()));
        assert!(a.path.ends_with(".png"));
        assert_eq!(std::fs::read(&a.path).unwrap(), png(640, 480));
    }

    #[test]
    fn rejects_other_types_with_a_clear_message() {
        let dir = tempfile::tempdir().unwrap();
        let err = save(dir.path(), "c", "image/bmp", &png(1, 1)).unwrap_err();
        assert!(err.contains("PNG, JPEG, GIF or WebP"), "{err}");
    }

    #[test]
    fn rejects_images_over_5_mb() {
        let dir = tempfile::tempdir().unwrap();
        let mut big = png(10, 10);
        big.resize(MAX_BYTES + 1, 0);
        let err = save(dir.path(), "c", "image/png", &big).unwrap_err();
        assert!(err.contains("5 MB"), "{err}");
    }

    #[test]
    fn rejects_bytes_that_are_not_an_image() {
        let dir = tempfile::tempdir().unwrap();
        assert!(save(dir.path(), "c", "image/png", b"hello").is_err());
    }

    #[test]
    fn rejects_a_chat_id_that_escapes_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        assert!(save(dir.path(), "../evil", "image/png", &png(1, 1)).is_err());
    }
}
