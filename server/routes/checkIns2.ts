import { keysToCamel } from "@/common/utils";
import { db } from "@/db/db-pgp";
import { Router } from "express";

export const checkInRouter = Router();

// PUT /check-ins/:id/start  set started_at
checkInRouter.put("/:id/start", async (req, res) => {
  try {
    const { id } = req.params;
    if (!/^\d+$/.test(id)) return res.status(400).send("Invalid check-in id");

    const checkIn = await db.oneOrNone(
      "SELECT id, status, started_at FROM check_ins WHERE id = $1",
      [id]
    );

    if (!checkIn) return res.status(404).send("Check-in not found");
    if (checkIn.status === "waitlisted") return res.status(400).send("Check-in is waitlisted; assign it first");
    if (checkIn.started_at) return res.status(409).send("Check-in already started");

    const updated = await db.oneOrNone(
      "UPDATE check_ins SET started_at = now() WHERE id = $1 AND started_at IS NULL RETURNING *",
      [id]
    );

    if (!updated) return res.status(409).send("Check-in already started");
    res.status(200).json(keysToCamel(updated));
  } catch (err) {
    res.status(500).send((err as Error).message);
  }
});

// PUT /check-ins/:id/end  set ended_at
checkInRouter.put("/:id/end", async (req, res) => {
  try {
    const { id } = req.params;
    if (!/^\d+$/.test(id)) return res.status(400).send("Invalid check-in id");

    const checkIn = await db.oneOrNone(
      "SELECT id, started_at, ended_at FROM check_ins WHERE id = $1",
      [id]
    );

    if (!checkIn) return res.status(404).send("Check-in not found");
    if (!checkIn.started_at) return res.status(400).send("Check-in has not started yet");
    if (checkIn.ended_at) return res.status(409).send("Check-in already ended");

    const updated = await db.oneOrNone(
      "UPDATE check_ins SET ended_at = now() WHERE id = $1 AND ended_at IS NULL RETURNING *",
      [id]
    );

    if (!updated) return res.status(409).send("Check-in already ended");
    res.status(200).json(keysToCamel(updated));
  } catch (err) {
    res.status(500).send((err as Error).message);
  }
});
