// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // developer self-test: capsmith.exe --transcribe-test <file> <model> [lang] [gpu]
    if cfg!(debug_assertions) && std::env::args().nth(1).as_deref() == Some("--transcribe-test") {
        transcribe_test();
        return;
    }
    if cfg!(debug_assertions) && std::env::args().nth(1).as_deref() == Some("--export-test") {
        export_test();
        return;
    }
    capsmith_lib::run()
}

#[cfg(debug_assertions)]
fn transcribe_test() {
    capsmith_lib::setup_runtime_dlls();
    
    let args: Vec<String> = std::env::args().skip(1).collect();
    let path = &args[1];
    let model = &args[2];
    let lang = args.get(3).cloned().unwrap_or_else(|| "auto".into());
    let gpu = args.get(4).map(|s| s == "gpu").unwrap_or(false);
    let rt = tokio::runtime::Runtime::new().unwrap();
    let samples = rt.block_on(capsmith_lib::ffmpeg::extract_audio_16k(path)).unwrap();
    println!("audio: {:.2}s", samples.len() as f64 / 16000.0);
    let tr = capsmith_lib::transcribe::Transcriber::default();
    let req: capsmith_lib::transcribe::TranscribeRequest = serde_json::from_value(serde_json::json!({
        "modelId": model, "language": lang, "prompt": null, "maxThreads": 0, "lowPriority": false,
        "useGpu": gpu, "rangeStart": null, "rangeEnd": null, "refine": args.get(5).map(|s| s != "norefine").unwrap_or(true)
    })).unwrap();
    let r = tr.run(None, &samples, &req).unwrap();
    println!("lang={:?} elapsed={:.2}s for {:.1}s audio", r.language, r.elapsed_secs, r.audio_secs);
    for w in &r.words {
        println!("{:7.3} {:7.3}  {}", w.start, w.end, w.text);
    }
}

#[cfg(not(debug_assertions))]
fn transcribe_test() {}

/// capsmith.exe --export-test <video> <out> : overlay a red box between 4.1s and 8.0s
#[cfg(debug_assertions)]
fn export_test() {
    use capsmith_lib::export::*;
    let args: Vec<String> = std::env::args().skip(2).collect();
    let (src, out) = (args[0].clone(), args[1].clone());
    let rt = tokio::runtime::Runtime::new().unwrap();
    rt.block_on(async move {
        let info = capsmith_lib::ffmpeg::probe(&src).await.unwrap();
        let (w, h) = (info.width, info.height);
        let ex = Exporter::default();
        let id = ex.prepare(w, h).unwrap();
        let job = ex.get(&id).unwrap();
        // frame 0: blank (1x1 crop), frame 1: red 200x200 box at (100,100)
        push_frame(job.clone(), 0, Some((0, 0, 1, 1)), vec![0; 4]).await.unwrap();
        let mut red = vec![0u8; 200 * 200 * 4];
        for px in red.chunks_mut(4) { px.copy_from_slice(&[255, 0, 0, 255]); }
        push_frame(job.clone(), 1, Some((100, 100, 200, 200)), red).await.unwrap();
        let times = capsmith_lib::ffmpeg::frame_times(&src, info.start_time).await.unwrap();
        let mut segs = Vec::new();
        let mut last = u32::MAX;
        let mut starts = Vec::new();
        for (i, &t) in times.iter().enumerate() {
            let k = if (4.1 - 1e-6..8.0 - 1e-6).contains(&t) { 1 } else { 0 };
            if k != last { last = k; starts.push((k, if i == 0 { 0.0 } else { (t - 0.002f64).max(0.0) })); }
        }
        for (i, (k, s)) in starts.iter().enumerate() {
            let e = if i + 1 < starts.len() { starts[i + 1].1 } else { *times.last().unwrap() };
            let e = e.max(s + 0.0005);
            segs.push(Segment { index: *k, duration: e - s });
        }
        let settings: EncodeSettings = serde_json::from_value(serde_json::json!({
            "mode": args.get(2).cloned().unwrap_or("burn".into()), "output": out, "source": src, "codec": args.get(3).cloned().unwrap_or("match".into()), "encoder": args.get(4).cloned().unwrap_or("cpu".into()),
            "quality": "visually_lossless", "crf": null, "includeAudio": true, "matteColor": null,
            "fpsNum": info.fps_num, "fpsDen": info.fps_den, "duration": info.duration, "maxThreads": 0, "lowPriority": false
        })).unwrap();
        let t0 = std::time::Instant::now();
        let r = run(None, id.clone(), job, segs, settings).await;
        ex.cleanup(&id);
        println!("result: {:?} in {:.1}s", r, t0.elapsed().as_secs_f64());
    });
}

#[cfg(not(debug_assertions))]
fn export_test() {}
