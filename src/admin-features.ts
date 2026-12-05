import { Router } from "express";
import { requireStaff } from "./admin-access.ts";
import invites from "./admin-feature-invites.ts";

type Feature = { id: string; title: string; description: string; router: Router };

const features: Feature[] = [
  {
    id: "invites",
    title: "Invites",
    description: "How many invites every member can send unless their own allowance was set.",
    router: invites,
  },
];

const router = Router();

router.get("/", async (req, res) => {
  await requireStaff(req);
  res.json({ features: features.map(({ id, title, description }) => ({ id, title, description })) });
});

for (const feature of features) router.use(`/${feature.id}`, feature.router);

export default router;
