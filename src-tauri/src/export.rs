//! Video export. The frontend renders every *distinct* subtitle overlay frame once (with the
//! exact same renderer used for the live preview) and streams it here as raw RGBA. We store
//! those as PNGs and hand FFmpeg a concat list with per-frame durations, so the overlay stream is
//! variable-frame-rate and tiny, and stays perfectly in sync with the source's own timestamps.

use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use anyhow::{Context, Result, anyhow};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::sync::Semaphore;

use crate::ffmpeg::{self, MediaInfo};
use crate::util;

pub struct Job {
    pub dir: PathBuf,
    pub width: u32,
    pub height: u32,
    pub sem: Arc<Semaphore>,
    pub pending: Arc<AtomicUsize>,
    pub error: Arc<Mutex<Option<String>>>,
    pub cancel: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct Exporter {
    pub jobs: Mutex<HashMap<String, Arc<Job>>>,
}

impl Exporter {
    pub fn prepare(&self, width: u32, height: u32) -> Result<String> {
        let id = uuid::Uuid::new_v4().to_string();
        let dir = util::cache_dir().join("export").join(&id);
        std::fs::create_dir_all(&dir)?;
        let job = Arc::new(Job {
            dir,
            width,
            height,
            sem: Arc::new(Semaphore::new(util::logical_cores().clamp(2, 16))),
            pending: Arc::new(AtomicUsize::new(0)),
            error: Arc::new(Mutex::new(None)),
            cancel: Arc::new(AtomicBool::new(false)),
        });
        self.jobs.lock().insert(id.clone(), job);
        Ok(id)
    }

    pub fn get(&self, id: &str) -> Result<Arc<Job>> {
        self.jobs.lock().get(id).cloned().ok_or_else(|| anyhow!("export job not found"))
    }

    pub fn cleanup(&self, id: &str) {
        if let Some(job) = self.jobs.lock().remove(id) {
            job.cancel.store(true, Ordering::Relaxed);
            let _ = std::fs::remove_dir_all(&job.dir);
        }
    }
}

/// Queue one RGBA frame (optionally a sub-rectangle) for PNG encoding.
/// Applies back-pressure: returns once a worker slot is free.
pub async fn push_frame(job: Arc<Job>, index: u32, rect: Option<(u32, u32, u32, u32)>, rgba: Vec<u8>) -> Result<()> {
    if job.cancel.load(Ordering::Relaxed) {
        return Err(anyhow!("cancelled"));
    }
    if let Some(e) = job.error.lock().clone() {
        return Err(anyhow!(e));
    }
    let permit = job.sem.clone().acquire_owned().await?;
    job.pending.fetch_add(1, Ordering::SeqCst);
    let j = job.clone();
    tokio::task::spawn_blocking(move || {
        let res = encode_png(&j, index, rect, &rgba);
        if let Err(e) = res {
            *j.error.lock() = Some(e.to_string());
        }
        j.pending.fetch_sub(1, Ordering::SeqCst);
        drop(permit);
    });
    Ok(())
}

fn encode_png(job: &Job, index: u32, rect: Option<(u32, u32, u32, u32)>, rgba: &[u8]) -> Result<()> {
    let (w, h) = (job.width, job.height);
    let full: std::borrow::Cow<[u8]> = match rect {
        None => {
            if rgba.len() != (w * h * 4) as usize {
                return Err(anyhow!("frame has wrong size ({} bytes, expected {})", rgba.len(), w * h * 4));
            }
            std::borrow::Cow::Borrowed(rgba)
        }
        Some((rx, ry, rw, rh)) => {
            if rgba.len() != (rw * rh * 4) as usize {
                return Err(anyhow!("cropped frame has wrong size"));
            }
            let mut buf = vec![0u8; (w * h * 4) as usize];
            for y in 0..rh {
                let dy = ry + y;
                if dy >= h {
                    break;
                }
                let copy_w = rw.min(w.saturating_sub(rx));
                let src = (y * rw * 4) as usize;
                let dst = ((dy * w + rx) * 4) as usize;
                buf[dst..dst + (copy_w * 4) as usize].copy_from_slice(&rgba[src..src + (copy_w * 4) as usize]);
            }
            std::borrow::Cow::Owned(buf)
        }
    };
    let path = job.dir.join(format!("f{index:06}.png"));
    let file = std::fs::File::create(&path)?;
    let mut enc = png::Encoder::new(std::io::BufWriter::new(file), w, h);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    enc.set_compression(png::Compression::Fast);
    enc.set_filter(png::FilterType::Sub);
    let mut writer = enc.write_header()?;
    writer.write_image_data(&full)?;
    Ok(())
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub index: u32,
    pub duration: f64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncodeSettings {
    /// "burn" | "alpha" | "matte"
    pub mode: String,
    pub output: String,
    pub source: Option<String>,
    /// burn: "match" | "h264" | "hevc" | "prores" ; alpha: "prores4444" | "png" | "vp9"
    pub codec: String,
    /// "cpu" | "nvenc"
    pub encoder: String,
    /// "visually_lossless" | "match_bitrate" | "lossless" | "crf"
    pub quality: String,
    pub crf: Option<u32>,
    pub include_audio: bool,
    pub matte_color: Option<String>,
    pub fps_num: i64,
    pub fps_den: i64,
    pub duration: f64,
    pub max_threads: usize,
    pub low_priority: bool,
}

#[derive(Clone, Serialize)]
pub struct ExportProgress {
    pub job: String,
    pub stage: String,
    pub progress: f64,
    pub message: String,
    pub done: bool,
    pub error: Option<String>,
    pub output: Option<String>,
}

fn emit(app: &Option<AppHandle>, job: &str, stage: &str, progress: f64, message: &str) {
    let Some(app) = app else { return };
    let _ = app.emit(
        "export-progress",
        ExportProgress {
            job: job.into(),
            stage: stage.into(),
            progress,
            message: message.into(),
            done: false,
            error: None,
            output: None,
        },
    );
}

fn is_10bit(pix: &str) -> bool {
    pix.contains("10") || pix.contains("12") || pix.contains("p016")
}

fn choose_pix_fmt(encoder: &str, src: &str) -> String {
    let supported: &[&str] = match encoder {
        "libx264" => &["yuv420p", "yuvj420p", "yuv422p", "yuvj422p", "yuv444p", "yuvj444p", "yuv420p10le", "yuv422p10le", "yuv444p10le", "nv12"],
        "libx265" => &["yuv420p", "yuvj420p", "yuv422p", "yuv444p", "yuv420p10le", "yuv422p10le", "yuv444p10le", "yuv420p12le"],
        "h264_nvenc" => &["yuv420p", "nv12", "yuv444p"],
        "hevc_nvenc" => &["yuv420p", "nv12", "p010le", "yuv444p", "yuv444p16le"],
        "av1_nvenc" => &["yuv420p", "nv12", "p010le"],
        "libvpx-vp9" => &["yuv420p", "yuv422p", "yuv444p", "yuv420p10le", "yuv422p10le", "yuv444p10le"],
        "libaom-av1" => &["yuv420p", "yuv422p", "yuv444p", "yuv420p10le", "yuv422p10le", "yuv444p10le"],
        "prores_ks" => &["yuv422p10le", "yuv444p10le", "yuva444p10le"],
        _ => &["yuv420p"],
    };
    if supported.contains(&src) {
        // yuvj* are deprecated aliases; use the plain format + explicit full range instead
        return src.replace("yuvj", "yuv");
    }
    let ten = is_10bit(src);
    match encoder {
        "hevc_nvenc" | "av1_nvenc" if ten => "p010le".into(),
        "prores_ks" => if src.contains("444") { "yuv444p10le".into() } else { "yuv422p10le".into() },
        "h264_nvenc" => "yuv420p".into(),
        _ if ten => "yuv420p10le".into(),
        _ => "yuv420p".into(),
    }
}

fn prores_profile(p: Option<&str>) -> &'static str {
    match p.unwrap_or("").to_lowercase().as_str() {
        s if s.contains("proxy") => "0",
        s if s.contains("lt") => "1",
        s if s.contains("xq") => "5",
        s if s.contains("4444") => "4",
        s if s.contains("hq") => "3",
        _ => "2",
    }
}

/// Encoder arguments that reproduce the source as closely as possible.
fn video_args(info: &MediaInfo, s: &EncodeSettings, nvenc_available: bool) -> (Vec<String>, String) {
    let src_codec = info.video_codec.clone().unwrap_or_default();
    let target = match s.codec.as_str() {
        "match" => match src_codec.as_str() {
            "h264" | "hevc" | "prores" | "vp9" | "av1" => src_codec.clone(),
            _ => "h264".into(),
        },
        other => other.to_string(),
    };
    let use_nvenc = s.encoder == "nvenc" && nvenc_available;
    let encoder = match (target.as_str(), use_nvenc) {
        ("h264", true) => "h264_nvenc",
        ("hevc", true) => "hevc_nvenc",
        ("av1", true) => "av1_nvenc",
        ("h264", false) => "libx264",
        ("hevc", false) => "libx265",
        ("av1", false) => "libaom-av1",
        ("vp9", _) => "libvpx-vp9",
        ("prores", _) => "prores_ks",
        _ => "libx264",
    };
    let src_pix = info.pix_fmt.clone().unwrap_or_else(|| "yuv420p".into());
    let pix = choose_pix_fmt(encoder, &src_pix);
    let mut a: Vec<String> = vec!["-c:v".into(), encoder.into(), "-pix_fmt".into(), pix.clone()];
    let br = info.video_bitrate.filter(|b| *b > 100_000);
    let mut quality = s.quality.as_str();
    if quality == "match_bitrate" && br.is_none() {
        quality = "visually_lossless";
    }
    let push = |a: &mut Vec<String>, xs: &[&str]| a.extend(xs.iter().map(|x| x.to_string()));
    match encoder {
        "libx264" | "libx265" => {
            push(&mut a, &["-preset", "slow"]);
            match quality {
                "lossless" => {
                    if encoder == "libx264" { push(&mut a, &["-qp", "0"]) } else { push(&mut a, &["-x265-params", "lossless=1:log-level=error"]) }
                }
                "match_bitrate" => {
                    let b = br.unwrap();
                    a.extend(["-b:v".into(), b.to_string(), "-maxrate".into(), (b * 3 / 2).to_string(), "-bufsize".into(), (b * 2).to_string()]);
                }
                "crf" => a.extend(["-crf".into(), s.crf.unwrap_or(16).to_string()]),
                _ => push(&mut a, &["-crf", if encoder == "libx264" { "14" } else { "16" }]),
            }
            if encoder == "libx265" && quality != "lossless" {
                push(&mut a, &["-x265-params", "log-level=error"]);
            }
        }
        "h264_nvenc" | "hevc_nvenc" | "av1_nvenc" => {
            push(&mut a, &["-preset", "p7", "-tune", if quality == "lossless" { "lossless" } else { "hq" }]);
            match quality {
                "lossless" => {}
                "match_bitrate" => {
                    let b = br.unwrap();
                    a.extend(["-rc".into(), "vbr".into(), "-b:v".into(), b.to_string(), "-maxrate".into(), (b * 3 / 2).to_string(), "-bufsize".into(), (b * 2).to_string()]);
                }
                "crf" => a.extend(["-rc".into(), "vbr".into(), "-cq".into(), s.crf.unwrap_or(18).to_string(), "-b:v".into(), "0".into()]),
                _ => push(&mut a, &["-rc", "vbr", "-cq", "16", "-b:v", "0", "-spatial-aq", "1"]),
            }
        }
        "libvpx-vp9" => {
            push(&mut a, &["-row-mt", "1", "-deadline", "good", "-cpu-used", "2"]);
            match quality {
                "lossless" => push(&mut a, &["-lossless", "1"]),
                "match_bitrate" => a.extend(["-b:v".into(), br.unwrap().to_string()]),
                "crf" => a.extend(["-crf".into(), s.crf.unwrap_or(18).to_string(), "-b:v".into(), "0".into()]),
                _ => push(&mut a, &["-crf", "15", "-b:v", "0"]),
            }
        }
        "libaom-av1" => {
            push(&mut a, &["-cpu-used", "6", "-row-mt", "1"]);
            match quality {
                "match_bitrate" => a.extend(["-b:v".into(), br.unwrap().to_string()]),
                "crf" => a.extend(["-crf".into(), s.crf.unwrap_or(22).to_string(), "-b:v".into(), "0".into()]),
                _ => push(&mut a, &["-crf", "18", "-b:v", "0"]),
            }
        }
        "prores_ks" => {
            let prof = if quality == "lossless" { "5" } else { prores_profile(info.video_profile.as_deref()) };
            a.extend(["-profile:v".into(), prof.into(), "-vendor".into(), "apl0".into()]);
        }
        _ => {}
    }
    if encoder == "libx265" || encoder == "hevc_nvenc" {
        push(&mut a, &["-tag:v", "hvc1"]);
    }
    // Keep colour metadata identical
    if let Some(v) = &info.color_primaries { a.extend(["-color_primaries".into(), v.clone()]); }
    if let Some(v) = &info.color_transfer { a.extend(["-color_trc".into(), v.clone()]); }
    if let Some(v) = &info.color_space { a.extend(["-colorspace".into(), v.clone()]); }
    let range = info.color_range.clone().or_else(|| src_pix.starts_with("yuvj").then(|| "pc".to_string()));
    if let Some(v) = range { a.extend(["-color_range".into(), v]); }
    (a, encoder.to_string())
}

fn write_concat(dir: &PathBuf, segments: &[Segment]) -> Result<PathBuf> {
    let mut txt = String::from("ffconcat version 1.0\n");
    for s in segments {
        txt.push_str(&format!("file 'f{:06}.png'\nduration {:.6}\n", s.index, s.duration.max(0.000_001)));
    }
    // concat demuxer quirk: the last entry must be repeated for its duration to apply
    if let Some(last) = segments.last() {
        txt.push_str(&format!("file 'f{:06}.png'\n", last.index));
    }
    let p = dir.join("overlay.ffconcat");
    std::fs::write(&p, txt)?;
    Ok(p)
}

pub async fn run(app: Option<AppHandle>, job_id: String, job: Arc<Job>, segments: Vec<Segment>, s: EncodeSettings) -> Result<String> {
    // wait for queued PNG writes
    while job.pending.load(Ordering::SeqCst) > 0 {
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    if let Some(e) = job.error.lock().clone() {
        return Err(anyhow!(e));
    }
    let p = ffmpeg::paths()?;
    let concat = write_concat(&job.dir, &segments)?;
    let st = ffmpeg::status().await;
    let threads = if s.max_threads == 0 { 0 } else { s.max_threads };
    let fps = format!("{}/{}", s.fps_num.max(1), s.fps_den.max(1));
    let mut args: Vec<String> = vec!["-hide_banner".into(), "-nostdin".into(), "-y".into()];
    let push = |a: &mut Vec<String>, xs: &[&str]| a.extend(xs.iter().map(|x| x.to_string()));

    match s.mode.as_str() {
        "burn" => {
            let src = s.source.clone().ok_or_else(|| anyhow!("no source video"))?;
            let info = ffmpeg::probe(&src).await?;
            if threads > 0 { a_threads(&mut args, threads, true); }
            args.extend(["-i".into(), src.clone()]);
            push(&mut args, &["-f", "concat", "-safe", "0"]);
            args.extend(["-i".into(), concat.display().to_string()]);
            let filter = "[1:v]format=rgba[ov];[0:v][ov]overlay=0:0:format=auto:eof_action=repeat:repeatlast=1[v]";
            args.extend(["-filter_complex".into(), filter.into(), "-map".into(), "[v]".into()]);
            push(&mut args, &["-map", "0:a?", "-c:a", "copy", "-map_metadata", "0", "-fps_mode", "passthrough"]);
            let (vargs, _enc) = video_args(&info, &s, st.has_nvenc);
            args.extend(vargs);
            if threads > 0 { a_threads(&mut args, threads, false); }
        }
        "alpha" => {
            push(&mut args, &["-f", "concat", "-safe", "0"]);
            args.extend(["-i".into(), concat.display().to_string()]);
            let audio = s.include_audio && s.source.is_some();
            if audio { args.extend(["-i".into(), s.source.clone().unwrap()]); }
            args.extend(["-vf".into(), format!("fps={fps}")]);
            push(&mut args, &["-map", "0:v"]);
            if audio { push(&mut args, &["-map", "1:a?", "-c:a", "pcm_s16le"]); }
            match s.codec.as_str() {
                "png" => push(&mut args, &["-c:v", "png", "-pix_fmt", "rgba"]),
                "vp9" => {
                    push(&mut args, &["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-crf", "16", "-b:v", "0", "-row-mt", "1", "-auto-alt-ref", "0"]);
                    if audio {
                        // webm can't hold PCM
                        let n = args.len();
                        if let Some(i) = args[..n].iter().position(|x| x == "pcm_s16le") { args[i] = "libopus".into(); }
                    }
                }
                _ => push(&mut args, &["-c:v", "prores_ks", "-profile:v", "4", "-pix_fmt", "yuva444p10le", "-vendor", "apl0"]),
            }
            args.extend(["-t".into(), format!("{:.6}", s.duration)]);
            if threads > 0 { a_threads(&mut args, threads, false); }
        }
        _ => {
            // solid colour matte (green screen etc.)
            let info = match &s.source { Some(src) => ffmpeg::probe(src).await.ok(), None => None };
            let color = s.matte_color.clone().unwrap_or_else(|| "0x00FF00".into()).replace('#', "0x");
            push(&mut args, &["-f", "lavfi"]);
            args.extend(["-i".into(), format!("color=c={color}:s={}x{}:r={fps}:d={:.6}", job.width, job.height, s.duration)]);
            push(&mut args, &["-f", "concat", "-safe", "0"]);
            args.extend(["-i".into(), concat.display().to_string()]);
            let audio = s.include_audio && s.source.is_some();
            if audio { args.extend(["-i".into(), s.source.clone().unwrap()]); }
            args.extend(["-filter_complex".into(), "[1:v]format=rgba[ov];[0:v][ov]overlay=0:0:eof_action=repeat[v]".into(), "-map".into(), "[v]".into()]);
            if audio { push(&mut args, &["-map", "2:a?", "-c:a", "aac", "-b:a", "320k"]); }
            let mut fake = info.unwrap_or_default();
            fake.video_codec = Some("h264".into());
            fake.pix_fmt = Some("yuv420p".into());
            fake.color_primaries = None; fake.color_transfer = None; fake.color_space = None; fake.color_range = None;
            let mut s2 = s.clone();
            if s2.codec == "match" { s2.codec = "h264".into(); }
            if s2.quality == "match_bitrate" { s2.quality = "visually_lossless".into(); }
            let (vargs, _) = video_args(&fake, &s2, st.has_nvenc);
            args.extend(vargs);
            args.extend(["-t".into(), format!("{:.6}", s.duration)]);
            if threads > 0 { a_threads(&mut args, threads, false); }
        }
    }
    let out_lower = s.output.to_lowercase();
    if out_lower.ends_with(".mp4") || out_lower.ends_with(".mov") || out_lower.ends_with(".m4v") {
        push(&mut args, &["-movflags", "+faststart"]);
    }
    push(&mut args, &["-progress", "pipe:1", "-nostats"]);
    args.push(s.output.clone());

    log::info!("ffmpeg {}", args.join(" "));
    emit(&app, &job_id, "encoding", 0.0, "Encoding video");
    let mut child = util::command(&p.ffmpeg, s.low_priority)
        .args(&args)
        .current_dir(&job.dir)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context("failed to start ffmpeg")?;
    let stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let err_task = tokio::spawn(async move {
        let mut s = String::new();
        let _ = stderr.read_to_string(&mut s).await;
        s
    });
    let mut lines = BufReader::new(stdout).lines();
    let dur = s.duration.max(0.001);
    loop {
        if job.cancel.load(Ordering::Relaxed) {
            let _ = child.kill().await;
            let _ = std::fs::remove_file(&s.output);
            return Err(anyhow!("cancelled"));
        }
        tokio::select! {
            line = lines.next_line() => {
                match line? {
                    Some(l) => {
                        if let Some(v) = l.strip_prefix("out_time_us=") {
                            if let Ok(us) = v.parse::<f64>() {
                                emit(&app, &job_id, "encoding", (us / 1e6 / dur).clamp(0.0, 1.0), "Encoding video");
                            }
                        }
                    }
                    None => break,
                }
            }
            _ = tokio::time::sleep(std::time::Duration::from_millis(200)) => {}
        }
    }
    let status = child.wait().await?;
    let err = err_task.await.unwrap_or_default();
    if !status.success() {
        // don't leave a broken, half-written file behind
        let _ = std::fs::remove_file(&s.output);
        let tail: Vec<&str> = err.lines().rev().take(8).collect();
        let tail: Vec<&str> = tail.into_iter().rev().collect();
        return Err(anyhow!("FFmpeg failed:\n{}", tail.join("\n")));
    }
    Ok(s.output.clone())
}

fn a_threads(args: &mut Vec<String>, n: usize, input: bool) {
    if input {
        args.extend(["-threads".into(), n.to_string()]);
    } else {
        args.extend(["-threads".into(), n.to_string(), "-filter_threads".into(), n.to_string()]);
    }
}
