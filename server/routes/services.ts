import { keysToCamel } from "@/common/utils";
import { admin } from "@/config/firebase";
import { db } from "@/db/db-pgp";
import { verifyRole } from "@/middleware";
import { Router } from "express";
import { parseId } from "prefid";

export const servicesRouter = Router();

// 1. GET /services list all services
servicesRouter.get("/", async (req, res) => {
    try {
        const services = await db.query(`SELECT * FROM services ORDER BY id ASC`);

        res.status(200).json(keysToCamel(services));
    } catch (err) {
        res.status(400).send(err.message);
    }
});

// 2. GET /services/:id get one service with its units
servicesRouter.get("/:id", async (req, res) => {
    try {
        const id = parseId(req.params.id);

        const services = await db.query("SELECT * FROM services WHERE id = $1", [
            id,
        ]);
        const service = services[0]

        const units = await db.query("SELECT * FROM service_units WHERE service_id = $1 ORDER BY id ASC", [id]);


        return res.status(200).json({
            ...keysToCamel(service),
            units: keysToCamel(units),
        });
    } catch (err) {
        return res.status(400).send(err.message);
    }
});

// *** Determine if this is the correct way to implement the OR between editting slot_minutes or waitlist_limit ***
// 3a. PUT /services/:id edit a service's slot_minutes (admin)
servicesRouter.put("/:id", verifyRole("admin"), async (req, res) => {
    try {
        const id = parseId(req.params.id);
        const { slot_minutes } = req.body;

        const service = await db.query(
            "UPDATE services SET slot_minutes = $1 WHERE id = $2 RETURNING *",
            [slot_minutes, id]
        );

        res.status(200).json(keysToCamel(service));
    } catch (err) {
        res.status(400).send(err.message);
    }
});

// 3b. PUT /services/:id edit a service's waitlist_limit (admin)
servicesRouter.put("/:id", verifyRole("admin"), async (req, res) => {
    try {
        const id = parseId(req.params.id);
        const { waitlist_limit } = req.body;

        const service = await db.query(
            "UPDATE services SET waitlist_limit = $1 WHERE id = $2 RETURNING *",
            [waitlist_limit, id]
        );

        res.status(200).json(keysToCamel(service));
    } catch (err) {
        res.status(400).send(err.message);
    }
});

// 4. POST /services/:id/units add a unit, like Shower 3 or Laundry 2 (admin)
servicesRouter.post("/:id/units", verifyRole("admin"), async (req, res) => {
    try {
        const id = parseId(req.params.id);
        const { label } = req.body.label;

        const services = await db.query(
            "SELECT * FROM services WHERE id = $1",
            [id]
        );

        const service = services[0]

        if (service.check_in_mode !== "slotted") {
            return res.status(400).json({ error: "The service's check-in mode is not 'slotted'." })
        }

        const units = await db.query(
            "INSERT INTO service_units (service_id, label) VALUES ($1, $2) RETURNING *",
            [id, label]
        );

        res.status(200).json(keysToCamel(units[0]));
    } catch (err) {
        res.status(400).send(err.message);
    }
});

// 5a. PUT /services/units/:unitId rename  a unit (admin)
servicesRouter.put("/units/:unitId", verifyRole("admin"), async (req, res) => {
    try {
        const id = parseId(req.params.id);
        const { label } = req.body.label;

        const unit = await db.query(
            "UPDATE service_units SET label = $1 WHERE id = $2 RETURNING *",
            [label, id]
        );

        res.status(200).json(keysToCamel(unit));
    } catch (err) {
        res.status(400).send(err.message);
    }
});

// 5b. PUT /services/units/:unitId deactivate a unit (admin)
servicesRouter.put("/units/:unitId", verifyRole("admin"), async (req, res) => {
    try {
        const id = parseId(req.params.id);
        const { is_active } = req.body.is_active;

        const services = await db.query(
            "SELECT * FROM services WHERE id = $1",
            [id]
        );

        const service = services[0]

        if (!service.is_active) {
            return res.status(400).json({ error: "An inactive service unit cannot be deactivated." })
        }

        const unit = await db.query(
            "UPDATE service_units SET is_active = $1 WHERE id = $2 RETURNING *",
            [is_active, id]
        )

        res.status(200).json(keysToCamel(unit));
    } catch (err) {
        res.status(400).send(err.message);
    }
});

// 6. GET /services/:id/time-slots a service's time slots for a day, query param date
servicesRouter.get("/:id/time-slots", async (req, res) => {
    try {
        const id = parseId(req.params.id);
        const { date } = req.body.date

        const services = await db.query(
            "SELECT * FROM services WHERE id = $1",
            [id]
        )

        const service = services[0]

        if (service.check_in_mode !== "slotted") {
            return res.status(400).json({error: "Cannot get a service's time slot for a unit that does not have time slots."})
        }

        const slots = await db.query(
            "SELECT * FROM time_slots WHERE service_id = $1 AND slot_date = $2 ORDER BY start_time ASC",
            [id, date]
        )

        res.status(200).json(keysToCamel(slots));
    } catch(err) {
        res.status(400).send(err.message);
    }
})

// 7. POST /services/:id/time-slots create time slots for a day, either one slot or a full day generated from startTime, endTime and the service's slot_minutes


// 8. PUT /services/time-slots/:slotId enable or disable a slot, or change its times
servicesRouter.put("/units/:unitId", verifyRole("admin"), async (req, res) => {
    try {
        const id = parseId(req.params.id);
        const { is_active } = req.body.is_active;

        const services = await db.query(
            "SELECT * FROM services WHERE id = $1",
            [id]
        );

        const service = services[0]

        if (!service.is_active) {
            return res.status(400).json({ error: "An inactive service unit cannot be deactivated." })
        }

        const unit = await db.query(
            "UPDATE service_units SET is_active = $1 WHERE id = $2 RETURNING *",
            [is_active, id]
        )

        res.status(200).json(keysToCamel(unit));
    } catch (err) {
        res.status(400).send(err.message);
    }
});

servicesRouter.put("/units/:unitId", verifyRole("admin"), async (req, res) => {
    try {
        const id = parseId(req.params.id);
        const { label } = req.body.label;

        const unit = await db.query(
            "UPDATE service_units SET label = $1 WHERE id = $2 RETURNING *",
            [label, id]
        );

        res.status(200).json(keysToCamel(unit));
    } catch (err) {
        res.status(400).send(err.message);
    }
});

// 9. DELETE /services/time-slots/:slotId delete a slot that has no check-ins
servicesRouter.delete("/time-slots/:slotId", async (req, res) => {
  try {
    const { id } = parseId(req.params.slotId);

    const check_ins_time_slot_ids = await db.query(
        "SELECT time_slot_id FROM check_ins"
    )

    if (check_ins_time_slot_ids[0] !== null) {
        res.status(409).json({error: "Cannot delete a time slot with check-ins."})
    }

    const slot = await db.query(
        "DELETE FROM time_slots WHERE id = $1",
        [id]
    )

    res.status(200).json(keysToCamel(slot));
  } catch (err) {
    res.status(400).send(err.message);
  }
});