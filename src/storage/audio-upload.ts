import ffmpeg from "ffmpeg-static";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthError } from "../auth/provider.ts";
import { waveformPeaks } from "./voice-audio.ts";

export const audioMinSeconds = 2;
export const audioMaxSeconds = 10 * 60;
export const audioUploadLimit = 50 * 1024 * 1024;
// Uploads are re-encoded to Opus in Ogg. Anything above this is compressed down to it;
// anything at or below keeps its own bitrate.
export const audioMaxKbps = 320;
// libopus accepts 6-256 kb/s per channel.
const opusMinKbps = 6;
const opusMaxKbpsPerChannel = 256;
// Waveform and duration come from a cheap low-rate mono decode.
const probeRate = 8000;
const run = promisify(execFile);

export type AudioSource = { kbps: number | null; channels: 1 | 2 };

/** Reads the input stream's bitrate and channel layout from FFmpeg's input report. */
export function parseAudioSource(stderr: string, bytes: number, seconds: number): AudioSource {
  const input = stderr.split(/^Output #/m)[0] ?? "";
  const stream = /^\s*Stream #0:\d+.*?: Audio: (.*)$/m.exec(input)?.[1] ?? "";
  // The stream's own bitrate excludes embedded cover art; the container's is the fallback.
  const streamKbps = Number(/(\d+) kb\/s/.exec(stream)?.[1]);
  const containerKbps = Number(/^\s*Duration:.*?bitrate: (\d+) kb\/s/m.exec(input)?.[1]);
  const sizeKbps = seconds > 0 ? Math.round((bytes * 8) / seconds / 1000) : NaN;
  const kbps = [streamKbps, containerKbps, sizeKbps].find((value) => Number.isFinite(value) && value > 0) ?? null;
  return { kbps, channels: /(^|, )mono(,|$)/.test(stream) || /(^|, )1 channels(,|$)/.test(stream) ? 1 : 2 };
}

/** Bitrate for the Ogg/Opus output: capped at 320 kb/s, otherwise the source's own. */
export function targetKbps({ kbps, channels }: AudioSource) {
  const ceiling = Math.min(audioMaxKbps, opusMaxKbpsPerChannel * channels);
  return Math.max(opusMinKbps, Math.min(ceiling, kbps ?? ceiling));
}

export async function transcodeAudio(input: Buffer) {
  if (!input.length || input.length > audioUploadLimit)
    throw new AuthError(400, "invalid_audio");
  if (typeof ffmpeg !== "string")
    throw new AuthError(503, "voice_processing_unavailable");
  const directory = await mkdtemp(join(tmpdir(), "ysocial-audio-"));
  try {
    const source = join(directory, "input");
    const pcm = join(directory, "audio.pcm");
    const output = join(directory, "audio.ogg");
    await writeFile(source, input);
    // Only MP3, WAV, FLAC and M4A (the MP4 family) are accepted, whatever the client labelled the upload.
    // Decoding measures the real duration; the extra second detects overlong files.
    const probe = await run(
      ffmpeg,
      [
        "-hide_banner",
        "-nostdin",
        "-nostats",
        "-v",
        "info",
        "-protocol_whitelist",
        "file,pipe",
        "-format_whitelist",
        "mp3,wav,flac,mov,mp4,m4a,3gp,3g2,mj2",
        "-threads",
        "1",
        "-i",
        source,
        "-map",
        "0:a:0",
        "-vn",
        "-t",
        String(audioMaxSeconds + 1),
        "-ac",
        "1",
        "-ar",
        String(probeRate),
        "-f",
        "s16le",
        pcm,
      ],
      { timeout: 60000, maxBuffer: 1024 * 1024, encoding: "utf8" },
    );
    const samples = await readFile(pcm);
    const duration = samples.length / (probeRate * 2);
    if (duration < audioMinSeconds) throw new AuthError(400, "audio_too_short");
    if (duration > audioMaxSeconds) throw new AuthError(400, "audio_too_long");
    const audioSource = parseAudioSource(probe.stderr, input.length, duration);
    const kbps = targetKbps(audioSource);
    const { channels } = audioSource;
    await run(
      ffmpeg,
      [
        "-nostdin",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-format_whitelist",
        "mp3,wav,flac,mov,mp4,m4a,3gp,3g2,mj2",
        "-threads",
        "1",
        "-i",
        source,
        "-map",
        "0:a:0",
        "-vn",
        "-sn",
        "-dn",
        "-map_metadata",
        "-1",
        "-ac",
        String(channels),
        "-ar",
        "48000",
        "-c:a",
        "libopus",
        "-application",
        "audio",
        "-vbr",
        "constrained",
        "-b:a",
        `${kbps}k`,
        "-f",
        "ogg",
        output,
      ],
      { timeout: 180000, maxBuffer: 65536 },
    );
    return {
      body: await readFile(output),
      durationMs: Math.round(duration * 1000),
      waveform: waveformPeaks(samples),
      bitrate: kbps,
    };
  } catch (error) {
    if (error instanceof AuthError) throw error;
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || ("killed" in error && error.killed === true)))
      throw new AuthError(503, "voice_processing_unavailable");
    throw new AuthError(400, "invalid_audio");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
