import { DURATION, FPS, HEIGHT, WIDTH, type createRenderer } from "./film";

async function avcConfig() {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return null;
  for (const codec of ["avc1.640028", "avc1.4d0028", "avc1.420028"]) {
    const config: VideoEncoderConfig = {
      codec, width: WIDTH, height: HEIGHT, framerate: FPS, bitrate: 10_000_000,
      avc: { format: "avc" }, latencyMode: "quality",
    };
    if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
  }
  return null;
}

// Unlike timers, messages aren't throttled to one per second in a hidden tab,
// so an export keeps its pace while the user is elsewhere.
function pause() {
  return new Promise<void>(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(null);
  });
}

export async function exportFilm(
  draw: ReturnType<typeof createRenderer>,
  progress: (percent: number) => void,
  signal: AbortSignal,
) {
  const [config, { Muxer, ArrayBufferTarget }] = await Promise.all([avcConfig(), import("mp4-muxer")]);
  if (!config) throw new Error("unsupported");
  signal.throwIfAborted();
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d", { alpha: false })!;
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target, fastStart: "in-memory",
    video: { codec: "avc", width: WIDTH, height: HEIGHT, frameRate: FPS },
  });
  const micros = (n: number) => Math.round(n * 1_000_000 / FPS);
  let failure: unknown;
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      try {
        // Some AVC implementations omit duration even when supplied on VideoFrame.
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        muxer.addVideoChunkRaw(bytes, chunk.type, chunk.timestamp, chunk.duration ?? micros(1), meta);
      } catch (error) {
        failure = error;
      }
    },
    error(error) { failure = error; },
  });
  const count = DURATION * FPS;
  try {
    encoder.configure(config);
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted();
      if (failure) throw failure;
      draw(ctx, i / FPS);
      const frame = new VideoFrame(canvas, { timestamp: micros(i), duration: micros(i + 1) - micros(i) });
      try {
        encoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
      } finally {
        frame.close();
      }
      if (i % 5 === 0) {
        progress(Math.floor(i * 100 / count));
        await pause();
      }
      while (encoder.encodeQueueSize > 8 && !failure && !signal.aborted) {
        await pause();
      }
    }
    await encoder.flush();
    if (failure) throw failure;
    signal.throwIfAborted();
    muxer.finalize();
    return new Blob([target.buffer], { type: "video/mp4" });
  } finally {
    if (encoder.state !== "closed") encoder.close();
    canvas.width = 0;
  }
}
