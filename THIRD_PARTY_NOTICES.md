# Third-party notices

Capsmith is built on the work of others. This file lists what ships inside the installer and what the
app downloads on first use. Capsmith itself is licensed under the GPL-3.0, see [LICENSE](LICENSE).

## Bundled in the installer

| Component | Licence | Notes |
|---|---|---|
| Anton, Bebas Neue, Inter, Montserrat, Poppins fonts | SIL Open Font License 1.1 | Licence texts next to the fonts in `static/fonts/OFL-*.txt` |
| ONNX Runtime (`onnxruntime.dll`) | MIT | Microsoft, https://github.com/microsoft/onnxruntime |
| DirectML (`DirectML.dll`) | Microsoft DirectML redistributable licence | NuGet package `Microsoft.AI.DirectML` |
| whisper.cpp (via `whisper-rs`) | MIT | https://github.com/ggml-org/whisper.cpp |
| Tauri, Svelte and the other Rust crates / npm packages | MIT / Apache-2.0 (mostly) | See `Cargo.lock` / `pnpm-lock.yaml`; `cargo license` and `pnpm licenses list` print the full list |

The Parakeet TDT decoder in `src-tauri/src/parakeet.rs` is adapted from
[transcribe-rs](https://github.com/cjpais/transcribe-rs), which is under this licence:

```
MIT License

Copyright (c) 2025 Ilya Stupakov

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Downloaded by the app (not part of this repository or the installer)

| Component | Source | Licence |
|---|---|---|
| Parakeet TDT 0.6B v3 (ONNX export) | `huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx`, original model by NVIDIA | CC-BY-4.0 |
| Whisper Large v3 / v3 Turbo (ggml) | `huggingface.co/ggerganov/whisper.cpp`, original models by OpenAI | MIT |
| Silero VAD (ggml) | `huggingface.co/ggml-org/whisper-vad` | MIT |
| FFmpeg (optional; a system FFmpeg on PATH is used if present) | gyan.dev "release essentials" build | GPL-3.0 (that build) |

Capsmith runs FFmpeg as a separate program and does not link against it.
