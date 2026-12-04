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




// PUT /check-ins/:id/ticket  give a patron their ticket
checkInRouter.put("/:id/ticket", async (req, res) => {
  try {
    const { id } = req.params;
    const { userId } = req.body ?? {};
    if (!/^\d+$/.test(id)) return res.status(400).send("Invalid check-in id");
    if (!/^\d+$/.test(String(userId ?? ""))) return res.status(400).send("userId is required");

    const checkIn = await db.oneOrNone(
      `SELECT c.id, c.ticket_given_at, s.check_in_mode
         FROM check_ins c
         JOIN services s ON s.id = c.service_id
        WHERE c.id = $1`,
      [id]
    );

    if (!checkIn) return res.status(404).send("Check-in not found");
    if (checkIn.check_in_mode === "slotted") return res.status(400).send("Tickets are only for ticket_queue services");
    if (checkIn.ticket_given_at) return res.status(409).send("Ticket already given");

    const updated = await db.oneOrNone(
      `UPDATE check_ins
          SET ticket_given_at = now(), ticket_given_by = $2
        WHERE id = $1 AND ticket_given_at IS NULL
        RETURNING *`,
      [id, userId]
    );

    if (!updated) return res.status(409).send("Ticket already given");
    res.status(200).json(keysToCamel(updated));

  } catch (err) {
    if ((err as { code?: string }).code === "23503") return res.status(400).send("userId does not match a user");
    res.status(500).send((err as Error).message);
  }
});

// DELETE /check-ins/:id  undo a check-in made by mistake
checkInRouter.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!/^\d+$/.test(id)) return res.status(400).send("Invalid check-in id");

    const deleted = await db.tx(async (t) => {
      await t.query("DELETE FROM alerts WHERE check_in_id = $1", [id]);
      return t.query("DELETE FROM check_ins WHERE id = $1 RETURNING *", [id]);
    });

    if (deleted.length === 0) return res.status(404).send("Check-in not found");

    res.status(200).json(keysToCamel(deleted[0]));
  } catch (err) {
    res.status(500).send((err as Error).message);
  }
});
