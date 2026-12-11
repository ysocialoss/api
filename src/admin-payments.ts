import { Router, type Request } from "express";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { AuthError } from "./auth/provider.ts";
import { requireAdminWrite, requireStaff } from "./admin-access.ts";
import { db } from "./db/index.ts";
import { paymentFrequencies, paymentSchedules } from "./db/schema.ts";

// Company spending is admin-only, unlike most staff tools: moderators cannot read it either.
async function requireAdmin(req: Request) {
  const viewer = await requireStaff(req);
  if (viewer.role !== "admin") throw new AuthError(403, "admin_required");
  return viewer;
}

const isoDate = z.iso.date();
const schedule = z.strictObject({
  name: z.string().trim().min(1).max(120),
  payer: z.string().trim().min(1).max(120),
  // Kept as a decimal string end to end so amounts never pass through a float.
  amount: z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  frequency: z.enum(paymentFrequencies),
  startsOn: isoDate,
  endsOn: isoDate.nullable().default(null),
  notes: z.string().trim().max(2000).default(""),
});
const endsAfterStart = (value: { startsOn?: string; endsOn?: string | null }) =>
  !value.startsOn || !value.endsOn || value.endsOn >= value.startsOn;

const selection = {
  id: paymentSchedules.id,
  name: paymentSchedules.name,
  payer: paymentSchedules.payer,
  amount: paymentSchedules.amount,
  currency: paymentSchedules.currency,
  frequency: paymentSchedules.frequency,
  startsOn: paymentSchedules.startsOn,
  endsOn: paymentSchedules.endsOn,
  notes: paymentSchedules.notes,
  updatedAt: paymentSchedules.updatedAt,
};

const router = Router();

router.get("/", async (req, res) => {
  await requireAdmin(req);
  const payments = await db.select(selection).from(paymentSchedules)
    .orderBy(asc(paymentSchedules.startsOn), asc(paymentSchedules.name));
  res.json({ payments });
});

router.post("/", async (req, res) => {
  const viewer = await requireAdminWrite(req);
  const input = schedule.refine(endsAfterStart).safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_payment");
  const [payment] = await db.insert(paymentSchedules).values({ ...input.data, authorId: viewer.id }).returning(selection);
  res.status(201).json(payment);
});

const paymentId = (value: unknown) => {
  const id = z.uuid().safeParse(value);
  if (!id.success) throw new AuthError(404, "payment_not_found");
  return id.data;
};

router.patch("/:id", async (req, res) => {
  await requireAdminWrite(req);
  const id = paymentId(req.params.id);
  // Without defaults, so a partial update leaves untouched fields alone.
  const input = schedule.extend({ endsOn: isoDate.nullable(), notes: z.string().trim().max(2000) }).partial()
    .safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_payment");
  const result = await db.transaction(async (tx) => {
    const [current] = await tx.select({ startsOn: paymentSchedules.startsOn, endsOn: paymentSchedules.endsOn })
      .from(paymentSchedules).where(eq(paymentSchedules.id, id)).for("update");
    if (!current) throw new AuthError(404, "payment_not_found");
    if (!endsAfterStart({ ...current, ...input.data })) throw new AuthError(400, "invalid_payment");
    const [saved] = await tx.update(paymentSchedules).set({ ...input.data, updatedAt: new Date() })
      .where(eq(paymentSchedules.id, id)).returning(selection);
    return saved;
  });
  res.json(result);
});

router.delete("/:id", async (req, res) => {
  await requireAdminWrite(req);
  const id = paymentId(req.params.id);
  const [deleted] = await db.delete(paymentSchedules).where(eq(paymentSchedules.id, id))
    .returning({ id: paymentSchedules.id });
  if (!deleted) throw new AuthError(404, "payment_not_found");
  res.sendStatus(204);
});

export default router;
