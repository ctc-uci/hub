import { keysToCamel } from "@/common/utils";
import { db } from "@/db/db-pgp";
import { Router } from "express";

export const checkInRouter = Router();

// PUT /check-ins/:id/assign  assign a unit and time slot (also moves a waitlisted patron in)
checkInRouter.put("/:id/assign", async (req, res) => {
  try {

    const { id } = req.params;
    const { unitId, timeSlotId } = req.body ?? {};

    if (!/^\d+$/.test(id)) return res.status(400).send("Invalid check-in id");
    if (!/^\d+$/.test(String(unitId ?? "")) || !/^\d+$/.test(String(timeSlotId ?? ""))) return res.status(400).send("unitId and timeSlotId are required");


    const checkIn = await db.oneOrNone(
      "SELECT patron_id, service_id FROM check_ins WHERE id = $1",
      [id]
    );

    if (!checkIn) return res.status(404).send("Check-in not found");



    const open = await db.oneOrNone(
      `SELECT 1
         FROM service_units su
         JOIN time_slots ts ON ts.service_id = su.service_id
        WHERE su.id = $1 AND ts.id = $2 AND su.service_id = $3
          AND su.is_active AND ts.is_enabled
          AND ts.slot_date = (now() AT TIME ZONE 'America/Los_Angeles')::date
          AND ts.end_time > (now() AT TIME ZONE 'America/Los_Angeles')::time`,
      [unitId, timeSlotId, checkIn.service_id]
    );

    if (!open) return res.status(400).send("Unit or time slot is not available");



    const doubleBooked = await db.oneOrNone(
      "SELECT 1 FROM check_ins WHERE patron_id = $1 AND time_slot_id = $2 AND id <> $3",
      [checkIn.patron_id, timeSlotId, id]
    );
    
    if (doubleBooked) return res.status(409).send("Patron is already booked in that time slot");



    const updated = await db.one(
      `UPDATE check_ins
          SET unit_id = $2, time_slot_id = $3, status = 'checked_in'
        WHERE id = $1
        RETURNING *`,
      [id, unitId, timeSlotId]
    );

    res.status(200).json(keysToCamel(updated));

  } catch (err) {
    if ((err as { constraint?: string }).constraint === "uq_slot_unit")
      return res.status(409).send("That unit is already booked for that time slot");
    res.status(500).send((err as Error).message);
  }
});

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
