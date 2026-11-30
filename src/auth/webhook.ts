import { createHmac, timingSafeEqual } from "node:crypto";
import express, { Router } from "express";
import { env } from "../config.ts";
import { AuthError } from "./provider.ts";
import { envelopeSchema, processCnsEvent } from "./webhook-events.ts";

const toleranceSeconds = 300;

export function signWebhook(secret: string, timestamp: string, body: Buffer) {
  return "v1=" + createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex");
}

export function verifyWebhook(
  secret: string,
  timestamp: string | undefined,
  signature: string | undefined,
  body: Buffer,
  nowMs = Date.now(),
) {
  if (!timestamp || !/^\d{1,12}$/.test(timestamp) || !signature) return "invalid";
  const expected = Buffer.from(signWebhook(secret, timestamp, body));
  const matches = signature.split(",").some((candidate) => {
    const given = Buffer.from(candidate.trim());
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!matches) return "invalid";
  return Math.abs(nowMs / 1000 - Number(timestamp)) > toleranceSeconds ? "stale" : "ok";
}

const router = Router();

router.post("/cns", express.raw({ type: () => true, limit: "64kb" }), async (req, res) => {
  const secret = env.CNS_WEBHOOK_SECRET;
  if (!secret) throw new AuthError(503, "webhooks_not_configured");
  const body: unknown = req.body;
  if (!Buffer.isBuffer(body) || !body.length) throw new AuthError(400, "invalid_webhook");
  const verdict = verifyWebhook(secret, req.get("cns-webhook-timestamp"), req.get("cns-webhook-signature"), body);
  if (verdict === "invalid") throw new AuthError(401, "invalid_signature");
  if (verdict === "stale") throw new AuthError(400, "stale_webhook");
  let json: unknown;
  try {
    json = JSON.parse(body.toString("utf8"));
  } catch {
    throw new AuthError(400, "invalid_webhook");
  }
  const event = envelopeSchema.safeParse(json);
  if (
    !event.success ||
    (req.get("cns-webhook-id") ?? event.data.id) !== event.data.id ||
    (req.get("cns-webhook-event") ?? event.data.type) !== event.data.type
  )
    throw new AuthError(400, "invalid_webhook");
  const outcome = await processCnsEvent(event.data);
  console.info({ event: "cns_webhook", type: event.data.type, outcome });
  res.sendStatus(204);
});

export default router;
