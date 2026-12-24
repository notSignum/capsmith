//! Local speech model catalog + downloader. Everything is stored under
//! %LOCALAPPDATA%\Capsmith\models\<model id>\ and used fully offline afterwards.

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use anyhow::{Result, anyhow};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::util;

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Parakeet,
    Whisper,
}

pub struct ModelFile {
    pub url: &'static str,
    pub name: &'static str,
    pub size: u64,
}

pub struct ModelDef {
    pub id: &'static str,
    pub name: &'static str,
    pub engine: Engine,
    pub description: &'static str,
    pub strengths: &'static [&'static str],
    pub languages: &'static str,
    pub recommended: bool,
    pub files: &'static [ModelFile],
}

pub static CATALOG: &[ModelDef] = &[
    ModelDef {
        id: "parakeet-v3-int8",
        name: "Parakeet TDT v3",
        engine: Engine::Parakeet,
        description: "NVIDIA's Parakeet TDT 0.6B v3. Very fast, and it outputs word timings natively (no alignment guesswork), so it's the best choice for word-by-word captions.",
        strengths: &["Best word timing", "Very fast", "Punctuation & capitals"],
        languages: "English, German + 23 European languages (auto-detected)",
        recommended: true,
        files: &[
            ModelFile { url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/encoder-model.int8.onnx", name: "encoder-model.int8.onnx", size: 652_183_999 },
            ModelFile { url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/decoder_joint-model.int8.onnx", name: "decoder_joint-model.int8.onnx", size: 18_202_004 },
            ModelFile { url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/nemo128.onnx", name: "nemo128.onnx", size: 139_764 },
            ModelFile { url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/vocab.txt", name: "vocab.txt", size: 93_939 },
        ],
    },
    ModelDef {
        id: "parakeet-v3-fp32",
        name: "Parakeet TDT v3 (full precision)",
        engine: Engine::Parakeet,
        description: "Same model without quantization. Marginally more accurate, about 4x larger and somewhat slower.",
        strengths: &["Best word timing", "Highest Parakeet accuracy"],
        languages: "English, German + 23 European languages (auto-detected)",
        recommended: false,
        files: &[
            ModelFile { url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/encoder-model.onnx", name: "encoder-model.onnx", size: 41_770_866 },
            ModelFile { url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/encoder-model.onnx.data", name: "encoder-model.onnx.data", size: 2_435_420_160 },
            ModelFile { url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/decoder_joint-model.onnx", name: "decoder_joint-model.onnx", size: 72_520_893 },
            ModelFile { url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/nemo128.onnx", name: "nemo128.onnx", size: 139_764 },
            ModelFile { url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/vocab.txt", name: "vocab.txt", size: 93_939 },
        ],
    },
    ModelDef {
        id: "whisper-large-v3-turbo",
        name: "Whisper Large v3 Turbo",
        engine: Engine::Whisper,
        description: "OpenAI Whisper via whisper.cpp with DTW word timestamps (the same technique whisper-timestamped uses). Robust with music/noise, supports vocabulary hints and 99 languages.",
        strengths: &["Robust in noise/music", "Vocabulary hints", "99 languages"],
        languages: "99 languages incl. English & German",
        recommended: false,
        files: &[
            ModelFile { url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin", name: "ggml-large-v3-turbo.bin", size: 1_624_555_275 },
            ModelFile { url: "https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin", name: "ggml-silero-v5.1.2.bin", size: 885_098 },
        ],
    },
    ModelDef {
        id: "whisper-large-v3",
        name: "Whisper Large v3",
        engine: Engine::Whisper,
        description: "The full Whisper Large v3. Slightly more accurate than Turbo on hard audio, but several times slower.",
        strengths: &["Highest Whisper accuracy", "Vocabulary hints", "99 languages"],
        languages: "99 languages incl. English & German",
        recommended: false,
        files: &[
            ModelFile { url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3.bin", name: "ggml-large-v3.bin", size: 3_095_033_483 },
            ModelFile { url: "https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin", name: "ggml-silero-v5.1.2.bin", size: 885_098 },
        ],
    },
];

#[derive(Serialize, Clone)]
pub struct ModelStatus {
    pub id: String,
    pub name: String,
    pub engine: Engine,
    pub description: String,
    pub strengths: Vec<String>,
    pub languages: String,
    pub recommended: bool,
    pub size_bytes: u64,
    pub installed: bool,
    pub path: String,
}

pub fn def(id: &str) -> Option<&'static ModelDef> {
    CATALOG.iter().find(|m| m.id == id)
}

pub fn model_dir(id: &str) -> PathBuf {
    util::models_dir().join(id)
}

pub fn is_installed(m: &ModelDef) -> bool {
    let d = model_dir(m.id);
    m.files.iter().all(|f| d.join(f.name).is_file())
}

pub fn list() -> Vec<ModelStatus> {
    CATALOG
        .iter()
        .map(|m| ModelStatus {
            id: m.id.into(),
            name: m.name.into(),
            engine: m.engine,
            description: m.description.into(),
            strengths: m.strengths.iter().map(|s| s.to_string()).collect(),
            languages: m.languages.into(),
            recommended: m.recommended,
            size_bytes: m.files.iter().map(|f| f.size).sum(),
            installed: is_installed(m),
            path: model_dir(m.id).display().to_string(),
        })
        .collect()
}

pub async fn download(app: &AppHandle, id: &str, cancel: Arc<AtomicBool>) -> Result<()> {
    let m = def(id).ok_or_else(|| anyhow!("unknown model {id}"))?;
    let dir = model_dir(id);
    std::fs::create_dir_all(&dir)?;
    let total: u64 = m.files.iter().map(|f| f.size).sum();
    let mut base = 0u64;
    for f in m.files {
        let dest = dir.join(f.name);
        if !dest.is_file() {
            util::download_file(app, id, f.url, &dest, base, total, cancel.clone()).await?;
        }
        base += f.size;
    }
    let _ = app.emit(
        "download-progress",
        util::DownloadProgress {
            id: id.into(),
            file: String::new(),
            downloaded: total,
            total,
            done: true,
            error: None,
        },
    );
    Ok(())
}

pub fn delete(id: &str) -> Result<()> {
    let d = model_dir(id);
    if d.is_dir() {
        std::fs::remove_dir_all(d)?;
    }
    Ok(())
}
