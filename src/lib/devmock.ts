// Browser-only development mock of the Rust backend, so the UI can be exercised in a normal
// browser tab (`pnpm dev`). Never used inside the real app.
import { mockIPC } from '@tauri-apps/api/mocks';

export const DEV_MEDIA = '/dev-media/en_vertical.mp4';

export async function installDevMock() {
  const words = await fetch('/dev-media/words.json').then((r) => r.json());
  const peaks = Array.from({ length: 1700 }, (_, i) => Math.round(120 + 100 * Math.sin(i / 7) * Math.sin(i / 53)));
  const store: Record<string, string> = {};
  mockIPC((cmd, args: any) => {
    switch (cmd) {
      case 'ffmpeg_status':
        return { found: true, ffmpeg: 'ffmpeg.exe', ffprobe: 'ffprobe.exe', version: '7.1 (mock)', source: 'system', has_nvenc: true };
      case 'list_models':
        return [
          { id: 'parakeet-v3-int8', name: 'Parakeet TDT v3', engine: 'parakeet', description: 'mock', strengths: ['Best word timing', 'Very fast'], languages: 'en, de', recommended: true, size_bytes: 670e6, installed: true, path: '' },
          { id: 'whisper-large-v3-turbo', name: 'Whisper Large v3 Turbo', engine: 'whisper', description: 'mock', strengths: ['Robust'], languages: '99', recommended: false, size_bytes: 1.6e9, installed: false, path: '' },
        ];
      case 'logical_cores':
        return 32;
      case 'list_fonts':
        return [{ family: 'Arial', weights: [400, 700], italic: true }, { family: 'Impact', weights: [400], italic: false }];
      case 'hw_stats':
        return { cpu: 12 + Math.random() * 10, cores: 32, ramUsed: 30e9, ramTotal: 96e9, appRam: 2e8, gpu: { name: 'RTX', util: 5, vramUsed: 2e9, vramTotal: 16e9, temp: 41 } };
      case 'app_data_read':
        return store[args.name] ?? null;
      case 'app_data_write':
        store[args.name] = args.contents;
        return null;
      case 'app_dir':
        return 'C:\\mock';
      case 'probe_media':
        return {
          path: args.path, container: 'mov,mp4', duration: 17, start_time: 0, size_bytes: 13e6, mtime_ms: 1, has_video: true, has_audio: true,
          width: 1080, height: 1920, rotation: 0, fps: 30, fps_num: 30, fps_den: 1, video_codec: 'h264', video_profile: 'High',
          pix_fmt: 'yuv420p', video_bitrate: 6.3e6, color_primaries: null, color_transfer: null, color_space: null, color_range: 'tv',
          audio_codec: 'aac', audio_bitrate: 160000, audio_channels: 1, audio_sample_rate: 22050, overall_bitrate: 6.5e6, is_hdr: false,
        };
      case 'load_audio':
        return { peaks, peaksPerSec: 100, duration: 17 };
      case 'frame_times':
        return Array.from({ length: 510 }, (_, i) => i / 30);
      case 'detect_scenes':
        return [4.1, 8.0, 12.0];
      case 'transcribe':
        return { words, language: 'en', modelId: 'parakeet-v3-int8', engine: 'parakeet', elapsedSecs: 1.2, audioSecs: 17 };
      case 'file_exists':
        return true;
      case 'autosave_list':
        return Object.keys(store).filter((n) => n.startsWith('autosave-')).map((name) => ({ name, mtimeMs: 1 }));
      case 'autosave_remove':
        delete store[args.name];
        return null;
      case 'cache_size':
        return 61.4e6;
      case 'clear_cache':
        return 61.4e6;
      default:
        return null;
    }
  });
}
