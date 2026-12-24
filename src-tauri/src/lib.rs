pub mod export;
pub mod ffmpeg;
mod fonts;
mod hw;
mod parakeet;
pub mod models;
pub mod transcribe;
pub mod util;

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Manager, State};

type CmdResult<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

#[derive(Default)]
pub struct AppState {
    downloads: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// decoded 16 kHz audio, keyed by media path + file version
    audio: Mutex<HashMap<String, Arc<Vec<f32>>>>,
    transcriber: Arc<transcribe::Transcriber>,
    exporter: export::Exporter,
    hw: Arc<hw::HwMonitor>,
}

// ------------------------------------------------------------------ ffmpeg

#[tauri::command]
async fn ffmpeg_status() -> ffmpeg::FfmpegStatus {
    ffmpeg::status().await
}

#[tauri::command]
async fn ffmpeg_install(app: AppHandle, state: State<'_, AppState>) -> CmdResult<ffmpeg::FfmpegStatus> {
    let cancel = Arc::new(AtomicBool::new(false));
    state.downloads.lock().insert("ffmpeg".into(), cancel.clone());
    let r = ffmpeg::install(&app, cancel).await;
    state.downloads.lock().remove("ffmpeg");
    r.map_err(err)?;
    Ok(ffmpeg::status().await)
}

#[tauri::command]
fn cancel_download(id: String, state: State<'_, AppState>) {
    if let Some(c) = state.downloads.lock().get(&id) {
        c.store(true, Ordering::Relaxed);
    }
}

// ------------------------------------------------------------------ media

#[tauri::command]
async fn probe_media(path: String) -> CmdResult<ffmpeg::MediaInfo> {
    ffmpeg::probe(&path).await.map_err(err)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AudioData {
    peaks: Vec<u8>,
    peaks_per_sec: usize,
    duration: f64,
}

/// Decoded audio for a file, cached per file version (shared by the waveform and transcription).
async fn audio_for(path: &str, state: &AppState) -> CmdResult<Arc<Vec<f32>>> {
    let key = util::file_stamp(path);
    if let Some(s) = state.audio.lock().get(&key).cloned() {
        if !s.is_empty() {
            return Ok(s);
        }
    }
    let s = Arc::new(ffmpeg::extract_audio_16k(path).await.map_err(err)?);
    let mut map = state.audio.lock();
    // keep memory bounded: only the most recent few files
    if map.len() >= 3 {
        map.clear();
    }
    map.insert(key, s.clone());
    Ok(s)
}

#[tauri::command]
async fn load_audio(path: String, state: State<'_, AppState>) -> CmdResult<AudioData> {
    let samples = audio_for(&path, &state).await?;
    let per_sec = 100;
    let peaks = ffmpeg::peaks(&samples, per_sec);
    Ok(AudioData { peaks, peaks_per_sec: per_sec, duration: samples.len() as f64 / 16000.0 })
}

#[tauri::command]
async fn frame_times(path: String, start_time: f64) -> CmdResult<Vec<f64>> {
    ffmpeg::frame_times(&path, start_time).await.map_err(err)
}

#[tauri::command]
async fn detect_scenes(app: AppHandle, path: String, duration: f64, threshold: f64, low_priority: bool) -> CmdResult<Vec<f64>> {
    ffmpeg::detect_scenes(&app, &path, duration, threshold, low_priority).await.map_err(err)
}

#[tauri::command]
async fn make_proxy(app: AppHandle, info: ffmpeg::MediaInfo) -> CmdResult<String> {
    ffmpeg::make_proxy(&app, &info).await.map_err(err)
}

// ------------------------------------------------------------------ models

#[tauri::command]
fn list_models() -> Vec<models::ModelStatus> {
    models::list()
}

#[tauri::command]
async fn download_model(app: AppHandle, id: String, state: State<'_, AppState>) -> CmdResult<()> {
    let cancel = Arc::new(AtomicBool::new(false));
    state.downloads.lock().insert(id.clone(), cancel.clone());
    let r = models::download(&app, &id, cancel).await;
    state.downloads.lock().remove(&id);
    r.map_err(err)
}

#[tauri::command]
fn delete_model(id: String, state: State<'_, AppState>) -> CmdResult<()> {
    state.transcriber.unload();
    models::delete(&id).map_err(err)
}

// ------------------------------------------------------------------ transcription

#[tauri::command]
async fn transcribe(
    app: AppHandle,
    path: String,
    request: transcribe::TranscribeRequest,
    state: State<'_, AppState>,
) -> CmdResult<transcribe::TranscribeResult> {
    // reset here rather than in run(), so cancelling while the audio is still being decoded counts
    state.transcriber.cancel.store(false, Ordering::Relaxed);
    let samples = audio_for(&path, &state).await?;
    let tr = state.transcriber.clone();
    tauri::async_runtime::spawn_blocking(move || tr.run(Some(&app), &samples, &request))
        .await
        .map_err(err)?
        .map_err(err)
}

#[tauri::command]
fn cancel_transcribe(state: State<'_, AppState>) {
    state.transcriber.cancel.store(true, Ordering::Relaxed);
}

#[tauri::command]
fn unload_model(state: State<'_, AppState>) {
    state.transcriber.unload();
}

// ------------------------------------------------------------------ system

/// Runs off the main thread: the GPU query can take a few ms and the main thread also serves
/// the video stream to the player.
#[tauri::command]
async fn hw_stats(state: State<'_, AppState>) -> CmdResult<hw::HwStats> {
    let hw = state.hw.clone();
    tauri::async_runtime::spawn_blocking(move || hw.sample()).await.map_err(err)
}

#[tauri::command]
async fn list_fonts() -> Vec<fonts::FontFamily> {
    tauri::async_runtime::spawn_blocking(fonts::list).await.unwrap_or_default()
}

#[tauri::command]
fn logical_cores() -> usize {
    util::logical_cores()
}

// ------------------------------------------------------------------ export

#[tauri::command]
fn export_prepare(width: u32, height: u32, state: State<'_, AppState>) -> CmdResult<String> {
    state.exporter.prepare(width, height).map_err(err)
}

/// Raw binary IPC: body = RGBA bytes; headers carry job id, frame index and optional crop rect.
#[tauri::command]
async fn export_frame(request: tauri::ipc::Request<'_>, state: State<'_, AppState>) -> CmdResult<()> {
    let h = request.headers();
    let get = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    let job_id = get("x-job").ok_or("missing job")?;
    let index: u32 = get("x-index").and_then(|s| s.parse().ok()).ok_or("missing index")?;
    let rect = match (get("x-rx"), get("x-ry"), get("x-rw"), get("x-rh")) {
        (Some(x), Some(y), Some(w), Some(hh)) => Some((
            x.parse().unwrap_or(0),
            y.parse().unwrap_or(0),
            w.parse().unwrap_or(0),
            hh.parse().unwrap_or(0),
        )),
        _ => None,
    };
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw frame bytes".into());
    };
    let bytes = bytes.clone();
    let job = state.exporter.get(&job_id).map_err(err)?;
    export::push_frame(job, index, rect, bytes).await.map_err(err)
}

#[tauri::command]
async fn export_run(
    app: AppHandle,
    job_id: String,
    segments: Vec<export::Segment>,
    settings: export::EncodeSettings,
    state: State<'_, AppState>,
) -> CmdResult<String> {
    let job = state.exporter.get(&job_id).map_err(err)?;
    let r = export::run(Some(app), job_id.clone(), job, segments, settings).await;
    state.exporter.cleanup(&job_id);
    r.map_err(err)
}

#[tauri::command]
fn export_cancel(job_id: String, state: State<'_, AppState>) {
    state.exporter.cleanup(&job_id);
}

// ------------------------------------------------------------------ files

#[tauri::command]
fn read_text_file(path: String) -> CmdResult<String> {
    std::fs::read_to_string(&path).map_err(err)
}

#[tauri::command]
fn write_text_file(path: String, contents: String) -> CmdResult<()> {
    if let Some(p) = std::path::Path::new(&path).parent() {
        let _ = std::fs::create_dir_all(p);
    }
    util::write_atomic(std::path::Path::new(&path), contents.as_bytes()).map_err(err)
}

#[tauri::command]
fn file_exists(path: String) -> bool {
    std::path::Path::new(&path).exists()
}

fn data_file(name: &str) -> CmdResult<std::path::PathBuf> {
    if name.contains(['/', '\\']) || name.contains("..") {
        return Err("invalid name".into());
    }
    Ok(util::sub_dir("data").join(name))
}

#[tauri::command]
fn app_data_read(name: String) -> CmdResult<Option<String>> {
    let p = data_file(&name)?;
    if !p.is_file() {
        return Ok(None);
    }
    std::fs::read_to_string(p).map(Some).map_err(err)
}

#[tauri::command]
fn app_data_write(name: String, contents: String) -> CmdResult<()> {
    util::write_atomic(&data_file(&name)?, contents.as_bytes()).map_err(err)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DataFile {
    name: String,
    mtime_ms: u64,
}

/// Autosave files in the data folder.
#[tauri::command]
fn autosave_list() -> Vec<DataFile> {
    let Ok(rd) = std::fs::read_dir(util::sub_dir("data")) else { return Vec::new() };
    rd.flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            (e.path().is_file() && is_autosave(&name)).then(|| DataFile { mtime_ms: util::mtime_ms(&e.path()), name })
        })
        .collect()
}

fn is_autosave(name: &str) -> bool {
    name.starts_with("autosave-") && name.ends_with(".capsmith")
}

/// Removes an autosave; with `archive` it is moved to `data\old-autosaves` instead of deleted.
#[tauri::command]
fn autosave_remove(name: String, archive: bool) -> CmdResult<()> {
    if !is_autosave(&name) {
        return Err("not an autosave".into());
    }
    let p = data_file(&name)?;
    if !p.is_file() {
        return Ok(());
    }
    if archive {
        let dir = util::sub_dir("data").join("old-autosaves");
        std::fs::create_dir_all(&dir).map_err(err)?;
        std::fs::rename(&p, dir.join(&name)).map_err(err)
    } else {
        std::fs::remove_file(&p).map_err(err)
    }
}

#[tauri::command]
fn cache_size() -> u64 {
    util::cache_size()
}

#[tauri::command]
fn clear_cache() -> u64 {
    util::clear_cache()
}

#[tauri::command]
fn app_dir() -> String {
    util::app_dir().display().to_string()
}

/// Points ONNX Runtime (loaded dynamically) and DirectML at the folder that ships them:
/// next to the executable when installed, or `.tools/runtime` during development.
pub fn setup_runtime_dlls() {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            candidates.push(d.to_path_buf());
            candidates.push(d.join("resources"));
        }
    }
    #[cfg(debug_assertions)]
    candidates.push(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.tools/runtime"));
    for dir in candidates {
        let dll = dir.join("onnxruntime.dll");
        if dll.is_file() {
            // SAFETY: called once at startup before any other threads exist.
            unsafe { std::env::set_var("ORT_DYLIB_PATH", &dll) };
            #[cfg(windows)]
            unsafe {
                use std::os::windows::ffi::OsStrExt;
                let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
                windows_sys::Win32::System::LibraryLoader::SetDllDirectoryW(wide.as_ptr());
            }
            break;
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    setup_runtime_dlls();
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .setup(|app| {
            // clean up stale export temp folders from crashed sessions
            let _ = std::fs::remove_dir_all(util::cache_dir().join("export"));
            // preview proxies are disposable: drop ones unused for 7 days, cap the folder at 4 GB
            std::thread::spawn(|| util::prune_cache(7, 4 << 30));
            let _ = app.get_webview_window("main");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ffmpeg_status,
            ffmpeg_install,
            cancel_download,
            probe_media,
            load_audio,
            frame_times,
            detect_scenes,
            make_proxy,
            list_models,
            download_model,
            delete_model,
            transcribe,
            cancel_transcribe,
            unload_model,
            hw_stats,
            list_fonts,
            logical_cores,
            export_prepare,
            export_frame,
            export_run,
            export_cancel,
            read_text_file,
            write_text_file,
            file_exists,
            app_data_read,
            app_data_write,
            autosave_list,
            autosave_remove,
            app_dir,
            cache_size,
            clear_cache,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Capsmith");
}
