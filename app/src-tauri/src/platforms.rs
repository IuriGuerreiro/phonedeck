//! Platforms the worker can automate, and the rules that differ between them.

/// Ids the worker accepts as `platform` (see worker/src/platforms/index.ts).
pub const SUPPORTED: &[&str] = &["tiktok", "instagram"];

pub fn is_supported(platform: &str) -> bool {
    SUPPORTED.contains(&platform)
}

pub fn label(platform: &str) -> &str {
    match platform {
        "tiktok" => "TikTok",
        "instagram" => "Instagram",
        other => other,
    }
}

/// Post visibilities the platform offers. Instagram has no "only you" post.
pub fn visibilities(platform: &str) -> &'static [&'static str] {
    match platform {
        "tiktok" => &["private", "public"],
        "instagram" => &["public"],
        _ => &[],
    }
}

/// Checks that a collected video's id and link belong to `username` on `platform`.
/// Instagram links don't name the owner; the worker checks that on the phone.
pub fn check_video(platform: &str, username: &str, id: &str, url: &str) -> Result<(), String> {
    let parsed = tauri::Url::parse(url).map_err(|e| e.to_string())?;
    let path = parsed.path();
    let ok = match platform {
        "tiktok" => {
            !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit())
                && parsed.scheme() == "https" && parsed.host_str() == Some("www.tiktok.com")
                && ["video", "photo"].iter().any(|kind| path.eq_ignore_ascii_case(&format!("/@{username}/{kind}/{id}")))
        }
        "instagram" => {
            (5..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
                && parsed.scheme() == "https" && parsed.host_str() == Some("www.instagram.com")
                && ["reel", "p"].iter().any(|kind| path == format!("/{kind}/{id}/"))
        }
        _ => false,
    };
    if ok { Ok(()) } else { Err(format!("Invalid {} video id or URL", label(platform))) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_video_links_per_platform() {
        assert!(check_video("tiktok", "one", "123", "https://www.tiktok.com/@one/video/123").is_ok());
        assert!(check_video("tiktok", "one", "123", "https://www.tiktok.com/@two/video/123").is_err());
        assert!(check_video("tiktok", "one", "abc", "https://www.tiktok.com/@one/video/abc").is_err());
        assert!(check_video("instagram", "one", "DAbc_12-x", "https://www.instagram.com/reel/DAbc_12-x/").is_ok());
        assert!(check_video("instagram", "one", "DAbc_12-x", "https://www.instagram.com/p/DAbc_12-x/").is_ok());
        assert!(check_video("instagram", "one", "DAbc", "https://www.instagram.com/reel/DAbc/").is_err());
        assert!(check_video("instagram", "one", "DAbc_12-x", "https://evil.com/reel/DAbc_12-x/").is_err());
        assert!(check_video("facebook", "one", "1", "https://www.facebook.com/1").is_err());
    }

    #[test]
    fn instagram_posts_are_public_only() {
        assert_eq!(visibilities("instagram"), &["public"]);
        assert_eq!(visibilities("tiktok"), &["private", "public"]);
        assert!(is_supported("instagram") && !is_supported("facebook"));
    }
}
