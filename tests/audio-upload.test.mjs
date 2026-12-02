import assert from "node:assert/strict";
import test from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpeg from "ffmpeg-static";
import {
  parseAudioSource,
  targetKbps,
  transcodeAudio,
} from "../src/storage/audio-upload.ts";

const run = promisify(execFile);

async function encode(directory, args, extension) {
  const path = join(directory, `source.${extension}`);
  await run(ffmpeg, [
    // Independent noise per channel, like real music, so lossless sources stay above 320 kb/s.
    "-y", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "anoisesrc=d=4:c=pink:r=44100:a=0.3:s=1",
    "-f", "lavfi", "-i", "anoisesrc=d=4:c=pink:r=44100:a=0.3:s=2",
    "-filter_complex", "[0:a][1:a]join=inputs=2:channel_layout=stereo",
    ...args, path,
  ]);
  return readFile(path);
}

async function inspect(directory, body) {
  const path = join(directory, `out-${Math.random()}.ogg`);
  await writeFile(path, body);
  const { stderr } = await run(ffmpeg, ["-hide_banner", "-i", path, "-f", "null", "-"], { encoding: "utf8" });
  return stderr;
}

test("MP3, WAV, FLAC and M4A uploads become Ogg/Opus, capped at 320 kb/s or kept below it", async () => {
  const directory = await mkdtemp(join(tmpdir(), "audio-upload-"));
  try {
    for (const [extension, args, expected] of [
      ["wav", ["-c:a", "pcm_s16le"], 320],
      ["flac", ["-c:a", "flac"], 320],
      ["mp3", ["-c:a", "libmp3lame", "-b:a", "320k"], 320],
      ["mp3", ["-c:a", "libmp3lame", "-b:a", "128k"], 128],
      ["mp3", ["-c:a", "libmp3lame", "-b:a", "64k"], 64],
      ["m4a", ["-c:a", "aac", "-b:a", "320k"], null],
    ]) {
      const result = await transcodeAudio(await encode(directory, args, extension));
      // AAC's measured bitrate varies slightly around the requested one.
      if (expected !== null) assert.equal(result.bitrate, expected, `${extension} ${args.join(" ")}`);
      else assert.ok(result.bitrate > 64 && result.bitrate <= 320, `${extension} at ${result.bitrate} kb/s`);
      assert.ok(Math.abs(result.durationMs - 4000) < 100, `duration ${result.durationMs}`);
      assert.equal(result.body.toString("ascii", 0, 4), "OggS");
      assert.equal(result.waveform.length, 48);
      const report = await inspect(directory, result.body);
      assert.match(report, /Audio: opus, 48000 Hz, stereo/);
      // Constrained VBR stays close to the requested rate.
      const actualKbps = (result.body.length * 8) / 4 / 1000;
      assert.ok(actualKbps < result.bitrate * 1.25, `${extension} at ${actualKbps} kb/s, wanted ≤ ${result.bitrate}`);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("other containers, garbage and out-of-range lengths are rejected", async () => {
  const directory = await mkdtemp(join(tmpdir(), "audio-reject-"));
  try {
    const ogg = await encode(directory, ["-c:a", "libvorbis"], "ogg");
    await assert.rejects(transcodeAudio(ogg), (error) => error.code === "invalid_audio");
    await assert.rejects(transcodeAudio(Buffer.from("not audio")), (error) => error.code === "invalid_audio");
    await assert.rejects(transcodeAudio(Buffer.alloc(0)), (error) => error.code === "invalid_audio");
    const short = join(directory, "short.wav");
    await run(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "sine=duration=1.9", short]);
    await assert.rejects(
      transcodeAudio(await readFile(short)),
      (error) => error.code === "audio_too_short",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("source bitrate prefers the audio stream, then container, then file size", () => {
  const mp3WithArt = `Input #0, mp3, from 'input':
  Duration: 00:03:00.00, start: 0.025057, bitrate: 1200 kb/s
  Stream #0:0: Audio: mp3 (mp3float), 44100 Hz, stereo, fltp, 192 kb/s
  Stream #0:1: Video: mjpeg (Baseline), yuvj420p, 600x600, 90k tbr (attached pic)
Output #0, s16le, to 'audio.pcm':
  Stream #0:0: Audio: pcm_s16le, 8000 Hz, mono, s16, 128 kb/s`;
  assert.deepEqual(parseAudioSource(mp3WithArt, 0, 180), { kbps: 192, channels: 2 });
  const flac = `Input #0, flac, from 'input':
  Duration: 00:00:10.00, start: 0.000000, bitrate: 870 kb/s
  Stream #0:0: Audio: flac, 44100 Hz, mono, s16`;
  assert.deepEqual(parseAudioSource(flac, 0, 10), { kbps: 870, channels: 1 });
  assert.deepEqual(parseAudioSource("", 1_000_000, 10), { kbps: 800, channels: 2 });
  assert.equal(targetKbps({ kbps: 1411, channels: 2 }), 320);
  assert.equal(targetKbps({ kbps: 192, channels: 2 }), 192);
  assert.equal(targetKbps({ kbps: 870, channels: 1 }), 256);
  assert.equal(targetKbps({ kbps: null, channels: 2 }), 320);
});
