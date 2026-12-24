//! Local transcription with word-level timestamps.
//!  * Parakeet TDT v3 (ONNX Runtime): native per-token durations -> word timings.
//!  * Whisper (whisper.cpp): DTW over cross-attention alignment heads -> word timings.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use anyhow::{Result, anyhow};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::models::{self, Engine};
use crate::util;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Word {
    pub text: String,
    pub start: f64,
    pub end: f64,
    pub conf: Option<f32>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeRequest {
    pub model_id: String,
    /// "auto", "en", "de", ...
    pub language: String,
    pub prompt: Option<String>,
    /// 0 = all cores
    pub max_threads: usize,
    pub low_priority: bool,
    pub use_gpu: bool,
    /// Only transcribe [range_start, range_end) seconds (optional)
    pub range_start: Option<f64>,
    pub range_end: Option<f64>,
    /// snap word boundaries to real speech onsets/pauses found in the audio
    #[serde(default = "yes")]
    pub refine: bool,
}

fn yes() -> bool {
    true
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeResult {
    pub words: Vec<Word>,
    pub language: Option<String>,
    pub model_id: String,
    pub engine: Engine,
    pub elapsed_secs: f64,
    pub audio_secs: f64,
}

#[derive(Clone, Serialize)]
pub struct Progress {
    pub stage: String,
    pub progress: f64,
    pub message: String,
}

enum Loaded {
    Parakeet { id: String, gpu: bool, model: crate::parakeet::ParakeetTdt },
    Whisper { id: String, ctx: whisper_rs::WhisperContext },
}

pub struct Transcriber {
    loaded: Mutex<Option<Loaded>>,
    pub cancel: Arc<AtomicBool>,
}

impl Default for Transcriber {
    fn default() -> Self {
        Self { loaded: Mutex::new(None), cancel: Arc::new(AtomicBool::new(false)) }
    }
}

fn emit(app: Option<&AppHandle>, stage: &str, progress: f64, message: impl Into<String>) {
    let message = message.into();
    let Some(app) = app else {
        eprintln!("[{stage}] {:.0}% {message}", progress * 100.0);
        return;
    };
    let _ = app.emit(
        "transcribe-progress",
        Progress { stage: stage.into(), progress, message },
    );
}

impl Transcriber {
    pub fn unload(&self) {
        *self.loaded.lock() = None;
    }

    pub fn run(&self, app: Option<&AppHandle>, samples: &[f32], req: &TranscribeRequest) -> Result<TranscribeResult> {
        if self.cancel.load(Ordering::Relaxed) {
            return Err(anyhow!("cancelled"));
        }
        let def = models::def(&req.model_id).ok_or_else(|| anyhow!("unknown model"))?;
        if !models::is_installed(def) {
            return Err(anyhow!("{} is not downloaded yet", def.name));
        }
        let _limit = util::ProcessLimitGuard::apply(req.max_threads, req.low_priority);
        let t0 = Instant::now();

        // Optional range
        let sr = 16000.0;
        let offset = req.range_start.unwrap_or(0.0).max(0.0);
        let s0 = (offset * sr) as usize;
        let s1 = req.range_end.map(|e| (e * sr) as usize).unwrap_or(samples.len()).min(samples.len());
        if s0 >= s1 && (req.range_start.is_some() || req.range_end.is_some()) {
            return Err(anyhow!("the selected range is empty"));
        }
        let audio = if s0 < s1 { &samples[s0..s1] } else { samples };
        let audio_secs = audio.len() as f64 / sr;

        let mut guard = self.loaded.lock();
        let (mut words, language) = match def.engine {
            Engine::Parakeet => {
                let need_load = !matches!(&*guard, Some(Loaded::Parakeet { id, gpu, .. }) if id == def.id && *gpu == req.use_gpu);
                if need_load {
                    *guard = None;
                    emit(app, "loading", 0.0, format!("Loading {}", def.name));
                    let threads = if req.max_threads == 0 { 0 } else { req.max_threads };
                    let model = crate::parakeet::ParakeetTdt::load(
                        &models::model_dir(def.id),
                        def.id.ends_with("int8"),
                        req.use_gpu,
                        threads,
                    )
                    .map_err(|e| anyhow!("could not load Parakeet: {e:#}"))?;
                    *guard = Some(Loaded::Parakeet { id: def.id.into(), gpu: req.use_gpu, model });
                }
                let Some(Loaded::Parakeet { model, .. }) = guard.as_mut() else { unreachable!() };
                let w = run_parakeet(app, model, audio, &self.cancel)?;
                (w, if req.language == "auto" { None } else { Some(req.language.clone()) })
            }
            Engine::Whisper => {
                static HOOK: std::sync::Once = std::sync::Once::new();
                HOOK.call_once(whisper_rs::install_logging_hooks); // silence whisper.cpp's stdout logging
                let need_load = !matches!(&*guard, Some(Loaded::Whisper { id, .. }) if id == def.id);
                if need_load {
                    *guard = None;
                    emit(app, "loading", 0.0, format!("Loading {}", def.name));
                    let file = def.files[0].name;
                    let path = models::model_dir(def.id).join(file);
                    let preset = if def.id.contains("turbo") {
                        whisper_rs::DtwModelPreset::LargeV3Turbo
                    } else {
                        whisper_rs::DtwModelPreset::LargeV3
                    };
                    let mut cp = whisper_rs::WhisperContextParameters::default();
                    cp.use_gpu = req.use_gpu;
                    cp.flash_attn = false; // DTW requires flash attention off
                    cp.dtw_parameters.mode = whisper_rs::DtwMode::ModelPreset { model_preset: preset };
                    let ctx = whisper_rs::WhisperContext::new_with_params(path.to_str().unwrap(), cp)
                        .map_err(|e| anyhow!("could not load Whisper: {e}"))?;
                    *guard = Some(Loaded::Whisper { id: def.id.into(), ctx });
                }
                let Some(Loaded::Whisper { ctx, .. }) = guard.as_ref() else { unreachable!() };
                run_whisper(app, ctx, audio, req, &self.cancel)?
            }
        };
        drop(guard);

        tidy_words(&mut words);
        if def.engine == Engine::Parakeet {
            stretch_compressed_words(&mut words);
        }
        if req.refine {
            refine_with_energy(&mut words, audio);
        }
        enforce_min_word_duration(&mut words, 0.1);
        if offset > 0.0 {
            for w in &mut words {
                w.start += offset;
                w.end += offset;
            }
        }
        tidy_words(&mut words);
        emit(app, "done", 1.0, "Done");
        Ok(TranscribeResult {
            words,
            language,
            model_id: def.id.into(),
            engine: def.engine,
            elapsed_secs: t0.elapsed().as_secs_f64(),
            audio_secs,
        })
    }
}

/// Fix overlaps/zero-length words and trim whitespace.
fn tidy_words(words: &mut Vec<Word>) {
    words.retain(|w| !w.text.trim().is_empty());
    for w in words.iter_mut() {
        w.text = w.text.trim().to_string();
    }
    words.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap_or(std::cmp::Ordering::Equal));
    let n = words.len();
    for i in 0..n {
        let next_start = if i + 1 < n { Some(words[i + 1].start) } else { None };
        let w = &mut words[i];
        if let Some(ns) = next_start {
            if w.end > ns {
                w.end = ns;
            }
        }
        if w.end < w.start + 0.04 {
            w.end = w.start + 0.04;
            if let Some(ns) = next_start {
                if w.end > ns {
                    w.end = ns.max(w.start + 0.01);
                }
            }
        }
    }
}

// ---------------------------------------------------------------- timing post-processing

/// Rough time it takes to say a word (German/English average ~14 letters per second).
fn expected_duration(text: &str) -> f64 {
    let letters = text.chars().filter(|c| c.is_alphanumeric()).count() as f64;
    (0.07 * letters + 0.05).clamp(0.12, 1.4)
}

/// Parakeet sometimes squeezes a long word into a fraction of its real length (all sub-word
/// tokens emitted in one burst), leaving a fake pause after it. Stretch such words into the
/// following gap up to a plausible length. Never overlaps the next word.
fn stretch_compressed_words(words: &mut [Word]) {
    let n = words.len();
    for i in 0..n {
        let next_start = if i + 1 < n { words[i + 1].start } else { f64::MAX };
        let w = &mut words[i];
        let exp = expected_duration(&w.text);
        if w.end - w.start < exp * 0.75 && next_start > w.end + 0.03 {
            w.end = w.end.max((w.start + exp).min(next_start));
        }
    }
}

/// Gives every word at least `min` seconds on screen, borrowing from the gaps around it, so no
/// word flashes for a single frame.
fn enforce_min_word_duration(words: &mut [Word], min: f64) {
    let n = words.len();
    for i in 0..n {
        let dur = words[i].end - words[i].start;
        if dur >= min {
            continue;
        }
        let next_start = if i + 1 < n { words[i + 1].start } else { f64::MAX };
        let prev_end = if i > 0 { words[i - 1].end } else { 0.0 };
        let w = &mut words[i];
        // first extend into the gap after, then into the gap before
        w.end = (w.start + min).min(next_start).max(w.end);
        let short = min - (w.end - w.start);
        if short > 0.0 {
            w.start = (w.start - short).max(prev_end);
        }
    }
}

// ---------------------------------------------------------------- audio-based refinement

/// Finds pauses (silences >= 120 ms) with an adaptive energy threshold and uses them to fix the
/// typical boundary errors of both engines: Parakeet tends to start words early after a pause and
/// lets words run into the pause; Whisper's DTW tends to start words late after a pause.
/// Timings inside continuous speech are left alone.
pub fn refine_with_energy(words: &mut [Word], audio: &[f32]) {
    if words.is_empty() || audio.len() < 1600 {
        return;
    }
    let hop = 160; // 10 ms
    let frames: Vec<f32> = audio
        .chunks(hop)
        .map(|c| {
            let e = c.iter().map(|x| x * x).sum::<f32>() / c.len() as f32;
            10.0 * (e + 1e-10).log10()
        })
        .collect();
    let mut sorted = frames.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let pct = |p: f64| sorted[((sorted.len() - 1) as f64 * p) as usize];
    let floor = pct(0.10);
    let peak = pct(0.99);
    if peak - floor < 15.0 {
        return; // no usable dynamics (constant music/noise): don't touch anything
    }
    // Only audio close to the noise floor counts as a pause. With a music bed or room tone the
    // quiet tail of a word sits well above the floor, so it is (correctly) still speech.
    let silent_thr = (floor + 6.0).min(peak - 30.0);
    let mut speech: Vec<bool> = frames.iter().map(|&d| d > silent_thr).collect();
    // close tiny gaps (< 60 ms) inside speech, drop blips (< 40 ms)
    fill_runs(&mut speech, false, 6);
    fill_runs(&mut speech, true, 4);
    // silence intervals in seconds
    let mut sil: Vec<(f64, f64)> = Vec::new();
    let mut i = 0;
    while i < speech.len() {
        if !speech[i] {
            let a = i;
            while i < speech.len() && !speech[i] {
                i += 1;
            }
            if i - a >= 12 {
                sil.push((a as f64 * 0.01, i as f64 * 0.01));
            }
        } else {
            i += 1;
        }
    }
    if sil.is_empty() {
        return;
    }
    let n = words.len();
    let mut prev_end_list: Vec<f64> = Vec::with_capacity(n);
    for wi in 0..n {
        if wi > 0 {
            prev_end_list.push(words[wi - 1].end);
        }
        let prev_start = if wi > 0 { words[wi - 1].start } else { f64::MIN };
        let next_start = if wi + 1 < n { words[wi + 1].start } else { f64::MAX };
        let w = &mut words[wi];
        // 1) start inside a pause. Usually the word simply starts at the speech onset after the
        //    pause. But if the model put the *whole* word inside the silence, it was most likely
        //    the last word *before* the pause (spoken in speech nobody else claims) — moving it
        //    after the pause would make it jump into the next caption and flash for a frame.
        if let Some(&(s0, s1)) = sil.iter().find(|&&(s0, s1)| w.start >= s0 - 0.005 && w.start < s1) {
            let inside = w.end <= s1 + 0.04;
            let exp = expected_duration(&w.text);
            let prev_end = if wi > 0 { prev_end_list[wi - 1] } else { 0.0 };
            if inside && s0 - prev_end >= exp * 0.6 {
                w.start = (s0 - exp).max(prev_end).max(prev_start + 0.02);
                w.end = s0 + 0.02;
            } else if s1 < next_start - 0.03 {
                w.start = s1;
            }
        } else if let Some(&(_, s1)) = sil.iter().rev().find(|&&(s0, s1)| s1 <= w.start && s0 > prev_start && w.start - s1 < 0.5) {
            // 2) a pause ended shortly before this word and nothing was said in between -> start at onset
            w.start = s1;
        }
        // 3) trailing pause inside the word -> end the word where the pause begins
        if let Some(&(s0, _)) = sil.iter().find(|&&(s0, _)| s0 > w.start + 0.06 && s0 < w.end) {
            w.end = s0 + 0.02;
        }
        if w.end < w.start + 0.05 {
            w.end = (w.start + 0.05).min(next_start.max(w.start + 0.01));
        }
    }
    // keep order / no overlaps
    for wi in 1..n {
        if words[wi].start < words[wi - 1].start {
            words[wi].start = words[wi - 1].start + 0.01;
        }
        if words[wi - 1].end > words[wi].start {
            words[wi - 1].end = words[wi].start;
        }
    }
}

fn fill_runs(v: &mut [bool], value: bool, max_len: usize) {
    // flips runs of `value` that are shorter than max_len and surrounded by !value
    let mut i = 0;
    while i < v.len() {
        if v[i] == value {
            let a = i;
            while i < v.len() && v[i] == value {
                i += 1;
            }
            if a > 0 && i < v.len() && i - a < max_len {
                for x in &mut v[a..i] {
                    *x = !value;
                }
            }
        } else {
            i += 1;
        }
    }
}

// ---------------------------------------------------------------- Parakeet

/// Picks chunk boundaries at quiet points so long audio can be processed piecewise.
fn chunk_bounds(samples: &[f32], target_secs: f64, search_secs: f64) -> Vec<(usize, usize)> {
    let sr = 16000usize;
    let target = (target_secs * sr as f64) as usize;
    let search = (search_secs * sr as f64) as usize;
    let win = sr / 20; // 50 ms energy windows
    let mut out = Vec::new();
    let mut start = 0usize;
    while start < samples.len() {
        if samples.len() - start <= target + search / 2 {
            out.push((start, samples.len()));
            break;
        }
        let lo = start + target - search;
        let hi = (start + target).min(samples.len() - win);
        let mut best = hi;
        let mut best_e = f32::MAX;
        let mut i = lo;
        while i + win <= hi {
            let e: f32 = samples[i..i + win].iter().map(|x| x * x).sum();
            if e < best_e {
                best_e = e;
                best = i + win / 2;
            }
            i += win / 2;
        }
        out.push((start, best));
        start = best;
    }
    out
}

fn run_parakeet(
    app: Option<&AppHandle>,
    model: &mut crate::parakeet::ParakeetTdt,
    audio: &[f32],
    cancel: &AtomicBool,
) -> Result<Vec<Word>> {
    let chunks = chunk_bounds(audio, 90.0, 25.0);
    let n = chunks.len();
    let mut words = Vec::new();
    for (i, (a, b)) in chunks.into_iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Err(anyhow!("cancelled"));
        }
        emit(app, "transcribing", i as f64 / n as f64, format!("Transcribing part {} of {}", i + 1, n));
        let offset = a as f64 / 16000.0;
        let mut chunk = audio[a..b].to_vec();
        chunk.extend(std::iter::repeat_n(0.0f32, 16000 / 4)); // short tail so the last word isn't clipped
        let res = model.transcribe(&chunk).map_err(|e| anyhow!("Parakeet failed: {e:#}"))?;
        let chunk_len = (b - a) as f64 / 16000.0;
        for w in res {
            words.push(Word {
                text: w.text,
                start: w.start + offset,
                end: w.end.min(chunk_len) + offset,
                conf: Some(w.conf),
            });
        }
    }
    Ok(words)
}

// ---------------------------------------------------------------- Whisper

fn run_whisper(
    app: Option<&AppHandle>,
    ctx: &whisper_rs::WhisperContext,
    audio: &[f32],
    req: &TranscribeRequest,
    cancel: &Arc<AtomicBool>,
) -> Result<(Vec<Word>, Option<String>)> {
    use whisper_rs::{FullParams, SamplingStrategy};
    let mut state = ctx.create_state().map_err(|e| anyhow!("{e}"))?;
    let mut p = FullParams::new(SamplingStrategy::BeamSearch { beam_size: 5, patience: -1.0 });
    let lang = if req.language == "auto" { None } else { Some(req.language.as_str()) };
    p.set_language(lang.or(Some("auto")));
    p.set_token_timestamps(true);
    p.set_print_progress(false);
    p.set_print_realtime(false);
    p.set_print_special(false);
    p.set_print_timestamps(false);
    p.set_suppress_blank(true);
    p.set_suppress_nst(true);
    p.set_no_speech_thold(0.6);
    p.set_no_context(false);
    let threads = if req.max_threads == 0 { util::logical_cores() } else { req.max_threads };
    p.set_n_threads(threads.clamp(1, 64) as i32);
    if let Some(pr) = req.prompt.as_deref().filter(|s| !s.trim().is_empty()) {
        p.set_initial_prompt(pr);
    }
    // NOTE: whisper-rs 0.16's *_callback_safe helpers cast their user data to the wrong type
    // (random aborts / UB), so we install plain C callbacks with our own user data instead.
    struct CbData {
        app: Option<AppHandle>,
        cancel: Arc<AtomicBool>,
    }
    unsafe extern "C" fn on_progress(
        _ctx: *mut whisper_rs_sys::whisper_context,
        _st: *mut whisper_rs_sys::whisper_state,
        pct: std::os::raw::c_int,
        user: *mut std::ffi::c_void,
    ) {
        let d = unsafe { &*(user as *const CbData) };
        emit(d.app.as_ref(), "transcribing", pct as f64 / 100.0, format!("Transcribing… {pct}%"));
    }
    unsafe extern "C" fn on_abort(user: *mut std::ffi::c_void) -> bool {
        let d = unsafe { &*(user as *const CbData) };
        d.cancel.load(Ordering::Relaxed)
    }
    let cb = Box::new(CbData { app: app.cloned(), cancel: cancel.clone() });
    let cb_ptr = &*cb as *const CbData as *mut std::ffi::c_void;
    unsafe {
        p.set_progress_callback(Some(on_progress));
        p.set_progress_callback_user_data(cb_ptr);
        p.set_abort_callback(Some(on_abort));
        p.set_abort_callback_user_data(cb_ptr);
    }
    emit(app, "transcribing", 0.0, "Transcribing…");
    let full = state.full(p, audio);
    drop(cb); // callbacks are no longer used after full() returns
    full.map_err(|e| {
        if cancel.load(Ordering::Relaxed) { anyhow!("cancelled") } else { anyhow!("Whisper failed: {e}") }
    })?;

    let lang_id = state.full_lang_id_from_state();
    let detected = whisper_rs::get_lang_str(lang_id).map(|s| s.to_string());

    struct Tok {
        text: String,
        t: f64,
        t1: f64,
        p: f32,
        new_word: bool,
    }
    let mut toks: Vec<Tok> = Vec::new();
    for seg in state.as_iter() {
        let n = seg.n_tokens();
        let mut first_in_seg = true;
        for i in 0..n {
            let Some(tok) = seg.get_token(i) else { continue };
            let text = tok.to_str_lossy().map(|c| c.to_string()).unwrap_or_default();
            if text.starts_with("[_") || text.starts_with("<|") || text.is_empty() {
                continue;
            }
            let d = tok.token_data();
            let t = if d.t_dtw >= 0 { d.t_dtw as f64 / 100.0 } else { d.t0 as f64 / 100.0 };
            let new_word = first_in_seg || text.starts_with(' ');
            first_in_seg = false;
            toks.push(Tok { text, t, t1: d.t1 as f64 / 100.0, p: d.p, new_word });
        }
    }

    // Merge sub-word tokens into words. Punctuation-only tokens stick to the previous word.
    let mut words: Vec<Word> = Vec::new();
    let mut probs: Vec<Vec<f32>> = Vec::new();
    for tk in toks {
        let trimmed = tk.text.trim();
        let is_punct = !trimmed.is_empty() && trimmed.chars().all(|c| c.is_ascii_punctuation() || "„“”‚‘’«»…–—".contains(c));
        let starts_with_opening = trimmed.starts_with(['"', '(', '„', '«', '\'', '‚', '“']) && trimmed.chars().count() == 1;
        if (tk.new_word && !(is_punct && !starts_with_opening)) || words.is_empty() {
            words.push(Word { text: trimmed.to_string(), start: tk.t, end: tk.t1.max(tk.t), conf: None });
            probs.push(vec![tk.p]);
        } else {
            let w = words.last_mut().unwrap();
            w.text.push_str(if tk.new_word { trimmed } else { &tk.text });
            w.end = w.end.max(tk.t1);
            probs.last_mut().unwrap().push(tk.p);
        }
    }
    // Word end = start of next word unless there's a real pause.
    let n = words.len();
    for i in 0..n {
        let next = if i + 1 < n { Some(words[i + 1].start) } else { None };
        let w = &mut words[i];
        let p = &probs[i];
        w.conf = Some(p.iter().sum::<f32>() / p.len().max(1) as f32);
        match next {
            Some(ns) => {
                // DTW start times are precise; whisper's raw t1 is coarse. Prefer the next start,
                // but cap word length so pauses still show up.
                let est = (w.start + 0.12 + 0.07 * w.text.chars().count() as f64).max(w.end.min(ns));
                w.end = ns.min(est.max(w.start + 0.05));
            }
            None => {
                w.end = w.end.max(w.start + 0.3);
            }
        }
    }
    Ok((words, detected))
}
