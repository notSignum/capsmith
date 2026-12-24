//! FFmpeg discovery/installation, media probing, audio extraction, frame timing,
//! scene-cut detection and preview proxies.

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use anyhow::{Context, Result, anyhow};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};

use crate::util;

const FFMPEG_ZIP_URL: &str = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";

#[derive(Clone, Debug, Serialize, Default)]
pub struct FfmpegStatus {
    pub found: bool,
    pub ffmpeg: Option<String>,
    pub ffprobe: Option<String>,
    pub version: Option<String>,
    /// "bundled" (installed by Capsmith) or "system" (found on PATH)
    pub source: Option<String>,
    pub has_nvenc: bool,
}

#[derive(Clone, Debug, Default)]
pub struct FfmpegPaths {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
}

fn bundled_dir() -> PathBuf {
    util::tools_dir().join("ffmpeg")
}

fn find_on_path(exe: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        let p = dir.join(exe);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

pub fn locate() -> Option<(FfmpegPaths, &'static str)> {
    let b = bundled_dir();
    let (bf, bp) = (b.join("ffmpeg.exe"), b.join("ffprobe.exe"));
    if bf.is_file() && bp.is_file() {
        return Some((FfmpegPaths { ffmpeg: bf, ffprobe: bp }, "bundled"));
    }
    if let (Some(f), Some(p)) = (find_on_path("ffmpeg.exe"), find_on_path("ffprobe.exe")) {
        return Some((FfmpegPaths { ffmpeg: f, ffprobe: p }, "system"));
    }
    None
}

pub fn paths() -> Result<FfmpegPaths> {
    locate()
        .map(|(p, _)| p)
        .ok_or_else(|| anyhow!("FFmpeg is not installed. Install it from Settings → FFmpeg."))
}

pub async fn status() -> FfmpegStatus {
    let Some((p, source)) = locate() else {
        return FfmpegStatus::default();
    };
    let mut st = FfmpegStatus {
        found: true,
        ffmpeg: Some(p.ffmpeg.display().to_string()),
        ffprobe: Some(p.ffprobe.display().to_string()),
        source: Some(source.to_string()),
        ..Default::default()
    };
    if let Ok(out) = util::command(&p.ffmpeg, false).arg("-version").output().await {
        let s = String::from_utf8_lossy(&out.stdout);
        st.version = s.lines().next().map(|l| {
            l.trim_start_matches("ffmpeg version ")
                .split(" Copyright")
                .next()
                .unwrap_or(l)
                .to_string()
        });
    }
    if let Ok(out) = util::command(&p.ffmpeg, false)
        .args(["-hide_banner", "-encoders"])
        .output()
        .await
    {
        // Standard FFmpeg builds always list NVENC; it only works with an NVIDIA GPU + driver.
        st.has_nvenc = String::from_utf8_lossy(&out.stdout).contains("h264_nvenc") && nvenc_works(&p.ffmpeg).await;
    }
    st
}

/// Encodes a few black frames with h264_nvenc once per FFmpeg binary to see if the GPU path
/// really works on this machine (AMD/Intel GPUs, missing drivers, remote sessions...).
async fn nvenc_works(ffmpeg: &std::path::Path) -> bool {
    static CACHE: parking_lot::Mutex<Option<(PathBuf, bool)>> = parking_lot::Mutex::new(None);
    if let Some((p, ok)) = CACHE.lock().clone() {
        if p == ffmpeg {
            return ok;
        }
    }
    let test = util::command(ffmpeg, false)
        .args([
            "-hide_banner", "-loglevel", "error", "-nostdin", "-f", "lavfi", "-i", "color=c=black:s=256x256:r=30",
            "-frames:v", "3", "-c:v", "h264_nvenc", "-f", "null", "-",
        ])
        .output();
    let ok = matches!(tokio::time::timeout(std::time::Duration::from_secs(15), test).await, Ok(Ok(o)) if o.status.success());
    *CACHE.lock() = Some((ffmpeg.to_path_buf(), ok));
    ok
}

/// Downloads a static FFmpeg build into Capsmith's tools folder.
pub async fn install(app: &AppHandle, cancel: Arc<AtomicBool>) -> Result<()> {
    let dir = bundled_dir();
    std::fs::create_dir_all(&dir)?;
    let zip_path = util::cache_dir().join("ffmpeg-download.zip");
    util::download_file(app, "ffmpeg", FFMPEG_ZIP_URL, &zip_path, 0, 0, cancel).await?;
    let dir2 = dir.clone();
    let zp = zip_path.clone();
    tokio::task::spawn_blocking(move || -> Result<()> {
        let f = std::fs::File::open(&zp)?;
        let mut zip = zip::ZipArchive::new(f)?;
        let mut found = 0;
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i)?;
            let name = entry.name().replace('\\', "/");
            let file = name.rsplit('/').next().unwrap_or("").to_lowercase();
            if name.contains("/bin/") && (file == "ffmpeg.exe" || file == "ffprobe.exe") {
                let mut out = std::fs::File::create(dir2.join(&file))?;
                std::io::copy(&mut entry, &mut out)?;
                found += 1;
            }
        }
        if found < 2 {
            return Err(anyhow!("downloaded archive did not contain ffmpeg.exe/ffprobe.exe"));
        }
        Ok(())
    })
    .await??;
    let _ = std::fs::remove_file(&zip_path);
    let _ = app.emit(
        "download-progress",
        util::DownloadProgress {
            id: "ffmpeg".into(),
            file: "ffmpeg".into(),
            downloaded: 1,
            total: 1,
            done: true,
            error: None,
        },
    );
    Ok(())
}

// ---------------------------------------------------------------- probing

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct MediaInfo {
    pub path: String,
    pub container: String,
    pub duration: f64,
    pub start_time: f64,
    pub size_bytes: u64,
    /// last-modified time of the file (ms since epoch); with size it identifies this version of the file
    #[serde(default)]
    pub mtime_ms: u64,
    pub has_video: bool,
    pub has_audio: bool,
    /// Display size (rotation already applied)
    pub width: u32,
    pub height: u32,
    pub rotation: i32,
    pub fps: f64,
    pub fps_num: i64,
    pub fps_den: i64,
    pub video_codec: Option<String>,
    pub video_profile: Option<String>,
    pub pix_fmt: Option<String>,
    pub video_bitrate: Option<u64>,
    pub color_primaries: Option<String>,
    pub color_transfer: Option<String>,
    pub color_space: Option<String>,
    pub color_range: Option<String>,
    pub audio_codec: Option<String>,
    pub audio_bitrate: Option<u64>,
    pub audio_channels: Option<u32>,
    pub audio_sample_rate: Option<u32>,
    pub overall_bitrate: Option<u64>,
    pub is_hdr: bool,
}

fn parse_rate(s: &str) -> (i64, i64) {
    let mut it = s.split('/');
    let n = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
    let d = it.next().and_then(|x| x.parse().ok()).unwrap_or(1);
    (n, if d == 0 { 1 } else { d })
}

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(|x| x.as_str()).map(|x| x.to_string()).filter(|x| x != "unknown")
}
fn num<T: std::str::FromStr>(v: &Value, k: &str) -> Option<T> {
    match v.get(k)? {
        Value::String(s) => s.parse().ok(),
        Value::Number(n) => n.to_string().parse().ok(),
        _ => None,
    }
}

pub async fn probe(path: &str) -> Result<MediaInfo> {
    let p = paths()?;
    let out = util::command(&p.ffprobe, false)
        .args(["-v", "error", "-show_format", "-show_streams", "-of", "json"])
        .arg(path)
        .output()
        .await
        .context("failed to run ffprobe")?;
    if !out.status.success() {
        return Err(anyhow!(
            "ffprobe could not read this file: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    let v: Value = serde_json::from_slice(&out.stdout)?;
    let mut info = MediaInfo { path: path.to_string(), ..Default::default() };
    let fmt = &v["format"];
    info.container = s(fmt, "format_name").unwrap_or_default();
    info.duration = num(fmt, "duration").unwrap_or(0.0);
    info.start_time = num(fmt, "start_time").unwrap_or(0.0);
    info.size_bytes = num(fmt, "size").unwrap_or(0);
    info.mtime_ms = util::mtime_ms(std::path::Path::new(path));
    info.overall_bitrate = num(fmt, "bit_rate");

    let empty = vec![];
    let streams = v["streams"].as_array().unwrap_or(&empty);
    for st in streams {
        let ctype = st["codec_type"].as_str().unwrap_or("");
        let attached_pic = st["disposition"]["attached_pic"].as_i64().unwrap_or(0) == 1;
        if ctype == "video" && !info.has_video && !attached_pic {
            info.has_video = true;
            let w: u32 = num(st, "width").unwrap_or(0);
            let h: u32 = num(st, "height").unwrap_or(0);
            // rotation from side data (display matrix) or legacy tag
            let mut rot: i32 = 0;
            if let Some(sd) = st["side_data_list"].as_array() {
                for d in sd {
                    if let Some(r) = d.get("rotation").and_then(|r| r.as_f64()) {
                        rot = r.round() as i32;
                    }
                }
            }
            if rot == 0 {
                rot = st["tags"]["rotate"].as_str().and_then(|r| r.parse().ok()).unwrap_or(0);
            }
            let rot_norm = ((rot % 360) + 360) % 360;
            if rot_norm == 90 || rot_norm == 270 {
                info.width = h;
                info.height = w;
            } else {
                info.width = w;
                info.height = h;
            }
            info.rotation = rot;
            let (an, ad) = parse_rate(st["avg_frame_rate"].as_str().unwrap_or("0/1"));
            let (rn, rd) = parse_rate(st["r_frame_rate"].as_str().unwrap_or("0/1"));
            let (n, d) = if an > 0 { (an, ad) } else { (rn, rd) };
            info.fps_num = n;
            info.fps_den = d;
            info.fps = if d > 0 { n as f64 / d as f64 } else { 0.0 };
            info.video_codec = s(st, "codec_name");
            info.video_profile = s(st, "profile");
            info.pix_fmt = s(st, "pix_fmt");
            info.video_bitrate = num(st, "bit_rate");
            info.color_primaries = s(st, "color_primaries");
            info.color_transfer = s(st, "color_transfer");
            info.color_space = s(st, "color_space");
            info.color_range = s(st, "color_range");
            info.is_hdr = matches!(
                info.color_transfer.as_deref(),
                Some("smpte2084") | Some("arib-std-b67")
            );
            if info.duration <= 0.0 {
                info.duration = num(st, "duration").unwrap_or(0.0);
            }
        } else if ctype == "audio" && !info.has_audio {
            info.has_audio = true;
            info.audio_codec = s(st, "codec_name");
            info.audio_bitrate = num(st, "bit_rate");
            info.audio_channels = num(st, "channels");
            info.audio_sample_rate = num(st, "sample_rate");
            if info.duration <= 0.0 {
                info.duration = num(st, "duration").unwrap_or(0.0);
            }
        }
    }
    // Estimate the video bitrate if the container doesn't report it per-stream.
    if info.has_video && info.video_bitrate.is_none() {
        if let Some(total) = info.overall_bitrate {
            let a = info.audio_bitrate.unwrap_or(if info.has_audio { 192_000 } else { 0 });
            info.video_bitrate = Some(total.saturating_sub(a));
        }
    }
    if !info.has_audio && !info.has_video {
        return Err(anyhow!("this file has no audio or video streams"));
    }
    Ok(info)
}

// ---------------------------------------------------------------- audio

/// Decodes the audio track to 16 kHz mono f32 samples on the zero-based file timeline.
pub async fn extract_audio_16k(path: &str) -> Result<Vec<f32>> {
    let p = paths()?;
    let mut child = util::command(&p.ffmpeg, false)
        .args(["-hide_banner", "-loglevel", "error", "-nostdin", "-i"])
        .arg(path)
        .args([
            "-vn", "-sn", "-dn", "-map", "0:a:0", "-ac", "1", "-ar", "16000",
            "-af", "aresample=async=1:first_pts=0", "-f", "f32le", "-acodec", "pcm_f32le", "pipe:1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context("failed to start ffmpeg")?;
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let err_task = tokio::spawn(async move {
        let mut s = String::new();
        let _ = stderr.read_to_string(&mut s).await;
        s
    });
    let mut bytes = Vec::new();
    stdout.read_to_end(&mut bytes).await?;
    let status = child.wait().await?;
    let err = err_task.await.unwrap_or_default();
    if !status.success() {
        return Err(anyhow!("audio extraction failed: {}", err.trim()));
    }
    let samples: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect();
    Ok(samples)
}

/// Peak envelope with `per_sec` buckets per second, values 0..=255.
pub fn peaks(samples: &[f32], per_sec: usize) -> Vec<u8> {
    let bucket = (16000 / per_sec).max(1);
    let mut out = Vec::with_capacity(samples.len() / bucket + 1);
    let mut max_all = 0.0f32;
    let raw: Vec<f32> = samples
        .chunks(bucket)
        .map(|c| {
            let m = c.iter().fold(0.0f32, |a, &x| a.max(x.abs()));
            max_all = max_all.max(m);
            m
        })
        .collect();
    let norm = if max_all > 0.0 { 1.0 / max_all } else { 1.0 };
    for m in raw {
        // sqrt for a perceptually nicer waveform
        out.push(((m * norm).sqrt() * 255.0).round().clamp(0.0, 255.0) as u8);
    }
    out
}

// ---------------------------------------------------------------- frames & cuts

/// Presentation timestamps (seconds, zero-based like ffmpeg's default timeline) of every
/// video frame. Reads packets only (no decoding), so it's fast.
pub async fn frame_times(path: &str, start_time: f64) -> Result<Vec<f64>> {
    let p = paths()?;
    let out = util::command(&p.ffprobe, false)
        .args([
            "-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time",
            "-of", "csv=p=0",
        ])
        .arg(path)
        .output()
        .await?;
    let txt = String::from_utf8_lossy(&out.stdout);
    let mut t: Vec<f64> = txt
        .lines()
        .filter_map(|l| l.trim().trim_end_matches(',').parse::<f64>().ok())
        .map(|x| x - start_time)
        .collect();
    t.sort_by(|a, b| a.partial_cmp(b).unwrap());
    t.dedup_by(|a, b| (*a - *b).abs() < 1e-6);
    Ok(t)
}

#[derive(Clone, Serialize)]
pub struct TaskProgress {
    pub task: String,
    pub progress: f64,
    pub message: String,
}

fn parse_time_hms(s: &str) -> Option<f64> {
    let mut parts = s.split(':');
    let h: f64 = parts.next()?.parse().ok()?;
    let m: f64 = parts.next()?.parse().ok()?;
    let sec: f64 = parts.next()?.parse().ok()?;
    Some(h * 3600.0 + m * 60.0 + sec)
}

/// Detects hard cuts. `threshold` is ffmpeg's scene score (0..1, ~0.3 is a good default).
pub async fn detect_scenes(
    app: &AppHandle,
    path: &str,
    duration: f64,
    threshold: f64,
    low_priority: bool,
) -> Result<Vec<f64>> {
    let p = paths()?;
    let filter = format!("scale=320:-2,select='gt(scene\\,{threshold:.3})',metadata=print:file=-");
    let mut child = util::command(&p.ffmpeg, low_priority)
        .args(["-hide_banner", "-nostdin", "-hwaccel", "auto", "-i"])
        .arg(path)
        .args(["-an", "-sn", "-dn", "-vf", &filter, "-f", "null", "-"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let app2 = app.clone();
    let err_task = tokio::spawn(async move {
        // ffmpeg writes progress lines terminated by '\r'
        let mut reader = BufReader::new(stderr);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            match reader.read_until(b'\r', &mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let line = String::from_utf8_lossy(&buf);
                    if let Some(i) = line.find("time=") {
                        let t = line[i + 5..].split_whitespace().next().unwrap_or("");
                        if let Some(sec) = parse_time_hms(t) {
                            let _ = app2.emit(
                                "task-progress",
                                TaskProgress {
                                    task: "scenes".into(),
                                    progress: if duration > 0.0 { (sec / duration).min(1.0) } else { 0.0 },
                                    message: "Detecting cuts".into(),
                                },
                            );
                        }
                    }
                }
            }
        }
    });
    let mut lines = BufReader::new(stdout).lines();
    let mut cuts = Vec::new();
    while let Some(line) = lines.next_line().await? {
        if let Some(i) = line.find("pts_time:") {
            if let Ok(t) = line[i + 9..].trim().split_whitespace().next().unwrap_or("").parse::<f64>() {
                cuts.push(t);
            }
        }
    }
    let _ = child.wait().await;
    let _ = err_task.await;
    Ok(cuts)
}

/// Creates an H.264 preview proxy for codecs the built-in player can't decode (ProRes, DNxHD...).
pub async fn make_proxy(app: &AppHandle, info: &MediaInfo) -> Result<String> {
    let p = paths()?;
    // keyed on the exact file version, so a re-rendered source never reuses an old proxy
    let key = format!("{:x}", fxhash(&util::file_stamp(&info.path)));
    let out = util::cache_dir().join(format!("proxy-{key}.mp4"));
    if out.is_file() {
        return Ok(out.display().to_string());
    }
    let tmp = out.with_extension("tmp.mp4");
    let scale = if info.height > 1080 || info.width > 1920 {
        "scale='if(gt(iw,ih),min(1920,iw),-2)':'if(gt(iw,ih),-2,min(1920,ih))'"
    } else {
        "null"
    };
    let mut cmd = util::command(&p.ffmpeg, false);
    cmd.args(["-hide_banner", "-nostdin", "-y", "-i"])
        .arg(&info.path)
        .args([
            "-map", "0:v:0", "-map", "0:a:0?", "-vf", scale, "-c:v", "libx264", "-preset", "veryfast",
            "-crf", "20", "-pix_fmt", "yuv420p", "-g", "15", "-c:a", "aac", "-b:a", "192k",
            "-movflags", "+faststart", "-progress", "pipe:1", "-nostats",
        ])
        .arg(&tmp)
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = cmd.spawn()?;
    let stdout = child.stdout.take().unwrap();
    let mut lines = BufReader::new(stdout).lines();
    while let Some(line) = lines.next_line().await? {
        if let Some(v) = line.strip_prefix("out_time_us=") {
            if let Ok(us) = v.parse::<f64>() {
                let _ = app.emit(
                    "task-progress",
                    TaskProgress {
                        task: "proxy".into(),
                        progress: (us / 1e6 / info.duration.max(0.001)).min(1.0),
                        message: "Creating preview proxy".into(),
                    },
                );
            }
        }
    }
    let st = child.wait().await?;
    if !st.success() {
        let _ = std::fs::remove_file(&tmp);
        return Err(anyhow!("proxy creation failed"));
    }
    std::fs::rename(&tmp, &out)?;
    Ok(out.display().to_string())
}

pub fn fxhash(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

