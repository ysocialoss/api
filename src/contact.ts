import { Router } from "express";
import { z } from "zod";
import { requireOrigin } from "./auth/request.ts";
import { AuthError } from "./auth/provider.ts";
import { db } from "./db/index.ts";
import { contactMessages } from "./db/schema.ts";
import { limitIp } from "./rate-limits.ts";

const plain = (max: number) => z.string().max(max).refine((value) => !value.includes("\u0000"));
const input = z.strictObject({
  name: plain(100).trim().optional(),
  email: z.union([z.literal(""), z.email().max(254)]).optional(),
  message: plain(2000).trim().min(10),
  website: z.string().max(200).optional(),
});

const router = Router();

router.post("/", async (req, res) => {
  requireOrigin(req);
  const parsed = input.safeParse(req.body);
  if (!parsed.success) throw new AuthError(400, "invalid_contact_message");
  if (parsed.data.website) {
    res.status(204).end();
    return;
  }
  await limitIp("contact", req);
  await db.insert(contactMessages).values({
    name: parsed.data.name || null,
    email: parsed.data.email || null,
    message: parsed.data.message,
  });
  res.status(204).end();
});

export default router;
