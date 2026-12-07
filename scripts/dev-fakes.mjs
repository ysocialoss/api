import { createServer } from "node:http";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { S3Client } from "@aws-sdk/client-s3";

const root = process.env.DEV_FAKE_R2_DIR ?? join(tmpdir(), "ysocial-dev-r2");
const location = (key) => join(root, ...key.split("/").map((part) => encodeURIComponent(part)));

async function walk(directory, prefix = "") {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    const key = prefix ? `${prefix}/${decodeURIComponent(entry.name)}` : decodeURIComponent(entry.name);
    if (entry.isDirectory()) found.push(...(await walk(join(directory, entry.name), key)));
    else found.push(key);
  }
  return found;
}

const missing = () => Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } });

S3Client.prototype.send = async function send(command) {
  const name = command.constructor.name;
  const input = command.input;
  if (name === "HeadBucketCommand") return {};
  if (name === "PutObjectCommand") {
    const file = location(input.Key);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, Buffer.from(input.Body));
    return {};
  }
  if (name === "GetObjectCommand") {
    const data = await readFile(location(input.Key)).catch(() => null);
    if (!data) throw missing();
    return { Body: { transformToByteArray: async () => new Uint8Array(data) } };
  }
  if (name === "DeleteObjectCommand") {
    await rm(location(input.Key), { force: true });
    return {};
  }
  if (name === "ListObjectsV2Command") {
    const keys = (await walk(root)).filter((key) => key.startsWith(input.Prefix ?? ""));
    const contents = [];
    for (const key of keys) contents.push({ Key: key, LastModified: (await stat(location(key))).mtime });
    return { Contents: contents, IsTruncated: false };
  }
  throw new Error(`Fake R2 does not support ${name}`);
};

const scanner = createServer((request, response) => {
  request.resume();
  request.on("end", () => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ is_nsfw: false, confidence_percentage: 0 }));
  });
});
scanner.on("error", () => {});
scanner.listen(8000, "127.0.0.1");
scanner.unref();

process.stderr.write(`Fake R2 active, storing objects in ${root}; fake image check on 127.0.0.1:8000\n`);
