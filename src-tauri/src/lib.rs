use std::time::Duration;

use tauri::Manager;

mod remote;


/// Fetch a page or API response from wowforeverdata.com.
///
/// The armory sends no CORS headers, so the webview cannot call it directly;
/// this command proxies a narrowly-scoped path on the host site.
#[tauri::command]
async fn fetch_wowforeverdata(path: String) -> Result<String, String> {
    if !path.starts_with('/')
        || path.len() > 512
        || path.contains("..")
        || path.contains("://")
        || path.contains('\\')
        || path.contains('\r')
        || path.contains('\n')
    {
        return Err("Invalid armory request.".into());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) WoWForeverCompanion/0.1")
        .build()
        .map_err(|e| format!("Could not start the request: {e}"))?;

    let url = format!("https://wowforeverdata.com{path}");
    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|_| "Could not reach WoW Forever Data. Check your internet connection and try again.".to_string())?;

    if !response.status().is_success() {
        return Err(format!("WoW Forever Data returned HTTP {}.", response.status().as_u16()));
    }

    response
        .text()
        .await
        .map_err(|_| "Could not read the response from WoW Forever Data.".to_string())
}

/// Fetch recipe/item data from the Warcraft Forever data API.
#[tauri::command]
async fn fetch_warcraftforever(path: String) -> Result<String, String> {
    if !path.starts_with("/api/data/v1/")
        || path.len() > 512
        || path.contains("..")
        || path.contains("://")
        || path.contains('\\')
        || path.contains('\r')
        || path.contains('\n')
    {
        return Err("Invalid recipe database request.".into());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) WoWForeverCompanion/0.1")
        .build()
        .map_err(|e| format!("Could not start the recipe request: {e}"))?;

    let url = format!("https://warcraftforever.com{path}");
    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|_| "Could not reach the recipe database. Check your internet connection and try again.".to_string())?;

    if !response.status().is_success() {
        return Err(format!("Recipe database returned HTTP {}.", response.status().as_u16()));
    }

    response
        .text()
        .await
        .map_err(|_| "Could not read the response from the recipe database.".to_string())
}

/// Fetch a character headshot from Blizzard's render service and return it as
/// a data URL so the app can keep using it offline.
#[tauri::command]
async fn fetch_avatar_data_url(url: String) -> Result<String, String> {
    if !url.starts_with("https://render.worldofwarcraft.com/")
        || url.len() > 512
        || url.contains("..")
        || url.contains('\\')
        || url.contains('\r')
        || url.contains('\n')
    {
        return Err("Invalid avatar URL.".into());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) WoWForeverCompanion/0.1")
        .build()
        .map_err(|e| format!("Could not start the avatar request: {e}"))?;

    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|_| "Could not reach the avatar service.".to_string())?;

    if !response.status().is_success() {
        return Err(format!("Avatar request returned HTTP {}.", response.status().as_u16()));
    }

    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/jpeg")
        .to_string();

    let bytes = response
        .bytes()
        .await
        .map_err(|_| "Could not read the avatar image.".to_string())?;

    if bytes.len() > 512 * 1024 {
        return Err("Avatar image is too large.".into());
    }

    use base64::{engine::general_purpose::STANDARD, Engine as _};
    Ok(format!("data:{content_type};base64,{}", STANDARD.encode(&bytes)))
}

/// Absolute path of the portable data folder.
///
/// `appDirectoriesOverride` in `tauri.conf.json` points every app directory
/// (config, data, webview storage) at `app-data/` next to the executable, so
/// the app leaves nothing behind on the machine it runs on.
#[tauri::command]
fn data_dir(app: tauri::AppHandle) -> Result<String, String> {
    app.path()
        .app_data_dir()
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(mobile)]
    {
        // Android has no writable folder next to the executable. Use the
        // platform app data folder there instead of the portable override.
        context.config_mut().app.app_directories_override = None;
    }
    tauri::Builder::default()
        .manage(remote::RemoteState::default())
        .invoke_handler(tauri::generate_handler![
            data_dir,
            remote::load_store,
            remote::save_store,
            remote::sync_store,
            remote::remote_import_app_data,
            remote::remote_get_config,
            remote::remote_set_config,
            remote::remote_test,
            fetch_wowforeverdata,
            fetch_warcraftforever,
            fetch_avatar_data_url
        ])
        .run(context)
        .expect("error while running the companion app");
}
