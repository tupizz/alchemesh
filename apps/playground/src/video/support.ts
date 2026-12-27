import { BITS, type Rate } from "./setup.ts";

/** Whether this browser makes H.264 of this size. It loads nothing. */
export async function canWrite(width: number, height: number, rate: Rate): Promise<boolean> {
  if (typeof VideoEncoder === "undefined") return false;
  // The high profile, at a level that has room for 1080p at 30.
  const asked = { codec: "avc1.640028", width, height, framerate: rate, bitrate: BITS[1080] };
  return VideoEncoder.isConfigSupported(asked).then(
    ({ supported }) => supported === true,
    () => false,
  );
}
