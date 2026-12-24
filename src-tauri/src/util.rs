use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use anyhow::{Context, Result, anyhow};
use futures_util::StreamExt;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;

/// Windows process creation flag: don't open a console window for child processes.
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;
pub const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;

/// Root data folder: %LOCALAPPDATA%\Capsmith (or CAPSMITH_DATA_DIR, so tests never touch real data)
pub fn app_dir() -> PathBuf {
    if let Some(d) = std::env::var_os("CAPSMITH_DATA_DIR").filter(|d| !d.is_empty()) {
        let dir = PathBuf::from(d);
        let _ = std::fs::create_dir_all(&dir);
        return dir;
    }
    let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Capsmith");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub fn sub_dir(name: &str) -> PathBuf {
    let d = app_dir().join(name);
    let _ = std::fs::create_dir_all(&d);
    d
}

pub fn models_dir() -> PathBuf {
    sub_dir("models")
}
pub fn tools_dir() -> PathBuf {
    sub_dir("tools")
}
pub fn cache_dir() -> PathBuf {
    sub_dir("cache")
}

/// Last-modified time in ms since the Unix epoch (0 if unknown).
pub fn mtime_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Identifies a specific version of a file: changes whenever the file is rewritten.
pub fn file_stamp(path: &str) -> String {
    let p = Path::new(path);
    let size = std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    format!("{path}|{size}|{}", mtime_ms(p))
}

/// Preview proxies are a disposable cache: drop ones unused for `max_age_days` and keep the
/// total under `max_bytes` (oldest first).
pub fn prune_cache(max_age_days: u64, max_bytes: u64) {
    let Ok(rd) = std::fs::read_dir(cache_dir()) else { return };
    let now = std::time::SystemTime::now();
    let mut files: Vec<(PathBuf, u64, std::time::SystemTime)> = rd
        .flatten()
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            if !m.is_file() {
                return None;
            }
            let used = m.accessed().or_else(|_| m.modified()).ok()?;
            Some((e.path(), m.len(), used))
        })
        .collect();
    files.retain(|(p, _, used)| {
        let old = now.duration_since(*used).map(|d| d.as_secs() > max_age_days * 86400).unwrap_or(false);
        if old {
            let _ = std::fs::remove_file(p);
        }
        !old
    });
    files.sort_by_key(|f| f.2);
    let mut total: u64 = files.iter().map(|f| f.1).sum();
    for (p, len, _) in files {
        if total <= max_bytes {
            break;
        }
        if std::fs::remove_file(&p).is_ok() {
            total -= len;
        }
    }
}

/// Writes a file in one step (temp file + rename), so a crash or a full disk mid-write can't
/// leave a half-written project behind.
pub fn write_atomic(path: &Path, contents: &[u8]) -> std::io::Result<()> {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    std::fs::write(&tmp, contents)?;
    if std::fs::rename(&tmp, path).is_err() {
        // target briefly locked for renaming (virus scanner, cloud sync): write it directly
        let r = std::fs::write(path, contents);
        let _ = std::fs::remove_file(&tmp);
        return r;
    }
    Ok(())
}

pub fn cache_size() -> u64 {
    std::fs::read_dir(cache_dir())
        .map(|rd| rd.flatten().filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum())
        .unwrap_or(0)
}

pub fn clear_cache() -> u64 {
    let mut freed = 0;
    if let Ok(rd) = std::fs::read_dir(cache_dir()) {
        for e in rd.flatten() {
            if let Ok(m) = e.metadata() {
                if m.is_file() && std::fs::remove_file(e.path()).is_ok() {
                    freed += m.len();
                }
            }
        }
    }
    freed
}

/// A tokio command that never flashes a console window.
pub fn command(program: &Path, low_priority: bool) -> tokio::process::Command {
    let mut c = tokio::process::Command::new(program);
    let mut flags = CREATE_NO_WINDOW;
    if low_priority {
        flags |= BELOW_NORMAL_PRIORITY_CLASS;
    }
    #[cfg(windows)]
    c.creation_flags(flags);
    let _ = flags;
    c.kill_on_drop(true);
    c
}

#[derive(Clone, Serialize)]
pub struct DownloadProgress {
    pub id: String,
    pub file: String,
    pub downloaded: u64,
    pub total: u64,
    pub done: bool,
    pub error: Option<String>,
}

/// Downloads `url` to `dest`, resuming from `dest.part` if present.
/// Emits `download-progress` events tagged with `id`.
/// `base`/`grand_total` let several files report as one combined progress bar.
pub async fn download_file(
    app: &AppHandle,
    id: &str,
    url: &str,
    dest: &Path,
    base: u64,
    grand_total: u64,
    cancel: Arc<AtomicBool>,
) -> Result<u64> {
    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let part = dest.with_extension(format!(
        "{}.part",
        dest.extension().and_then(|e| e.to_str()).unwrap_or("bin")
    ));
    let mut have = tokio::fs::metadata(&part).await.map(|m| m.len()).unwrap_or(0);

    let client = reqwest::Client::builder()
        .user_agent("Capsmith/0.1")
        .build()?;
    let mut req = client.get(url);
    if have > 0 {
        req = req.header("Range", format!("bytes={have}-"));
    }
    let resp = req.send().await.context("download request failed")?;
    let status = resp.status();
    if !(status.is_success()) {
        return Err(anyhow!("server returned {status} for {url}"));
    }
    if status.as_u16() != 206 {
        // Server ignored the range request: start over.
        have = 0;
    }
    let len = resp.content_length().unwrap_or(0) + have;
    let mut file = if have > 0 {
        tokio::fs::OpenOptions::new().append(true).open(&part).await?
    } else {
        tokio::fs::File::create(&part).await?
    };
    let file_name = dest
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let total = if grand_total > 0 { grand_total } else { len };
    let mut stream = resp.bytes_stream();
    let mut downloaded = have;
    let mut last_emit = std::time::Instant::now();
    while let Some(chunk) = stream.next().await {
        if cancel.load(Ordering::Relaxed) {
            file.flush().await.ok();
            return Err(anyhow!("cancelled"));
        }
        let chunk = chunk.context("network error while downloading")?;
        file.write_all(&chunk).await?;
        downloaded += chunk.len() as u64;
        if last_emit.elapsed().as_millis() > 150 {
            last_emit = std::time::Instant::now();
            let _ = app.emit(
                "download-progress",
                DownloadProgress {
                    id: id.to_string(),
                    file: file_name.clone(),
                    downloaded: base + downloaded,
                    total,
                    done: false,
                    error: None,
                },
            );
        }
    }
    file.flush().await?;
    drop(file);
    // A connection that closes early can end the stream without an error: keep the .part file
    // (the next attempt resumes it) instead of installing a truncated model.
    if len > 0 && downloaded < len {
        return Err(anyhow!("download of {file_name} ended early ({downloaded} of {len} bytes); try again to resume"));
    }
    tokio::fs::rename(&part, dest).await?;
    Ok(downloaded)
}

/// Limits the current (backend) process to `max_threads` logical cores and optionally lowers
/// its priority. Returns a guard that restores the previous state when dropped.
pub struct ProcessLimitGuard {
    #[allow(dead_code)]
    prev_mask: usize,
    #[allow(dead_code)]
    changed: bool,
}

impl ProcessLimitGuard {
    pub fn apply(max_threads: usize, low_priority: bool) -> Self {
        #[cfg(windows)]
        unsafe {
            use windows_sys::Win32::System::Threading::*;
            let h = GetCurrentProcess();
            let mut proc_mask: usize = 0;
            let mut sys_mask: usize = 0;
            let mut changed = false;
            if GetProcessAffinityMask(h, &mut proc_mask, &mut sys_mask) != 0 {
                let total = sys_mask.count_ones() as usize;
                if max_threads > 0 && max_threads < total {
                    let mut new_mask = 0usize;
                    let mut count = 0;
                    for bit in 0..usize::BITS {
                        if count >= max_threads {
                            break;
                        }
                        if sys_mask & (1usize << bit) != 0 {
                            new_mask |= 1usize << bit;
                            count += 1;
                        }
                    }
                    if SetProcessAffinityMask(h, new_mask) != 0 {
                        changed = true;
                    }
                }
            }
            if low_priority {
                SetPriorityClass(h, BELOW_NORMAL_PRIORITY_CLASS);
            }
            return Self { prev_mask: proc_mask, changed };
        }
        #[allow(unreachable_code)]
        Self { prev_mask: 0, changed: false }
    }
}

impl Drop for ProcessLimitGuard {
    fn drop(&mut self) {
        #[cfg(windows)]
        unsafe {
            use windows_sys::Win32::System::Threading::*;
            let h = GetCurrentProcess();
            if self.changed && self.prev_mask != 0 {
                SetProcessAffinityMask(h, self.prev_mask);
            }
            SetPriorityClass(h, NORMAL_PRIORITY_CLASS);
        }
    }
}

pub fn logical_cores() -> usize {
    num_cpus::get()
}
