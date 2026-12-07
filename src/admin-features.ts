import { Router } from "express";
import { requireStaff } from "./admin-access.ts";
import invites from "./admin-feature-invites.ts";
import eventsFeature from "./admin-feature-events.ts";

type Feature = { id: string; title: string; description: string; router: Router };

const features: Feature[] = [
  {
    id: "invites",
    title: "Invites",
    description: "How many invites every member can send unless their own allowance was set.",
    router: invites,
  },
  {
    id: "events",
    title: "Events",
    description: "Contests with stages, submissions, voting and results.",
    router: eventsFeature,
  },
];

const router = Router();

router.get("/", async (req, res) => {
  await requireStaff(req);
  res.json({ features: features.map(({ id, title, description }) => ({ id, title, description })) });
});

for (const feature of features) router.use(`/${feature.id}`, feature.router);

export default router;
