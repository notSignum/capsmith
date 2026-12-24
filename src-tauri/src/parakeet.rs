//! Parakeet TDT inference with *proper* token-and-duration decoding.
//!
//! Based on transcribe-rs's Parakeet engine (MIT, cjpais), which decodes TDT like a plain RNN-T
//! and throws the predicted durations away. Without durations a word's end can only be guessed
//! from where the next token starts — often a separate "space" token emitted early — which
//! produced fake pauses and captions that vanished before a word was finished. Here every token
//! keeps its predicted duration, so word ends come straight from the model.

use std::path::Path;

use anyhow::{Context, Result, anyhow};
use ndarray::{Array1, Array2, Array3, ArrayD, ArrayViewD, Axis, IxDyn};
use ort::inputs;
use ort::session::Session;
use ort::session::builder::GraphOptimizationLevel;
use ort::value::TensorRef;

/// 10 ms feature hop x 8x subsampling
const FRAME_SECS: f64 = 0.08;
/// Duration classes predicted by parakeet-tdt (in encoder frames)
const DURATIONS: [usize; 5] = [0, 1, 2, 3, 4];
const MAX_TOKENS_PER_STEP: usize = 10;
const LEADING_PAD_MS: usize = 250;

pub struct ParakeetTdt {
    encoder: Session,
    decoder_joint: Session,
    preprocessor: Session,
    vocab: Vec<String>,
    blank: i32,
    vocab_size: usize,
}

#[derive(Debug, Clone)]
pub struct TdtWord {
    pub text: String,
    pub start: f64,
    pub end: f64,
    pub conf: f32,
}

fn session(path: &Path, gpu: bool, threads: usize) -> Result<Session> {
    session_inner(path, gpu, threads).map_err(|e| anyhow!("{e}"))
}

fn session_inner(path: &Path, gpu: bool, threads: usize) -> std::result::Result<Session, ort::Error> {
    let mut b = Session::builder()?.with_optimization_level(GraphOptimizationLevel::Level3)?;
    if threads > 0 {
        b = b.with_intra_threads(threads)?;
    }
    let mut eps = Vec::new();
    if gpu {
        // DirectML needs sequential execution and no memory pattern
        b = b.with_parallel_execution(false)?.with_memory_pattern(false)?;
        eps.push(ort::ep::DirectML::default().build());
    }
    eps.push(ort::ep::CPU::default().build());
    Ok(b.with_execution_providers(eps)?.commit_from_file(path)?)
}

fn load_vocab(path: &Path) -> Result<(Vec<String>, i32)> {
    let txt = std::fs::read_to_string(path)?;
    let mut entries: Vec<(usize, String)> = Vec::new();
    for line in txt.lines() {
        let Some((tok, id)) = line.rsplit_once(' ') else { continue };
        let id: usize = id.trim().parse().context("bad vocab line")?;
        entries.push((id, tok.replace('\u{2581}', " ")));
    }
    let size = entries.iter().map(|e| e.0).max().unwrap_or(0) + 1;
    let mut vocab = vec![String::new(); size];
    let mut blank = -1;
    for (id, tok) in entries {
        if tok == "<blk>" {
            blank = id as i32;
        }
        vocab[id] = tok;
    }
    if blank < 0 {
        return Err(anyhow!("vocabulary has no <blk> token"));
    }
    Ok((vocab, blank))
}

impl ParakeetTdt {
    pub fn load(dir: &Path, int8: bool, gpu: bool, threads: usize) -> Result<Self> {
        let pick = |name: &str| {
            let q = dir.join(format!("{name}.int8.onnx"));
            if int8 && q.is_file() { q } else { dir.join(format!("{name}.onnx")) }
        };
        let encoder = session(&pick("encoder-model"), gpu, threads).context("loading encoder")?;
        let decoder_joint = session(&pick("decoder_joint-model"), gpu, threads).context("loading decoder")?;
        // the mel preprocessor is tiny; keep it on CPU
        let preprocessor = session(&dir.join("nemo128.onnx"), false, threads).context("loading preprocessor")?;
        let (vocab, blank) = load_vocab(&dir.join("vocab.txt"))?;
        let vocab_size = vocab.len();
        Ok(Self { encoder, decoder_joint, preprocessor, vocab, blank, vocab_size })
    }

    /// Transcribe 16 kHz mono samples. Returned times are relative to the start of `samples`.
    pub fn transcribe(&mut self, samples: &[f32]) -> Result<Vec<TdtWord>> {
        let pad = LEADING_PAD_MS * 16;
        let mut audio = vec![0.0f32; pad];
        audio.extend_from_slice(samples);
        let n = audio.len();

        // features
        let wave = Array2::from_shape_vec((1, n), audio)?.into_dyn();
        let wave_len = Array1::from_vec(vec![n as i64]).into_dyn();
        let (feats, feats_len) = {
            let out = self.preprocessor.run(inputs![
                "waveforms" => TensorRef::from_array_view(wave.view())?,
                "waveforms_lens" => TensorRef::from_array_view(wave_len.view())?,
            ])?;
            let f = out.get("features").ok_or_else(|| anyhow!("no features"))?.try_extract_array::<f32>()?.to_owned();
            let l = out.get("features_lens").ok_or_else(|| anyhow!("no features_lens"))?.try_extract_array::<i64>()?.to_owned();
            (f, l)
        };
        // encoder
        let (enc, enc_len) = {
            let out = self.encoder.run(inputs![
                "audio_signal" => TensorRef::from_array_view(feats.view())?,
                "length" => TensorRef::from_array_view(feats_len.view())?,
            ])?;
            let e = out.get("outputs").ok_or_else(|| anyhow!("no encoder outputs"))?.try_extract_array::<f32>()?.to_owned();
            let l = out.get("encoded_lengths").ok_or_else(|| anyhow!("no encoded_lengths"))?.try_extract_array::<i64>()?.to_owned();
            (e.permuted_axes(IxDyn(&[0, 2, 1])).to_owned(), l)
        };
        let frames = enc.index_axis(Axis(0), 0).to_owned(); // [T, D]
        let t_len = (*enc_len.iter().next().unwrap_or(&0) as usize).min(frames.shape()[0]);

        // TDT greedy decode with durations
        let mut state = self.initial_state()?;
        let mut toks: Vec<(i32, usize, usize, f32)> = Vec::new(); // (id, frame, duration, prob)
        let mut t = 0usize;
        let mut emitted = 0usize;
        while t < t_len {
            let step = frames.index_axis(Axis(0), t).to_owned().into_dyn();
            let prev = toks.last().map(|x| x.0).unwrap_or(self.blank);
            let (logits, new_state) = self.decode_step(prev, &state, &step.view())?;
            let l = logits.as_slice().ok_or_else(|| anyhow!("logits not contiguous"))?;
            let (vocab_logits, dur_logits) = l.split_at(self.vocab_size.min(l.len()));
            let (token, max_logit) = argmax(vocab_logits);
            let dur = if dur_logits.len() >= DURATIONS.len() {
                DURATIONS[argmax(&dur_logits[..DURATIONS.len()]).0]
            } else {
                0
            };
            if token as i32 != self.blank {
                let denom: f32 = vocab_logits.iter().map(|x| (x - max_logit).exp()).sum();
                state = new_state;
                toks.push((token as i32, t, dur, 1.0 / denom.max(1e-9)));
                emitted += 1;
            }
            if dur > 0 {
                t += dur;
                emitted = 0;
            } else if token as i32 == self.blank || emitted >= MAX_TOKENS_PER_STEP {
                t += 1;
                emitted = 0;
            }
        }

        // group tokens into words ("▁" / leading space starts a word)
        let offset = LEADING_PAD_MS as f64 / 1000.0;
        let mut words: Vec<TdtWord> = Vec::new();
        let mut probs: Vec<Vec<f32>> = Vec::new();
        let mut space_pending = false;
        for (i, &(id, frame, dur, p)) in toks.iter().enumerate() {
            let piece = self.vocab.get(id as usize).cloned().unwrap_or_default();
            if piece.starts_with("<") && piece.ends_with('>') {
                continue; // special tokens
            }
            let start = frame as f64 * FRAME_SECS - offset;
            // a 0-duration token ends where the next token starts
            let end = if dur > 0 {
                (frame + dur) as f64 * FRAME_SECS - offset
            } else {
                toks.get(i + 1).map(|n| n.1 as f64 * FRAME_SECS - offset).unwrap_or(start + FRAME_SECS)
            };
            // A lone "▁" token is a word boundary on its own: numbers are always spelled "▁" + digits,
            // so the boundary must carry over to the next token or "über ▁600" becomes "über600".
            let starts_space = piece.starts_with(' ');
            let text = piece.trim();
            if text.is_empty() {
                space_pending |= starts_space;
                continue;
            }
            let new_word = starts_space || space_pending || words.is_empty();
            space_pending = false;
            if new_word {
                words.push(TdtWord { text: text.to_string(), start, end, conf: 0.0 });
                probs.push(vec![p]);
            } else if let Some(w) = words.last_mut() {
                w.text.push_str(text);
                // Punctuation is often emitted late (right before the next word), so it must not
                // stretch the word across a pause.
                let is_punct = text.chars().all(|c| !c.is_alphanumeric());
                if !is_punct {
                    w.end = w.end.max(end);
                }
                probs.last_mut().unwrap().push(p);
            }
        }
        for (w, p) in words.iter_mut().zip(probs) {
            w.conf = p.iter().copied().fold(1.0f32, f32::min);
            w.start = w.start.max(0.0);
            w.end = w.end.max(w.start + 0.04);
        }
        Ok(words)
    }

    fn initial_state(&self) -> Result<(Array3<f32>, Array3<f32>)> {
        let shape = |name: &str| -> Result<Vec<i64>> {
            let i = self
                .decoder_joint
                .inputs()
                .iter()
                .find(|x| x.name() == name)
                .ok_or_else(|| anyhow!("decoder has no input {name}"))?;
            Ok(i.dtype().tensor_shape().ok_or_else(|| anyhow!("no shape for {name}"))?.to_vec())
        };
        let s1 = shape("input_states_1")?;
        let s2 = shape("input_states_2")?;
        Ok((
            Array3::zeros((s1[0] as usize, 1, s1[2] as usize)),
            Array3::zeros((s2[0] as usize, 1, s2[2] as usize)),
        ))
    }

    fn decode_step(
        &mut self,
        prev_token: i32,
        state: &(Array3<f32>, Array3<f32>),
        enc_step: &ArrayViewD<f32>,
    ) -> Result<(ArrayD<f32>, (Array3<f32>, Array3<f32>))> {
        let enc = enc_step.to_owned().insert_axis(Axis(0)).insert_axis(Axis(2));
        let targets = Array2::from_shape_vec((1, 1), vec![prev_token])?;
        let target_len = Array1::from_vec(vec![1i32]);
        let out = self.decoder_joint.run(inputs![
            "encoder_outputs" => TensorRef::from_array_view(enc.view())?,
            "targets" => TensorRef::from_array_view(targets.view())?,
            "target_length" => TensorRef::from_array_view(target_len.view())?,
            "input_states_1" => TensorRef::from_array_view(state.0.view())?,
            "input_states_2" => TensorRef::from_array_view(state.1.view())?,
        ])?;
        let logits = out.get("outputs").ok_or_else(|| anyhow!("no decoder outputs"))?.try_extract_array::<f32>()?;
        let s1 = out.get("output_states_1").ok_or_else(|| anyhow!("no state 1"))?.try_extract_array::<f32>()?;
        let s2 = out.get("output_states_2").ok_or_else(|| anyhow!("no state 2"))?.try_extract_array::<f32>()?;
        let logits = logits.to_owned().into_shape_with_order(IxDyn(&[logits.len()]))?;
        Ok((
            logits,
            (s1.to_owned().into_dimensionality()?, s2.to_owned().into_dimensionality()?),
        ))
    }
}

fn argmax(v: &[f32]) -> (usize, f32) {
    let mut best = 0;
    let mut bv = f32::NEG_INFINITY;
    for (i, &x) in v.iter().enumerate() {
        if x > bv {
            bv = x;
            best = i;
        }
    }
    (best, bv)
}
