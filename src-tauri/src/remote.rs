use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::{SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{Manager, State};

#[derive(Default)]
pub struct RemoteState {
    pub lock: tokio::sync::Mutex<()>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteConfig {
    #[serde(default)]
    url: String,
    #[serde(default)]
    token: String,
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct CacheFile {
    #[serde(default)]
    revision: u64,
    #[serde(default)]
    updated_at: Option<String>,
    #[serde(default)]
    pending: bool,
    #[serde(default)]
    last_synced_at: Option<String>,
    #[serde(default)]
    last_sync_error: Option<String>,
    #[serde(default)]
    document: Option<Value>,
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct RemoteStore {
    #[serde(default)]
    revision: u64,
    #[serde(default)]
    updated_at: Option<String>,
    #[serde(default)]
    document: Option<Value>,
}

enum PutFailure {
    Conflict(RemoteStore),
    Failed(String),
}

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn app_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn cache_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app_dir(app)?.join("companion-data-cache.json"))
}

fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app_dir(app)?.join("remote-config.json"))
}

fn empty_document() -> Value {
    json!({
        "schema": 1,
        "characters": [],
        "tombstones": []
    })
}

fn normalize_document(value: Option<Value>) -> Result<Value, String> {
    let Some(value) = value else {
        return Ok(empty_document());
    };
    let Some(obj) = value.as_object() else {
        return Err("Data document is not a JSON object.".to_string());
    };
    let characters = match obj.get("characters") {
        Some(chars) if chars.is_array() => chars.clone(),
        _ => return Err("Data document does not contain a characters array.".to_string()),
    };
    let tombstones = match obj.get("tombstones") {
        Some(items) if items.is_array() => items.clone(),
        _ => json!([]),
    };
    let schema = obj.get("schema").and_then(Value::as_u64).unwrap_or(1);
    Ok(json!({
        "schema": schema,
        "characters": characters,
        "tombstones": tombstones
    }))
}

fn strip_bom(text: &str) -> &str {
    text.strip_prefix('\u{feff}').unwrap_or(text)
}

fn read_cache(path: &Path) -> Result<CacheFile, String> {
    match fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(strip_bom(&text))
            .map_err(|e| format!("Cache file {} is not valid JSON: {e}", path.display())),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(CacheFile::default()),
        Err(err) => Err(format!("Could not read {}: {err}", path.display())),
    }
}

fn write_cache_atomic(path: &Path, cache: &CacheFile) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create {}: {e}", parent.display()))?;
    }
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "Cache file path has no file name.".to_string())?;
    let temp_path = path.with_file_name(format!("{file_name}.tmp"));
    let bytes = serde_json::to_vec(cache).map_err(|e| e.to_string())?;
    let mut file = File::create(&temp_path)
        .map_err(|e| format!("Could not create {}: {e}", temp_path.display()))?;
    file.write_all(&bytes)
        .map_err(|e| format!("Could not write {}: {e}", temp_path.display()))?;
    file.sync_all()
        .map_err(|e| format!("Could not flush {}: {e}", temp_path.display()))?;
    drop(file);
    if let Err(err) = fs::rename(&temp_path, path) {
        let _ = fs::remove_file(&temp_path);
        return Err(format!("Could not replace {}: {err}", path.display()));
    }
    Ok(())
}

fn load_remote_config(app: &tauri::AppHandle) -> Result<Option<RemoteConfig>, String> {
    let path = config_path(app)?;
    match fs::read_to_string(&path) {
        Ok(text) => {
            let cfg: RemoteConfig = serde_json::from_str(strip_bom(&text))
                .map_err(|e| format!("Host config {} is not valid JSON: {e}", path.display()))?;
            if cfg.url.trim().is_empty() || cfg.token.trim().is_empty() {
                Ok(None)
            } else {
                Ok(Some(cfg))
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("Could not read {}: {err}", path.display())),
    }
}

fn normalize_url(raw: &str) -> Result<String, String> {
    let url = raw.trim().trim_end_matches('/').to_string();
    if url.is_empty() {
        return Ok(url);
    }
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Host URL must start with http:// or https://.".to_string());
    }
    Ok(url)
}

fn config_payload(config: Option<&RemoteConfig>) -> String {
    match config {
        Some(cfg) => json!({
            "configured": true,
            "url": cfg.url,
            "token": cfg.token
        }),
        None => json!({
            "configured": false,
            "url": "",
            "token": ""
        }),
    }
    .to_string()
}

fn response_payload(cache: CacheFile, configured: bool, ok: bool, message: &str) -> String {
    let document = cache
        .document
        .clone()
        .map(|doc| normalize_document(Some(doc)).unwrap_or_else(|_| empty_document()))
        .unwrap_or_else(empty_document);
    let exists = cache.document.is_some() || cache.revision > 0 || cache.pending;
    json!({
        "exists": exists,
        "revision": cache.revision,
        "updatedAt": cache.updated_at,
        "document": document,
        "pending": cache.pending,
        "remote": true,
        "sync": {
            "configured": configured,
            "ok": ok,
            "message": message,
            "lastSyncedAt": cache.last_synced_at,
            "lastError": cache.last_sync_error
        }
    })
    .to_string()
}

fn build_client(connect_ms: u64, total_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(connect_ms))
        .timeout(Duration::from_secs(total_secs))
        .user_agent(format!("RemoteSuppleCompanion/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("Could not start the HTTP client: {e}"))
}

fn network_error(err: reqwest::Error) -> String {
    if err.is_connect() || err.is_timeout() {
        "Could not reach the host. Check the URL and that the host service is running.".to_string()
    } else {
        format!("Host request failed: {err}")
    }
}

async fn fetch_remote(client: &reqwest::Client, cfg: &RemoteConfig) -> Result<RemoteStore, String> {
    let resp = client
        .get(format!("{}/api/v1/store", cfg.url))
        .bearer_auth(&cfg.token)
        .send()
        .await
        .map_err(network_error)?;
    let status = resp.status();
    if status.as_u16() == 401 {
        return Err("The host rejected the token.".to_string());
    }
    if !status.is_success() {
        return Err(format!("Host returned HTTP {}.", status.as_u16()));
    }
    let store: RemoteStore = resp
        .json()
        .await
        .map_err(|e| format!("Host returned invalid data: {e}"))?;
    if let Some(doc) = store.document.clone() {
        normalize_document(Some(doc))?;
    }
    Ok(store)
}

async fn put_remote(
    client: &reqwest::Client,
    cfg: &RemoteConfig,
    base_revision: u64,
    document: &Value,
) -> Result<RemoteStore, PutFailure> {
    let body = json!({
        "baseRevision": base_revision,
        "document": document
    });
    let resp = client
        .put(format!("{}/api/v1/store", cfg.url))
        .bearer_auth(&cfg.token)
        .json(&body)
        .send()
        .await
        .map_err(|e| PutFailure::Failed(network_error(e)))?;
    let status = resp.status();
    if status.as_u16() == 401 {
        return Err(PutFailure::Failed("The host rejected the token.".to_string()));
    }
    if status.as_u16() == 409 {
        let value: Value = resp
            .json()
            .await
            .map_err(|e| PutFailure::Failed(format!("Host returned an invalid conflict response: {e}")))?;
        let current: RemoteStore = serde_json::from_value(
            value.get("current").cloned().unwrap_or(Value::Null),
        )
        .map_err(|e| PutFailure::Failed(format!("Host conflict data is invalid: {e}")))?;
        if let Some(doc) = current.document.clone() {
            normalize_document(Some(doc)).map_err(PutFailure::Failed)?;
        }
        return Err(PutFailure::Conflict(current));
    }
    if !status.is_success() {
        return Err(PutFailure::Failed(format!(
            "Host returned HTTP {}.",
            status.as_u16()
        )));
    }
    let saved: RemoteStore = resp
        .json()
        .await
        .map_err(|e| PutFailure::Failed(format!("Host returned invalid data: {e}")))?;
    Ok(saved)
}

async fn import_remote(
    client: &reqwest::Client,
    cfg: &RemoteConfig,
    base_revision: u64,
    document: &Value,
) -> Result<RemoteStore, PutFailure> {
    let body = json!({
        "baseRevision": base_revision,
        "data": document
    });
    let resp = client
        .post(format!("{}/api/v1/import", cfg.url))
        .bearer_auth(&cfg.token)
        .json(&body)
        .send()
        .await
        .map_err(|e| PutFailure::Failed(network_error(e)))?;
    let status = resp.status();
    if status.as_u16() == 401 {
        return Err(PutFailure::Failed("The host rejected the token.".to_string()));
    }
    if status.as_u16() == 409 {
        let value: Value = resp
            .json()
            .await
            .map_err(|e| PutFailure::Failed(format!("Host returned an invalid conflict response: {e}")))?;
        let current: RemoteStore = serde_json::from_value(
            value.get("current").cloned().unwrap_or(Value::Null),
        )
        .map_err(|e| PutFailure::Failed(format!("Host conflict data is invalid: {e}")))?;
        if let Some(doc) = current.document.clone() {
            normalize_document(Some(doc)).map_err(PutFailure::Failed)?;
        }
        return Err(PutFailure::Conflict(current));
    }
    if !status.is_success() {
        let message = resp
            .json::<Value>()
            .await
            .ok()
            .and_then(|value| value.get("message").and_then(Value::as_str).map(str::to_string))
            .unwrap_or_else(|| format!("Host returned HTTP {}.", status.as_u16()));
        return Err(PutFailure::Failed(message));
    }
    let saved: RemoteStore = resp
        .json()
        .await
        .map_err(|e| PutFailure::Failed(format!("Host returned invalid data: {e}")))?;
    Ok(saved)
}

fn item_timestamp(value: &Value) -> String {
    value
        .get("updatedAt")
        .and_then(Value::as_str)
        .or_else(|| value.get("savedAt").and_then(Value::as_str))
        .unwrap_or("")
        .to_string()
}

fn should_replace(old_ts: &str, old_value: &Value, new_ts: &str, new_value: &Value) -> bool {
    if new_ts != old_ts {
        return new_ts > old_ts;
    }
    let new_text = serde_json::to_string(new_value).unwrap_or_default();
    let old_text = serde_json::to_string(old_value).unwrap_or_default();
    new_text > old_text
}

fn merge_documents(local: &Value, remote: &Value) -> Value {
    let mut order: Vec<String> = Vec::new();
    let mut chars: HashMap<String, (String, Value)> = HashMap::new();
    let mut tombs: HashMap<String, (String, Value)> = HashMap::new();

    for doc in [local, remote] {
        if let Some(list) = doc.get("characters").and_then(Value::as_array) {
            for item in list {
                let Some(id) = item.get("id").and_then(Value::as_str) else {
                    continue;
                };
                let ts = item_timestamp(item);
                match chars.get(id) {
                    Some((old_ts, old_value)) => {
                        if should_replace(old_ts, old_value, &ts, item) {
                            chars.insert(id.to_string(), (ts, item.clone()));
                        }
                    }
                    None => {
                        order.push(id.to_string());
                        chars.insert(id.to_string(), (ts, item.clone()));
                    }
                }
            }
        }
        if let Some(list) = doc.get("tombstones").and_then(Value::as_array) {
            for item in list {
                let Some(id) = item.get("id").and_then(Value::as_str) else {
                    continue;
                };
                let ts = item_timestamp(item);
                match tombs.get(id) {
                    Some((old_ts, old_value)) => {
                        if should_replace(old_ts, old_value, &ts, item) {
                            tombs.insert(id.to_string(), (ts, item.clone()));
                        }
                    }
                    None => {
                        tombs.insert(id.to_string(), (ts, item.clone()));
                    }
                }
            }
        }
    }

    let mut characters = Vec::new();
    let mut live_ids: HashMap<String, bool> = HashMap::new();
    for id in &order {
        let Some((char_ts, char_value)) = chars.get(id) else {
            continue;
        };
        if let Some((tomb_ts, _)) = tombs.get(id) {
            if tomb_ts >= char_ts {
                continue;
            }
        }
        live_ids.insert(id.clone(), true);
        characters.push(char_value.clone());
    }

    let mut tombstones = Vec::new();
    for (id, (tomb_ts, tomb_value)) in &tombs {
        if let Some((char_ts, _)) = chars.get(id) {
            if char_ts > tomb_ts {
                continue;
            }
        }
        let _ = live_ids.get(id);
        tombstones.push(tomb_value.clone());
    }

    let schema = local
        .get("schema")
        .and_then(Value::as_u64)
        .or_else(|| remote.get("schema").and_then(Value::as_u64))
        .unwrap_or(1);
    json!({
        "schema": schema,
        "characters": characters,
        "tombstones": tombstones
    })
}

fn document_has_data(doc: &Value) -> bool {
    let has_chars = doc
        .get("characters")
        .and_then(Value::as_array)
        .map(|items| !items.is_empty())
        .unwrap_or(false);
    let has_tombs = doc
        .get("tombstones")
        .and_then(Value::as_array)
        .map(|items| !items.is_empty())
        .unwrap_or(false);
    has_chars || has_tombs
}

fn friendly_reqwest_error(err: &reqwest::Error) -> String {
    if err.is_connect() || err.is_timeout() {
        "Could not reach the host. Check the URL and that the host service is running.".to_string()
    } else {
        format!("Host request failed: {err}")
    }
}

#[tauri::command]
pub fn load_store(app: tauri::AppHandle) -> Result<String, String> {
    let cache = read_cache(&cache_path(&app)?)?;
    let configured = matches!(load_remote_config(&app), Ok(Some(_)));
    Ok(response_payload(cache, configured, false, "Loaded local cache."))
}

#[tauri::command]
pub async fn save_store(
    app: tauri::AppHandle,
    document: String,
    state: State<'_, RemoteState>,
) -> Result<String, String> {
    let parsed: Value =
        serde_json::from_str(&document).map_err(|e| format!("Could not read data to save: {e}"))?;
    let normalized = normalize_document(Some(parsed))?;

    let _guard = state.lock.lock().await;
    let path = cache_path(&app)?;
    let mut cache = read_cache(&path)?;
    cache.document = Some(normalized);
    cache.updated_at = Some(now_iso());
    cache.pending = true;
    write_cache_atomic(&path, &cache)?;
    let configured = matches!(load_remote_config(&app), Ok(Some(_)));
    Ok(response_payload(cache, configured, false, "Saved locally."))
}

#[tauri::command]
pub async fn sync_store(
    app: tauri::AppHandle,
    state: State<'_, RemoteState>,
) -> Result<String, String> {
    let _guard = state.lock.lock().await;
    let path = cache_path(&app)?;
    let mut cache = read_cache(&path)?;

    let cfg = match load_remote_config(&app) {
        Ok(Some(cfg)) => cfg,
        Ok(None) => return Ok(response_payload(cache, false, false, "No host configured.")),
        Err(err) => {
            cache.last_sync_error = Some(err.clone());
            let _ = write_cache_atomic(&path, &cache);
            return Ok(response_payload(cache, false, false, &err));
        }
    };

    let client = match build_client(2000, 8) {
        Ok(client) => client,
        Err(err) => {
            cache.last_sync_error = Some(err.clone());
            let _ = write_cache_atomic(&path, &cache);
            return Ok(response_payload(cache, true, false, &err));
        }
    };

    let mut remote = match fetch_remote(&client, &cfg).await {
        Ok(remote) => remote,
        Err(err) => {
            cache.last_sync_error = Some(err.clone());
            let _ = write_cache_atomic(&path, &cache);
            return Ok(response_payload(cache, true, false, &err));
        }
    };

    for _ in 0..4 {
        if cache.pending {
            let local_doc = normalize_document(cache.document.clone())?;
            let merged = match remote.document.clone() {
                Some(remote_doc) => merge_documents(&local_doc, &normalize_document(Some(remote_doc))?),
                None => local_doc,
            };
            match put_remote(&client, &cfg, remote.revision, &merged).await {
                Ok(saved) => {
                    cache.revision = saved.revision;
                    cache.updated_at = saved.updated_at;
                    cache.document = saved.document;
                    cache.pending = false;
                    cache.last_synced_at = Some(now_iso());
                    cache.last_sync_error = None;
                    write_cache_atomic(&path, &cache)?;
                    return Ok(response_payload(cache, true, true, "Synced with host."));
                }
                Err(PutFailure::Conflict(current)) => {
                    remote = current;
                    continue;
                }
                Err(PutFailure::Failed(err)) => {
                    cache.last_sync_error = Some(err.clone());
                    let _ = write_cache_atomic(&path, &cache);
                    return Ok(response_payload(cache, true, false, &err));
                }
            }
        }

        if let Some(remote_doc) = remote.document.clone() {
            cache.revision = remote.revision;
            cache.updated_at = remote.updated_at.clone();
            cache.document = Some(normalize_document(Some(remote_doc))?);
            cache.pending = false;
            cache.last_synced_at = Some(now_iso());
            cache.last_sync_error = None;
            write_cache_atomic(&path, &cache)?;
            return Ok(response_payload(cache, true, true, "Synced with host."));
        }

        let has_local_data = cache
            .document
            .as_ref()
            .map(document_has_data)
            .unwrap_or(false);
        if has_local_data {
            cache.pending = true;
            continue;
        }

        cache.revision = remote.revision;
        cache.updated_at = remote.updated_at.clone();
        cache.document = None;
        cache.pending = false;
        cache.last_synced_at = Some(now_iso());
        cache.last_sync_error = None;
        write_cache_atomic(&path, &cache)?;
        return Ok(response_payload(
            cache,
            true,
            true,
            "Connected. No data has been saved yet.",
        ));
    }

    let message = "The host data changed during sync. Try again.";
    cache.last_sync_error = Some(message.to_string());
    let _ = write_cache_atomic(&path, &cache);
    Ok(response_payload(cache, true, false, message))
}

#[tauri::command]
pub async fn remote_import_app_data(
    app: tauri::AppHandle,
    data: String,
    state: State<'_, RemoteState>,
) -> Result<String, String> {
    let raw: Value = serde_json::from_str(strip_bom(&data)).map_err(|_| {
        "That file is not valid JSON. Choose companion-data.json from the app-data folder.".to_string()
    })?;
    let document_value = raw.get("document").cloned().unwrap_or(raw);
    let imported = normalize_document(Some(document_value)).map_err(|_| {
        "That file does not contain Supple Companion app data. Choose companion-data.json from the app-data folder.".to_string()
    })?;

    let _guard = state.lock.lock().await;
    let cfg = load_remote_config(&app)?
        .ok_or_else(|| "Set the host URL and token first.".to_string())?;
    let client = build_client(2000, 20)?;
    let mut remote = fetch_remote(&client, &cfg).await?;

    for _ in 0..4 {
        let merged = match remote.document.clone() {
            Some(remote_doc) => {
                merge_documents(&imported, &normalize_document(Some(remote_doc))?)
            }
            None => imported.clone(),
        };
        match import_remote(&client, &cfg, remote.revision, &merged).await {
            Ok(saved) => {
                let count = saved
                    .document
                    .as_ref()
                    .and_then(|doc| doc.get("characters"))
                    .and_then(Value::as_array)
                    .map(|items| items.len())
                    .unwrap_or(0);
                let path = cache_path(&app)?;
                let mut cache = read_cache(&path)?;
                cache.revision = saved.revision;
                cache.updated_at = saved.updated_at;
                cache.document = saved.document;
                cache.pending = false;
                cache.last_synced_at = Some(now_iso());
                cache.last_sync_error = None;
                write_cache_atomic(&path, &cache)?;
                let message = format!(
                    "Uploaded app data to host. {} character{} synced.",
                    count,
                    if count == 1 { "" } else { "s" }
                );
                return Ok(response_payload(cache, true, true, &message));
            }
            Err(PutFailure::Conflict(current)) => {
                remote = current;
                continue;
            }
            Err(PutFailure::Failed(err)) => {
                return Err(err);
            }
        }
    }
    Err("The host data changed during upload. Try again.".to_string())
}

#[tauri::command]
pub fn remote_get_config(app: tauri::AppHandle) -> Result<String, String> {
    let cfg = load_remote_config(&app)?;
    Ok(config_payload(cfg.as_ref()))
}

#[tauri::command]
pub async fn remote_set_config(
    app: tauri::AppHandle,
    url: String,
    token: String,
    state: State<'_, RemoteState>,
) -> Result<String, String> {
    let url = normalize_url(&url)?;
    let token = token.trim().to_string();
    let _guard = state.lock.lock().await;
    let path = config_path(&app)?;
    if url.is_empty() && token.is_empty() {
        let _ = fs::remove_file(&path);
        return Ok(config_payload(None));
    }
    if url.is_empty() || token.is_empty() {
        return Err("Enter both a host URL and token.".to_string());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create {}: {e}", parent.display()))?;
    }
    let cfg = RemoteConfig { url, token };
    let text = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(&path, text).map_err(|e| format!("Could not save {}: {e}", path.display()))?;
    Ok(config_payload(Some(&cfg)))
}

#[tauri::command]
pub async fn remote_test(url: String, token: String) -> Result<String, String> {
    let url = match normalize_url(&url) {
        Ok(url) => url,
        Err(err) => return Ok(json!({ "ok": false, "message": err }).to_string()),
    };
    let token = token.trim().to_string();
    if url.is_empty() || token.is_empty() {
        return Ok(json!({ "ok": false, "message": "Enter both a host URL and token." }).to_string());
    }
    let client = match build_client(4000, 6) {
        Ok(client) => client,
        Err(err) => return Ok(json!({ "ok": false, "message": err }).to_string()),
    };
    let resp = match client
        .get(format!("{url}/api/v1/ping"))
        .bearer_auth(&token)
        .send()
        .await
    {
        Ok(resp) => resp,
        Err(err) => {
            return Ok(json!({ "ok": false, "message": friendly_reqwest_error(&err) }).to_string());
        }
    };
    let status = resp.status();
    if status.as_u16() == 401 {
        return Ok(json!({ "ok": false, "message": "The host rejected the token." }).to_string());
    }
    if !status.is_success() {
        return Ok(json!({
            "ok": false,
            "message": format!("Host returned HTTP {}.", status.as_u16())
        })
        .to_string());
    }
    let body: Value = resp.json().await.unwrap_or_else(|_| json!({}));
    let service = body
        .get("service")
        .and_then(Value::as_str)
        .unwrap_or("Supple Companion Host");
    let version = body.get("version").and_then(Value::as_str).unwrap_or("");
    let message = if version.is_empty() {
        format!("Connected to {service}.")
    } else {
        format!("Connected to {service} {version}.")
    };
    Ok(json!({
        "ok": true,
        "message": message,
        "service": service,
        "version": version
    })
    .to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_prefers_newer_character() {
        let local = json!({
            "schema": 1,
            "characters": [
                { "id": "a", "name": "Older", "updatedAt": "2026-12-24T10:00:00.000Z" }
            ],
            "tombstones": []
        });
        let remote = json!({
            "schema": 1,
            "characters": [
                { "id": "a", "name": "Newer", "updatedAt": "2026-12-24T11:00:00.000Z" },
                { "id": "b", "name": "Remote", "updatedAt": "2026-12-24T09:00:00.000Z" }
            ],
            "tombstones": []
        });
        let merged = merge_documents(&local, &remote);
        let chars = merged["characters"].as_array().unwrap();
        assert_eq!(chars.len(), 2);
        assert_eq!(chars[0]["name"], "Newer");
    }

    #[test]
    fn merge_keeps_newer_delete() {
        let local = json!({
            "schema": 1,
            "characters": [
                { "id": "a", "name": "Gone", "updatedAt": "2026-12-24T10:00:00.000Z" }
            ],
            "tombstones": []
        });
        let remote = json!({
            "schema": 1,
            "characters": [],
            "tombstones": [
                { "id": "a", "updatedAt": "2026-12-24T11:00:00.000Z" }
            ]
        });
        let merged = merge_documents(&local, &remote);
        assert_eq!(merged["characters"].as_array().unwrap().len(), 0);
        assert_eq!(merged["tombstones"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn url_requires_http_scheme() {
        assert!(normalize_url("192.168.1.5:47832").is_err());
        assert_eq!(
            normalize_url("http://192.168.1.5:47832/").unwrap(),
            "http://192.168.1.5:47832"
        );
    }
}
