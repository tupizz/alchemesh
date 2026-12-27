/** Makes an MP4 with H.264 out of frames, in the browser. This module loads with the first video, and nothing else of the page imports it. */
import { BufferTarget, Mp4OutputFormat, Output, VideoSample, VideoSampleSource } from "mediabunny";
import type { Recording } from "../viewer/recording.ts";
import { COLOURS, toYuv } from "./colours.ts";
import { BITS, type Lines, type Rate } from "./setup.ts";

/** Every second starts with a whole picture, so that a program can cut there. */
const WHOLE_EVERY = 1;

export async function write(recording: Recording, lines: Lines, rate: Rate, signal: AbortSignal, wrote: (frames: number) => void): Promise<Blob> {
  const { width, height, frames } = recording;
  const target = new BufferTarget();
  // With its table at the start, a file plays before all of it is there.
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const source = new VideoSampleSource({ codec: "avc", bitrate: BITS[lines], keyFrameInterval: WHOLE_EVERY });
  output.addVideoTrack(source, { frameRate: rate });
  try {
    await output.start();
    for (let frame = 0; frame < frames; frame++) {
      const pixels = await recording.draw(frame / rate);
      signal.throwIfAborted();
      const sample = new VideoSample(toYuv(pixels, width, height), { format: "I420", codedWidth: width, codedHeight: height, timestamp: frame / rate, duration: 1 / rate, colorSpace: COLOURS });
      // It waits when the encoder is behind.
      await source.add(sample).finally(() => sample.close());
      signal.throwIfAborted();
      wrote(frame + 1);
    }
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  }
  return new Blob([target.buffer!], { type: "video/mp4" });
}
