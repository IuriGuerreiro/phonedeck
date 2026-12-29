//! What the app needs to know about each platform. The phone automation lives in worker/src/platforms.
use tauri::Url;

pub fn supported(platform: &str) -> bool {
    matches!(platform, "tiktok" | "facebook")
}

/// "@ana" on TikTok, "Ana Silva" on Facebook.
pub fn account_name(platform: &str, username: &str) -> String {
    if platform == "facebook" { username.to_string() } else { format!("@{username}") }
}

/// Whether `url` is the permanent address of this account's video `id`.
pub fn is_video_url(platform: &str, url: &Url, username: &str, id: &str) -> bool {
    if url.scheme() != "https" { return false; }
    let path = url.path();
    match platform {
        "tiktok" => url.host_str() == Some("www.tiktok.com")
            && ["video", "photo"].iter().any(|kind| path.eq_ignore_ascii_case(&format!("/@{username}/{kind}/{id}"))),
        // Facebook's reel links don't name the owner; the worker checks it on screen.
        "facebook" => url.host_str() == Some("www.facebook.com") && path == format!("/reel/{id}"),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_the_platforms_own_video_links() {
        let ok = |platform, url: &str| is_video_url(platform, &Url::parse(url).unwrap(), "one", "123");
        assert!(ok("tiktok", "https://www.tiktok.com/@one/video/123"));
        assert!(ok("facebook", "https://www.facebook.com/reel/123"));
        assert!(!ok("facebook", "https://www.facebook.com/reel/124"));
        assert!(!ok("facebook", "http://www.facebook.com/reel/123"));
        assert!(!ok("facebook", "https://evil.test/reel/123"));
        assert!(!ok("tiktok", "https://www.facebook.com/reel/123"));
        assert!(!ok("other", "https://www.tiktok.com/@one/video/123"));
    }
}
