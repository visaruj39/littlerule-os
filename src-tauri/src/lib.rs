use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::{Emitter, Manager};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::menu::{Menu, MenuItem};
use nvml_wrapper::Nvml;
use nvml_wrapper::enum_wrappers::device::TemperatureSensor;
use notify::{Event, EventKind, RecursiveMode, Watcher, recommended_watcher};
use sysinfo::System;

#[derive(Serialize)]
pub struct SystemInfo {
    pub os_family: String,
    pub os_name: String,
    pub arch: String,
}

fn sessions_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("sessions");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn wiki_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("wiki");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

#[derive(Serialize, Clone)]
pub struct WikiMeta {
    pub slug: String,
    pub title: String,
    pub size: u64,
    pub updated_at: u64,
}

#[derive(Serialize, Clone)]
pub struct WikiChangeEvent {
    pub slug: String,
    pub kind: String, // "modified" | "created" | "deleted"
}

#[derive(Serialize)]
pub struct WikiSearchHit {
    pub slug: String,
    pub title: String,
    pub snippet: String,
}

#[derive(Serialize, Clone)]
pub struct DiskInfo {
    pub name: String,
    pub mount: String,
    pub total_gb: f64,
    pub used_gb: f64,
    pub free_gb: f64,
    pub used_pct: f64,
}

#[derive(Serialize, Clone)]
pub struct GpuInfo {
    pub name: String,
    pub usage_pct: f64,
    pub temp_c: u32,
    pub memory_total_gb: f64,
    pub memory_used_gb: f64,
    pub memory_used_pct: f64,
}

fn get_gpu_info() -> Option<GpuInfo> {
    let nvml = Nvml::init().ok()?;
    let device = nvml.device_by_index(0).ok()?;
    let util = device.utilization_rates().ok()?;
    let temp = device.temperature(TemperatureSensor::Gpu).ok()?;
    let mem  = device.memory_info().ok()?;
    let name = device.name().unwrap_or_else(|_| "GPU".to_string());
    let total_gb = mem.total as f64 / 1_073_741_824.0;
    let used_gb  = mem.used  as f64 / 1_073_741_824.0;
    let used_pct = if mem.total > 0 {
        mem.used as f64 / mem.total as f64 * 100.0
    } else { 0.0 };
    Some(GpuInfo {
        name,
        usage_pct: util.gpu as f64,
        temp_c: temp,
        memory_total_gb: total_gb,
        memory_used_gb: used_gb,
        memory_used_pct: used_pct,
    })
}

#[derive(Serialize, Clone)]
pub struct SystemHealth {
    pub cpu_usage: f64,
    pub cpu_brand: String,
    pub cpu_cores: usize,
    pub cpu_temp_c: Option<f64>,  // None if OS/driver doesn't expose it
    pub memory_total_gb: f64,
    pub memory_used_gb: f64,
    pub memory_used_pct: f64,
    pub disks: Vec<DiskInfo>,
    pub gpu: Option<GpuInfo>,
}

/// Read CPU package temperature via sysinfo Components.
/// Returns None if the OS doesn't expose it (common on Windows without WMI drivers).
fn get_cpu_temp() -> Option<f64> {
    use sysinfo::Components;
    let components = Components::new_with_refreshed_list();
    // Look for a component whose label contains "Package" or "Tctl" or "CPU" (temp)
    let candidates = ["package", "tctl", "cpu package", "k10temp", "coretemp"];
    let mut best: Option<f64> = None;
    for comp in &components {
        let label = comp.label().to_lowercase();
        let matches = candidates.iter().any(|c| label.contains(c));
        if matches {
            let t = comp.temperature().unwrap_or(0.0) as f64;
            if t > 0.0 && t < 200.0 {
                best = Some(t);
                break;
            }
        }
    }
    // Fallback: any component with "cpu" or "core" in its label
    if best.is_none() {
        for comp in &components {
            let label = comp.label().to_lowercase();
            if label.contains("cpu") || label.contains("core") {
                let t = comp.temperature().unwrap_or(0.0) as f64;
                if t > 0.0 && t < 200.0 {
                    best = Some(t);
                    break;
                }
            }
        }
    }
    best
}

/// A single process entry for the process auditor tool.
#[derive(Serialize, Clone)]
pub struct ProcessEntry {
    pub pid: u32,
    pub name: String,
    pub cpu_pct: f64,
    pub mem_mb: f64,
    pub exe: String,
}

/// A Windows Event Log entry (Error/Critical only).
#[derive(Serialize, Clone)]
pub struct EventLogEntry {
    pub time: String,
    pub source: String,
    pub event_id: u32,
    pub message: String,
}

/// Result of an SFC scan or other long-running admin command.
#[derive(Serialize, Clone)]
pub struct CommandResult {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
}

/// Result of kill_process — includes whether it actually succeeded.
#[derive(Serialize, Clone)]
pub struct KillResult {
    pub pid: u32,
    pub name: String,
    pub success: bool,
    pub error: Option<String>,
}

mod commands {
    use super::*;

    #[tauri::command]
    pub fn get_system_info() -> SystemInfo {
        SystemInfo {
            os_family: std::env::consts::FAMILY.to_string(),
            os_name: std::env::consts::OS.to_string(),
            arch: std::env::consts::ARCH.to_string(),
        }
    }

    #[tauri::command]
    pub fn get_system_health() -> SystemHealth {
        let mut sys = System::new_all();
        // sysinfo requires two refreshes ~100ms apart for accurate CPU
        sys.refresh_cpu_usage();
        std::thread::sleep(std::time::Duration::from_millis(150));
        sys.refresh_all();

        // CPU
        let cpu_usage = sys.global_cpu_usage() as f64;
        let cpu_brand = sys.cpus().first()
            .map(|c| c.brand().to_string())
            .unwrap_or_else(|| "Unknown".to_string());
        let cpu_cores = sys.cpus().len();

        // Memory
        let mem_total = sys.total_memory();
        let mem_used  = sys.used_memory();
        let gb = |bytes: u64| (bytes as f64) / 1_073_741_824.0;
        let memory_used_pct = if mem_total > 0 {
            (mem_used as f64 / mem_total as f64) * 100.0
        } else {
            0.0
        };

        // Disks
        let mut disk_sys = sysinfo::Disks::new_with_refreshed_list();
        disk_sys.refresh(true);
        let disks = disk_sys.iter().map(|d| {
            let total = d.total_space();
            let free  = d.available_space();
            let used  = total.saturating_sub(free);
            let used_pct = if total > 0 {
                (used as f64 / total as f64) * 100.0
            } else {
                0.0
            };
            DiskInfo {
                name: d.name().to_string_lossy().to_string(),
                mount: d.mount_point().to_string_lossy().to_string(),
                total_gb: gb(total),
                used_gb: gb(used),
                free_gb: gb(free),
                used_pct,
            }
        }).collect();

        SystemHealth {
            cpu_usage,
            cpu_brand,
            cpu_cores,
            cpu_temp_c: get_cpu_temp(),
            memory_total_gb: gb(mem_total),
            memory_used_gb: gb(mem_used),
            memory_used_pct,
            disks,
            gpu: get_gpu_info(),
        }
    }

    /// Append JSONL lines to a session file (hotcache flush).
    #[tauri::command]
    pub fn append_session_lines(
        app: tauri::AppHandle,
        session_id: String,
        lines: Vec<String>,
    ) -> Result<(), String> {
        let file = sessions_dir(&app)?.join(format!("{}.jsonl", session_id));
        let mut f = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&file)
            .map_err(|e| e.to_string())?;
        for line in &lines {
            writeln!(f, "{}", line).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Read all JSONL lines from a session file.
    #[tauri::command]
    pub fn load_session(
        app: tauri::AppHandle,
        session_id: String,
    ) -> Result<Vec<String>, String> {
        let file = sessions_dir(&app)?.join(format!("{}.jsonl", session_id));
        if !file.exists() {
            return Ok(vec![]);
        }
        let content = fs::read_to_string(&file).map_err(|e| e.to_string())?;
        Ok(content
            .lines()
            .filter(|l| !l.trim().is_empty())
            .map(String::from)
            .collect())
    }

    /// Overwrite the session index file.
    #[tauri::command]
    pub fn save_session_index(app: tauri::AppHandle, data: String) -> Result<(), String> {
        let file = sessions_dir(&app)?.join("index.json");
        fs::write(&file, data).map_err(|e| e.to_string())
    }

    /// Read the session index file.
    #[tauri::command]
    pub fn load_session_index(app: tauri::AppHandle) -> Result<String, String> {
        let file = sessions_dir(&app)?.join("index.json");
        if !file.exists() {
            return Ok("[]".to_string());
        }
        fs::read_to_string(&file).map_err(|e| e.to_string())
    }

    /// Delete a session JSONL file.
    #[tauri::command]
    pub fn delete_session(app: tauri::AppHandle, session_id: String) -> Result<(), String> {
        let file = sessions_dir(&app)?.join(format!("{}.jsonl", session_id));
        if file.exists() {
            fs::remove_file(&file).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    // ── Wiki commands ──────────────────────────────────────────────────

    /// Extract title from the first `# heading` in markdown content.
    fn extract_title(content: &str, slug: &str) -> String {
        for line in content.lines() {
            let trimmed = line.trim();
            if let Some(heading) = trimmed.strip_prefix("# ") {
                let title = heading.trim();
                if !title.is_empty() {
                    return title.to_string();
                }
            }
        }
        slug.replace('-', " ")
    }

    /// List all wiki pages with metadata.
    #[tauri::command]
    pub fn list_wiki_pages(app: tauri::AppHandle) -> Result<Vec<WikiMeta>, String> {
        let dir = wiki_dir(&app)?;
        let mut pages: Vec<WikiMeta> = Vec::new();

        let entries = fs::read_dir(&dir).map_err(|e| e.to_string())?;
        for entry in entries {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("md") {
                continue;
            }
            let slug = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_string();
            let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
            let updated_at = meta
                .modified()
                .map_err(|e| e.to_string())?
                .duration_since(UNIX_EPOCH)
                .map_err(|e| e.to_string())?
                .as_millis() as u64;
            let content = fs::read_to_string(&path).unwrap_or_default();
            let title = extract_title(&content, &slug);

            pages.push(WikiMeta {
                slug,
                title,
                size: meta.len(),
                updated_at,
            });
        }

        pages.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(pages)
    }

    /// Read a single wiki page by slug.
    #[tauri::command]
    pub fn read_wiki_page(app: tauri::AppHandle, slug: String) -> Result<String, String> {
        let file = wiki_dir(&app)?.join(format!("{}.md", slug));
        if !file.exists() {
            return Err(format!("Wiki page '{}' not found", slug));
        }
        fs::read_to_string(&file).map_err(|e| e.to_string())
    }

    /// Create or overwrite a wiki page.
    #[tauri::command]
    pub fn write_wiki_page(
        app: tauri::AppHandle,
        slug: String,
        content: String,
    ) -> Result<WikiMeta, String> {
        let file = wiki_dir(&app)?.join(format!("{}.md", slug));
        fs::write(&file, &content).map_err(|e| e.to_string())?;
        let meta = fs::metadata(&file).map_err(|e| e.to_string())?;
        let updated_at = meta
            .modified()
            .map_err(|e| e.to_string())?
            .duration_since(UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_millis() as u64;
        let title = extract_title(&content, &slug);
        Ok(WikiMeta {
            slug,
            title,
            size: meta.len(),
            updated_at,
        })
    }

    /// Delete a wiki page by slug.
    #[tauri::command]
    pub fn delete_wiki_page(app: tauri::AppHandle, slug: String) -> Result<(), String> {
        let file = wiki_dir(&app)?.join(format!("{}.md", slug));
        if file.exists() {
            fs::remove_file(&file).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Full-text search across all wiki pages (case-insensitive substring match).
    #[tauri::command]
    pub fn search_wiki(
        app: tauri::AppHandle,
        query: String,
    ) -> Result<Vec<WikiSearchHit>, String> {
        let dir = wiki_dir(&app)?;
        let query_lower = query.to_lowercase();
        let mut hits: Vec<WikiSearchHit> = Vec::new();

        let entries = fs::read_dir(&dir).map_err(|e| e.to_string())?;
        for entry in entries {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("md") {
                continue;
            }
            let content = fs::read_to_string(&path).unwrap_or_default();
            let content_lower = content.to_lowercase();
            if let Some(pos) = content_lower.find(&query_lower) {
                let slug = path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or_default()
                    .to_string();
                let title = extract_title(&content, &slug);
                // Extract a snippet around the match (safe for multi-byte UTF-8)
                let snap_start = pos.saturating_sub(40);
                let snap_end = (pos + query.len() + 80).min(content.len());
                // Adjust to valid char boundaries
                let safe_start = content.floor_char_boundary(snap_start);
                let safe_end = content.ceil_char_boundary(snap_end);
                let snippet = content[safe_start..safe_end].replace('\n', " ");
                hits.push(WikiSearchHit {
                    slug,
                    title,
                    snippet,
                });
            }
        }

        Ok(hits)
    }

    /// Send a test OS notification (for development/testing).
    #[tauri::command]
    pub fn send_test_notification(app: tauri::AppHandle) -> Result<(), String> {
        use tauri_plugin_notification::NotificationExt;
        app.notification()
            .builder()
            .title("🔔 LittleRule OS — ทดสอบ Notification")
            .body("ระบบ Notification ทำงานปกติครับ นายสามารถรับแจ้งเตือนได้แล้ว")
            .show()
            .map_err(|e| e.to_string())
    }

    // ── Skills export commands ─────────────────────────────────────────

    fn skills_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("skills");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(dir)
    }

    /// Write a skill file at a relative path inside the skills folder.
    /// Creates parent directories as needed.
    #[tauri::command]
    pub fn write_skill_file(
        app: tauri::AppHandle,
        relative_path: String,
        content: String,
    ) -> Result<String, String> {
        let base = skills_dir(&app)?;
        // Prevent path traversal: reject any ".." component
        if relative_path.contains("..") {
            return Err("Path traversal not allowed".to_string());
        }
        let full = base.join(&relative_path);
        if let Some(parent) = full.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(&full, content.as_bytes()).map_err(|e| e.to_string())?;
        Ok(full.to_string_lossy().to_string())
    }

    /// Return the absolute path to the skills folder.
    #[tauri::command]
    pub fn get_skills_dir(app: tauri::AppHandle) -> Result<String, String> {
        Ok(skills_dir(&app)?.to_string_lossy().to_string())
    }

    /// Open the skills folder in the system file explorer.
    #[tauri::command]
    pub fn open_skills_folder(app: tauri::AppHandle) -> Result<(), String> {
        let dir = skills_dir(&app)?;
        #[cfg(target_os = "windows")]
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
        #[cfg(target_os = "linux")]
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ── VS Code Instructions export commands ───────────────────────────

    /// Write an instructions file to an arbitrary absolute path (Documents/AI-Context/...).
    /// Validates the path is inside the user's Documents folder for safety.
    #[tauri::command]
    pub fn write_instructions_file(
        app: tauri::AppHandle,
        absolute_path: String,
        content: String,
    ) -> Result<(), String> {
        // Security: path must be inside the user's documents directory
        let docs_dir = app
            .path()
            .document_dir()
            .map_err(|e| e.to_string())?;
        let target = std::path::Path::new(&absolute_path);
        if !target.starts_with(&docs_dir) {
            return Err("Path must be inside the Documents folder".to_string());
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(target, content.as_bytes()).map_err(|e| e.to_string())
    }

    /// Read an instructions file; returns empty string if it doesn't exist.
    #[tauri::command]
    pub fn read_instructions_file(
        app: tauri::AppHandle,
        absolute_path: String,
    ) -> Result<String, String> {
        let docs_dir = app
            .path()
            .document_dir()
            .map_err(|e| e.to_string())?;
        let target = std::path::Path::new(&absolute_path);
        if !target.starts_with(&docs_dir) {
            return Err("Path must be inside the Documents folder".to_string());
        }
        if !target.exists() {
            return Ok(String::new());
        }
        fs::read_to_string(target).map_err(|e| e.to_string())
    }

    /// Return the path to ~/Documents/AI-Context/
    #[tauri::command]
    pub fn get_instructions_dir(app: tauri::AppHandle) -> Result<String, String> {
        let dir = app
            .path()
            .document_dir()
            .map_err(|e| e.to_string())?
            .join("AI-Context");
        Ok(dir.to_string_lossy().to_string())
    }

    /// Open ~/Documents/AI-Context/ in the file explorer.
    #[tauri::command]
    pub fn open_instructions_folder(app: tauri::AppHandle) -> Result<(), String> {
        let dir = app
            .path()
            .document_dir()
            .map_err(|e| e.to_string())?
            .join("AI-Context");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        #[cfg(target_os = "windows")]
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
        #[cfg(target_os = "linux")]
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Open the wiki folder in the system file explorer.
    #[tauri::command]
    pub fn open_wiki_folder(app: tauri::AppHandle) -> Result<(), String> {
        let dir = wiki_dir(&app)?;
        #[cfg(target_os = "windows")]
        std::process::Command::new("explorer")
            .arg(dir)
            .spawn()
            .map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        std::process::Command::new("open")
            .arg(dir)
            .spawn()
            .map_err(|e| e.to_string())?;
        #[cfg(target_os = "linux")]
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Rename a wiki page (rename the .md file and return updated meta).
    #[tauri::command]
    pub fn rename_wiki_page(
        app: tauri::AppHandle,
        old_slug: String,
        new_slug: String,
    ) -> Result<WikiMeta, String> {
        if new_slug.trim().is_empty() {
            return Err("Slug ไม่สามารถเป็นค่าว่างได้".to_string());
        }
        let dir = wiki_dir(&app)?;
        let old_file = dir.join(format!("{}.md", old_slug));
        let new_file = dir.join(format!("{}.md", new_slug));
        if !old_file.exists() {
            return Err(format!("Wiki page '{}' not found", old_slug));
        }
        if new_file.exists() {
            return Err(format!("ชื่อ '{}' มีอยู่แล้ว", new_slug));
        }
        fs::rename(&old_file, &new_file).map_err(|e| e.to_string())?;
        let content = fs::read_to_string(&new_file).unwrap_or_default();
        let title = extract_title(&content, &new_slug);
        let meta = fs::metadata(&new_file).map_err(|e| e.to_string())?;
        let updated_at = meta
            .modified()
            .map_err(|e| e.to_string())?
            .duration_since(UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_millis() as u64;
        Ok(WikiMeta { slug: new_slug, title, size: meta.len(), updated_at })
    }

    // ── Edge TTS ───────────────────────────────────────────────────────────

    /// Synthesise speech via Microsoft Edge TTS neural voices.
    /// Connects to the Edge TTS WebSocket endpoint, sends SSML, and returns
    /// the resulting audio as a base64-encoded MP3 string.
    ///
    /// Compute the Sec-MS-GEC token required by Edge TTS since late 2024.
    /// Algorithm: SHA-256 of (rounded_windows_ticks + TrustedClientToken), uppercased hex.
    fn make_sec_ms_gec() -> String {
        use sha2::{Digest, Sha256};
        use std::time::{SystemTime, UNIX_EPOCH};

        const WIN_EPOCH_OFFSET: u64 = 11_644_473_600; // seconds between 1601-01-01 and 1970-01-01
        const TRUSTED_TOKEN: &str = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";

        let unix_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();

        // Convert to Windows file time (100-nanosecond intervals since 1601-01-01)
        let ticks: u64 = (unix_secs + WIN_EPOCH_OFFSET).saturating_mul(10_000_000);
        // Round down to nearest 3-second boundary
        let rounded: u64 = ticks - (ticks % 3_000_000_000);

        let input = format!("{}{}", rounded, TRUSTED_TOKEN);
        let hash = Sha256::digest(input.as_bytes());
        hash.iter().map(|b| format!("{:02X}", b)).collect()
    }

    /// Security: voice name is sanitised to alphanumeric + hyphens + dots only.
    /// User text is XML-escaped before embedding in SSML.
    #[tauri::command]
    pub async fn synthesize_speech(text: String, voice: String) -> Result<String, String> {
        use base64::Engine;
        use futures_util::{SinkExt, StreamExt};
        use tokio_tungstenite::{
            connect_async, tungstenite::client::IntoClientRequest, tungstenite::Message,
        };

        if text.trim().is_empty() {
            return Ok(String::new());
        }

        // Sanitise voice: allow only alphanumeric, hyphens, dots (e.g. "th-TH-PremwadeeNeural")
        let voice_name: String = voice
            .chars()
            .filter(|c| c.is_alphanumeric() || *c == '-' || *c == '.')
            .take(60)
            .collect();
        let voice_name = if voice_name.is_empty() {
            "th-TH-PremwadeeNeural".to_string()
        } else {
            voice_name
        };

        let connection_id = uuid::Uuid::new_v4().simple().to_string();
        let request_id    = uuid::Uuid::new_v4().simple().to_string();

        let url = format!(
            "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1\
             ?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4&ConnectionId={}",
            connection_id
        );

        // Build request with browser-like headers (server validates Origin + User-Agent)
        let mut request = url
            .into_client_request()
            .map_err(|e| format!("Invalid URL: {}", e))?;
        {
            let h = request.headers_mut();
            h.insert("Origin",
                "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold".parse().expect("static"));
            h.insert("User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
                 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0"
                    .parse().expect("static"));
            h.insert("Accept-Encoding", "gzip, deflate, br".parse().expect("static"));
            h.insert("Accept-Language", "en-US,en;q=0.9,th;q=0.8".parse().expect("static"));
            h.insert("Cache-Control", "no-cache".parse().expect("static"));
            h.insert("Pragma", "no-cache".parse().expect("static"));
            // Required since late 2024: time-based GEC authentication token
            h.insert("Sec-MS-GEC", make_sec_ms_gec().parse().map_err(|e| format!("GEC header: {}", e))?);
            h.insert("Sec-MS-GEC-Version", "1-130.0.2849.68".parse().expect("static"));
        }

        let (mut ws, _) = connect_async(request)
            .await
            .map_err(|e| format!("Edge TTS connect: {}", e))?;

        // 1. Speech config (output format: 48 kbps MP3)
        let speech_config = concat!(
            "Content-Type:application/json; charset=utf-8\r\n",
            "Path:speech.config\r\n\r\n",
            r#"{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"true"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}"#
        );
        ws.send(Message::Text(speech_config.into()))
            .await
            .map_err(|e| e.to_string())?;

        // 2. SSML — XML-escape user text to prevent injection
        let escaped = text
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;");

        // Derive xml:lang from voice name prefix (e.g. "th-TH-PremwadeeNeural" → "th-TH")
        let xml_lang: String = voice_name
            .splitn(3, '-')
            .take(2)
            .collect::<Vec<_>>()
            .join("-");
        let xml_lang = if xml_lang.len() == 5 { xml_lang } else { "th-TH".to_string() };

        let ssml = format!(
            "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='{}'>\
             <voice name='{}'>{}</voice></speak>",
            xml_lang, voice_name, escaped
        );
        let ssml_msg = format!(
            "X-RequestId:{}\r\nContent-Type:application/ssml+xml\r\nPath:ssml\r\n\r\n{}",
            request_id, ssml
        );
        ws.send(Message::Text(ssml_msg.into()))
            .await
            .map_err(|e| e.to_string())?;

        // 3. Collect audio chunks from binary frames
        //    Frame format: 2-byte BE header length | header bytes | audio bytes
        let mut audio: Vec<u8> = Vec::new();
        loop {
            match ws.next().await {
                Some(Ok(Message::Binary(data))) => {
                    if data.len() > 2 {
                        let header_len = u16::from_be_bytes([data[0], data[1]]) as usize;
                        let audio_start = 2 + header_len;
                        if audio_start < data.len() {
                            let header =
                                std::str::from_utf8(&data[2..audio_start]).unwrap_or("");
                            if header.contains("Path:audio") {
                                audio.extend_from_slice(&data[audio_start..]);
                            }
                        }
                    }
                }
                Some(Ok(Message::Text(t))) => {
                    if t.contains("Path:turn.end") {
                        break;
                    }
                }
                Some(Err(e)) => return Err(format!("WebSocket error: {}", e)),
                None => break,
                _ => {}
            }
        }

        Ok(base64::engine::general_purpose::STANDARD.encode(&audio))
    }

    // ── Diagnostic / AI Agent tools ────────────────────────────────────────
    /// Return the top 20 processes sorted by CPU usage (descending).
    /// Falls back to memory sort if CPU data is unavailable.
    /// Security: read-only snapshot; no process is modified.
    #[tauri::command]
    pub fn get_top_processes() -> Vec<ProcessEntry> {
        let mut sys = System::new_all();
        sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);

        let mut entries: Vec<ProcessEntry> = sys
            .processes()
            .values()
            .map(|p| {
                let exe = p
                    .exe()
                    .map(|e| e.to_string_lossy().to_string())
                    .unwrap_or_default();
                ProcessEntry {
                    pid: p.pid().as_u32(),
                    name: p.name().to_string_lossy().to_string(),
                    cpu_pct: p.cpu_usage() as f64,
                    mem_mb: p.memory() as f64 / 1_048_576.0,
                    exe,
                }
            })
            .collect();

        // Primary sort: CPU desc; secondary: memory desc
        entries.sort_by(|a, b| {
            b.cpu_pct
                .partial_cmp(&a.cpu_pct)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then(
                    b.mem_mb
                        .partial_cmp(&a.mem_mb)
                        .unwrap_or(std::cmp::Ordering::Equal),
                )
        });
        entries.truncate(20);
        entries
    }

    /// Retrieve the last 50 Error/Critical entries from the Windows System
    /// and Application event logs via PowerShell (read-only).
    /// On non-Windows targets returns an empty list.
    #[tauri::command]
    pub fn get_windows_event_errors() -> Result<Vec<EventLogEntry>, String> {
        #[cfg(not(target_os = "windows"))]
        {
            return Ok(vec![]);
        }
        #[cfg(target_os = "windows")]
        {
            // PowerShell one-liner: query System + Application logs for Error/Critical,
            // last 24 hours, limited to 50 entries, output as JSON.
            let ps_script = r#"
$cutoff = (Get-Date).AddHours(-24)
$logs = @('System','Application')
$entries = foreach ($log in $logs) {
    Get-WinEvent -LogName $log -ErrorAction SilentlyContinue |
    Where-Object { $_.Level -le 2 -and $_.TimeCreated -ge $cutoff } |
    Select-Object -First 25 TimeCreated,
        @{n='Source';e={$_.ProviderName}},
        Id,
        @{n='Msg';e={$_.Message -replace "`r`n"," " | Select-Object -First 1}}
}
$entries |
  Sort-Object TimeCreated -Descending |
  Select-Object -First 50 |
  ConvertTo-Json -Compress
"#;

            let output = std::process::Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
                .output()
                .map_err(|e| format!("PowerShell launch error: {}", e))?;

            let raw = String::from_utf8_lossy(&output.stdout).to_string();
            if raw.trim().is_empty() {
                return Ok(vec![]);
            }

            // PowerShell may return a single object (not array) — normalise.
            let json_str = if raw.trim().starts_with('[') {
                raw.clone()
            } else {
                format!("[{}]", raw.trim())
            };

            #[derive(Deserialize)]
            struct PsEntry {
                #[serde(rename = "TimeCreated")]
                time_created: Option<serde_json::Value>,
                #[serde(rename = "Source")]
                source: Option<String>,
                #[serde(rename = "Id")]
                id: Option<u32>,
                #[serde(rename = "Msg")]
                msg: Option<String>,
            }

            let parsed: Vec<PsEntry> =
                serde_json::from_str(&json_str).unwrap_or_default();

            let entries = parsed
                .into_iter()
                .map(|e| EventLogEntry {
                    time: e
                        .time_created
                        .map(|v| v.to_string().trim_matches('"').to_string())
                        .unwrap_or_default(),
                    source: e.source.unwrap_or_default(),
                    event_id: e.id.unwrap_or(0),
                    message: e
                        .msg
                        .unwrap_or_default()
                        .chars()
                        .take(300)
                        .collect(),
                })
                .collect();
            Ok(entries)
        }
    }

    /// Decode a UTF-16LE byte buffer (as produced by Windows console output
    /// redirection) into a String, stripping a leading BOM if present.
    #[cfg(target_os = "windows")]
    fn decode_utf16le(bytes: &[u8]) -> String {
        let data = if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
            &bytes[2..]
        } else {
            bytes
        };
        let units: Vec<u16> = data
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16_lossy(&units)
    }

    /// Run `sfc /scannow` elevated. Triggers a UAC prompt via PowerShell
    /// `Start-Process -Verb RunAs`; this command **blocks** until the scan
    /// finishes (can take several minutes). If the user declines the UAC
    /// prompt, returns a non-zero exit code with the cancellation message.
    /// Security: runs the fixed `sfc /scannow` command. The only interpolated
    /// value is an app-controlled temp file path — no user input is used.
    #[tauri::command]
    pub fn run_sfc_scan() -> Result<CommandResult, String> {
        #[cfg(not(target_os = "windows"))]
        {
            return Err("sfc /scannow is only available on Windows".to_string());
        }
        #[cfg(target_os = "windows")]
        {
            // sfc cannot be captured directly when elevated (it runs in a
            // separate console), so the elevated process redirects its output
            // to a temp file that this process reads back afterwards.
            let temp_out = std::env::temp_dir().join("lr_sfc_result.txt");
            let temp_path_str = temp_out.to_string_lossy().to_string();
            // Clear any stale result from a previous run.
            let _ = fs::remove_file(&temp_out);

            // Launch sfc elevated. Start-Process shows the UAC dialog; -Wait
            // blocks until the elevated cmd exits; -PassThru exposes its code.
            let ps_script = format!(
                "$ErrorActionPreference='Stop'; \
                 try {{ $p = Start-Process -FilePath cmd \
                 -ArgumentList '/c sfc /scannow > \"{}\"' \
                 -Verb RunAs -Wait -PassThru; exit $p.ExitCode }} \
                 catch {{ Write-Error $_.Exception.Message; exit 1 }}",
                temp_path_str
            );

            let output = std::process::Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
                .output()
                .map_err(|e| format!("Failed to launch sfc: {}", e))?;

            let exit_code = output.status.code().unwrap_or(-1);

            // sfc writes its console output as UTF-16LE; decode accordingly.
            let stdout = if temp_out.exists() {
                match fs::read(&temp_out) {
                    Ok(bytes) => decode_utf16le(&bytes),
                    Err(e) => format!("(could not read sfc output: {})", e),
                }
            } else {
                String::new()
            };
            let stderr = String::from_utf8_lossy(&output.stderr).to_string();

            Ok(CommandResult { exit_code, stdout, stderr })
        }
    }

    /// Kill a process by PID. This is a destructive action — the Angular UI
    /// must show a confirmation dialog before invoking this command.
    /// Security: only accepts an explicit PID; no shell injection possible.
    #[tauri::command]
    pub fn kill_process(pid: u32, name: String) -> KillResult {
        let mut sys = System::new();
        sys.refresh_processes(sysinfo::ProcessesToUpdate::All, false);

        let pid_sysinfo = sysinfo::Pid::from_u32(pid);
        if let Some(process) = sys.process(pid_sysinfo) {
            let killed = process.kill();
            KillResult {
                pid,
                name,
                success: killed,
                error: if killed { None } else { Some("Process did not respond to kill signal".to_string()) },
            }
        } else {
            KillResult {
                pid,
                name,
                success: false,
                error: Some(format!("PID {} not found", pid)),
            }
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            commands::get_system_info,
            commands::get_system_health,
            commands::send_test_notification,
            commands::append_session_lines,
            commands::load_session,
            commands::save_session_index,
            commands::load_session_index,
            commands::delete_session,
            commands::list_wiki_pages,
            commands::read_wiki_page,
            commands::write_wiki_page,
            commands::delete_wiki_page,
            commands::search_wiki,
            commands::open_wiki_folder,
            commands::rename_wiki_page,
            commands::write_skill_file,
            commands::get_skills_dir,
            commands::open_skills_folder,
            commands::write_instructions_file,
            commands::read_instructions_file,
            commands::get_instructions_dir,
            commands::open_instructions_folder,
            commands::get_top_processes,
            commands::get_windows_event_errors,
            commands::run_sfc_scan,
            commands::kill_process,
            commands::synthesize_speech,
        ])
        .setup(|app| {
            // ── System Tray ───────────────────────────────────────────────
            let open_item = MenuItem::with_id(app, "open", "เปิด LittleRule OS", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "ออกจากโปรแกรม", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&open_item, &quit_item])?;

            let _tray = TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .tooltip("LittleRule OS")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(win) = app.get_webview_window("main") {
                            let visible = win.is_visible().unwrap_or(false);
                            if visible {
                                let _ = win.hide();
                            } else {
                                let _ = win.show();
                                let _ = win.set_focus();
                            }
                        }
                    }
                })
                .build(app)?;

            // Intercept window close → hide to tray instead of quitting
            let main_win = app.get_webview_window("main").unwrap();
            let win_clone = main_win.clone();
            main_win.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = win_clone.hide();
                }
            });

            let app_handle = app.handle().clone();

            // Start wiki file watcher in a background thread
            std::thread::spawn(move || {
                // Build the wiki dir path without creating it (app may not be ready yet)
                let wiki_path = match app_handle.path().app_data_dir() {
                    Ok(dir) => dir.join("wiki"),
                    Err(_) => return,
                };

                // Ensure the directory exists before watching
                let _ = fs::create_dir_all(&wiki_path);

                let handle = app_handle.clone();
                let mut watcher = match recommended_watcher(move |res: notify::Result<Event>| {
                    let Ok(event) = res else { return };

                    let kind_str = match event.kind {
                        EventKind::Create(_) => "created",
                        EventKind::Modify(_) => "modified",
                        EventKind::Remove(_) => "deleted",
                        _ => return,
                    };

                    for path in &event.paths {
                        if path.extension().and_then(|e| e.to_str()) != Some("md") {
                            continue;
                        }
                        let slug = path
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .unwrap_or_default()
                            .to_string();

                        let payload = WikiChangeEvent {
                            slug,
                            kind: kind_str.to_string(),
                        };
                        let _ = handle.emit("wiki://changed", payload);
                    }
                }) {
                    Ok(w) => w,
                    Err(_) => return,
                };

                if watcher.watch(&wiki_path, RecursiveMode::NonRecursive).is_err() {
                    return;
                }

                // Keep the watcher alive
                loop {
                    std::thread::sleep(std::time::Duration::from_secs(60));
                }
            });

            // ── System health monitor ──────────────────────────────────────
            {
                let monitor_handle = app.handle().clone();
                std::thread::spawn(move || {
                    use tauri_plugin_notification::NotificationExt;

                    // Cooldown map: alert_id → last_notified Instant
                    // Prevents spamming the same alert repeatedly.
                    let cooldowns: Arc<Mutex<HashMap<String, Instant>>> =
                        Arc::new(Mutex::new(HashMap::new()));

                    const POLL_SECS: u64 = 10;
                    const COOLDOWN_SECS: u64 = 300; // 5 minutes per alert
                    const CPU_THRESHOLD: f32 = 90.0;
                    const MEM_THRESHOLD: f64 = 85.0;
                    const DISK_FREE_MIN_GB: f64 = 10.0;
                    const GPU_TEMP_THRESHOLD: u32 = 85;
                    const GPU_USAGE_THRESHOLD: f64 = 95.0;

                    let mut sys = System::new_all();

                    loop {
                        std::thread::sleep(Duration::from_secs(POLL_SECS));

                        sys.refresh_cpu_usage();
                        std::thread::sleep(Duration::from_millis(150));
                        sys.refresh_all();

                        let mut alerts: Vec<(String, String, String)> = Vec::new(); // (id, title, body)

                        // CPU alert
                        let cpu = sys.global_cpu_usage();
                        if cpu >= CPU_THRESHOLD {
                            alerts.push((
                                "cpu".to_string(),
                                "🔥 CPU ทำงานหนักมาก".to_string(),
                                format!("CPU ตอนนี้ {:.0}% ครับ — มีโปรแกรมค้างอยู่ไหม?", cpu),
                            ));
                        }

                        // Memory alert
                        let mem_total = sys.total_memory();
                        let mem_used  = sys.used_memory();
                        if mem_total > 0 {
                            let mem_pct = (mem_used as f64 / mem_total as f64) * 100.0;
                            if mem_pct >= MEM_THRESHOLD {
                                let free_gb = (mem_total - mem_used) as f64 / 1_073_741_824.0;
                                alerts.push((
                                    "mem".to_string(),
                                    "⚠️ RAM ใกล้เต็มแล้ว".to_string(),
                                    format!("เหลือเพียง {:.1} GB ครับ", free_gb),
                                ));
                            }
                        }

                        // Disk alerts
                        let mut disk_sys = sysinfo::Disks::new_with_refreshed_list();
                        disk_sys.refresh(true);
                        let disks: Vec<DiskInfo> = disk_sys.iter().map(|d| {
                            let total = d.total_space();
                            let free  = d.available_space();
                            let used  = total.saturating_sub(free);
                            let gb = |b: u64| b as f64 / 1_073_741_824.0;
                            DiskInfo {
                                name: d.name().to_string_lossy().to_string(),
                                mount: d.mount_point().to_string_lossy().to_string(),
                                total_gb: gb(total),
                                used_gb: gb(used),
                                free_gb: gb(free),
                                used_pct: if total > 0 { used as f64 / total as f64 * 100.0 } else { 0.0 },
                            }
                        }).collect();

                        for disk in &disks {
                            if disk.free_gb < DISK_FREE_MIN_GB {
                                alerts.push((
                                    format!("disk-{}", disk.mount),
                                    format!("💾 Drive {} ใกล้เต็ม", disk.mount),
                                    format!("เหลือแค่ {:.1} GB แล้วครับ", disk.free_gb),
                                ));
                            }
                        }

                        let gb = |b: u64| b as f64 / 1_073_741_824.0;
                        let mem_pct = if mem_total > 0 {
                            mem_used as f64 / mem_total as f64 * 100.0
                        } else { 0.0 };

                        // GPU snapshot (NVIDIA via NVML; None for non-NVIDIA)
                        let gpu = get_gpu_info();

                        // GPU alerts
                        if let Some(ref g) = gpu {
                            if g.temp_c >= GPU_TEMP_THRESHOLD {
                                alerts.push((
                                    "gpu-temp".to_string(),
                                    "🌡️ GPU ร้อนเกินไป".to_string(),
                                    format!("GPU อุณหภูมิ {}°C ครับ — เช็คพัดลมด้วยนะครับ", g.temp_c),
                                ));
                            }
                            if g.usage_pct >= GPU_USAGE_THRESHOLD {
                                alerts.push((
                                    "gpu-usage".to_string(),
                                    "⚡ GPU ทำงานหนักมาก".to_string(),
                                    format!("GPU ใช้งาน {:.0}% แล้วครับ", g.usage_pct),
                                ));
                            }
                        }

                        // Emit FULL SystemHealth so both title bar and System page use the same snapshot
                        let cpu_temp = get_cpu_temp();

                        // CPU temperature alert
                        const CPU_TEMP_THRESHOLD: f64 = 90.0;
                        if let Some(t) = cpu_temp {
                            if t >= CPU_TEMP_THRESHOLD {
                                alerts.push((
                                    "cpu-temp".to_string(),
                                    "🌡️ CPU ร้อนเกินไป".to_string(),
                                    format!("CPU อุณหภูมิ {:.0}°C ครับ — เช็คพัดลมระบายความร้อนด้วยนะครับ", t),
                                ));
                            }
                        }

                        let health = SystemHealth {
                            cpu_usage: cpu as f64,
                            cpu_brand: sys.cpus().first().map(|c| c.brand().to_string())
                                .unwrap_or_else(|| "Unknown".to_string()),
                            cpu_cores: sys.cpus().len(),
                            cpu_temp_c: cpu_temp,
                            memory_total_gb: gb(mem_total),
                            memory_used_gb: gb(mem_used),
                            memory_used_pct: mem_pct,
                            disks,
                            gpu,
                        };
                        let has_alert = !alerts.is_empty();
                        let _ = monitor_handle.emit("system://health", serde_json::json!({
                            "health": health,
                            "has_alert": has_alert,
                        }));

                        // Send OS notifications (with cooldown)
                        let now = Instant::now();
                        let mut cd = cooldowns.lock().unwrap();
                        for (id, title, body) in alerts {
                            let last = cd.get(&id).copied();
                            let should_notify = last.map_or(true, |t| {
                                now.duration_since(t).as_secs() >= COOLDOWN_SECS
                            });
                            if should_notify {
                                let _ = monitor_handle
                                    .notification()
                                    .builder()
                                    .title(&title)
                                    .body(&body)
                                    .show();
                                cd.insert(id, now);
                            }
                        }
                    }
                });
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running LittleRule OS");
}
