import { keysToCamel } from "@/common/utils";
import { db } from "@/db/db-pgp";
import { verifyRole } from "@/middleware";
import { Router } from "express";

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
        const { id } = req.params;

        const services = await db.query(`SELECT * FROM services WHERE id = $1`,
            [id]
        );

        const service = services[0]
        if (!service) {
            return res.status(404).json({ error: "Service not found" });
        }

        const units = await db.query(
            "SELECT * FROM service_units WHERE service_id = $1 ORDER BY id ASC",
            [id]
        );

        res.status(200).json({
            ...keysToCamel(service),
            units: keysToCamel(units),
        });
    } catch (err) {
        res.status(400).send(err.message);
    }
});

// 3. PUT /services/:id edit a service's slot_minutes, waitlist_limit, or both (admin)
servicesRouter.put("/:id", verifyRole("admin"), async (req, res) => {
    try {
        const { id } = req.params;
        const { slotMinutes, waitlistLimit } = req.body;

        const services = await db.query("SEELCT * FROM services WHERE id = $1",
            [id]
        );
        const service = services[0];
        if (!service) {
            return res.status(404).json({ error: "Service not found" });
        }

        if (service.check_in_mode !== "slotted") {
            return res
                .status(400)
                .json({ error: "Only slotted services can have slot_minutes and waitlist_limit" });
        }

        const updated = await db.query(
            `UPDATE services
            SET slot_minutes = COALESCE($1, slot_minutes),
                waitlist_limit = COALESCE($2, waitlist_limit)
            WHERE id = $3
            RETURNING *`,
            [slotMinutes, waitlistLimit, id]
        );

        res.status(200).json(keysToCamel(updated[0]));
    } catch (err) {
        res.status(400).send(err.message);
    }
});

// 4. POST /services/:id/units add a unit, like Shower 3 or Laundry 2 (admin)
servicesRouter.post("/:id/units", async (req, res) => {
    try {
        const { id } = req.params;
        const { label } = req.body.label;

        const services = await db.query("SELECT * FROM services WHERE id = $1",
            [id]
        );

        const service = services[0]
        if (!service) {
            return res.status(404).json({ error: "Service not found" });
        }

        if (service.check_in_mode !== "slotted") {
            return res
                .status(400)
                .json({ error: "Only slotted services can have units" });
        }

        const units = await db.query(
            "INSERT INTO service_units (service_id, label) VALUES ($1, $2) RETURNING *",
            [id, label]
        );

        res.status(200).json(keysToCamel(units[0]));
    } catch (err) {
        if (err.code === "23505") {
            return res
                .status(409)
                .json({ error: "This service already has a unit with that label" });
        }
        res.status(400).send(err.message);
    }
});

// 5. PUT /services/units/:unitId rename/deactivate a unit, or both (admin)
servicesRouter.put("/units/:unitId", verifyRole("admin"), async (req, res) => {
    try {
        const { unitId } = req.params;
        const { label, isActive } = req.body;

        const units = await db.query(
            `UPDATE service_units
            SET label = COALESCE($1, label),
                is_active = COALSSCE($2, is_active)
            WHERE id = $3
            RETURNING *`,
            [label, isActive, unitId]
        )

        if (units.length === 0) {
            return res.status(404).json({ error: "Unit not found" });
        }

        res.status(200).json(keysToCamel(units[0]));
    } catch (err) {
        if (err.code === "23505") {
            return res
                .status(409)
                .json({ error: "This service already has a unit with that label" });
        }
        res.status(400).send(err.message);
    }
});

// 6. GET /services/:id/time-slots a service's time slots for a day, query param date
servicesRouter.get("/:id/time-slots", async (req, res) => {
    try {
        const { id } = req.params;
        const { date } = req.query;

        if (!date) {
            return res.status(400).json({ error: "date query param required" });
        }

        const services = await db.query("SELECT * FROM services WHERE id = $1",
            [id]
        )

        const service = services[0]
        if (!service) {
            return res.status(404).json({ error: "Service not found" });
        }

        if (service.check_in_mode !== "slotted") {
            return res
                .status(400)
                .json({ error: "Only slotted services have time slots" });
        }

        const slots = await db.query(
            "SELECT * FROM time_slots WHERE service_id = $1 AND slot_date = $2 ORDER BY start_time ASC",
            [id, date]
        );

        res.status(200).json(keysToCamel(slots));
    } catch (err) {
        res.status(400).send(err.message);
    }
});

// 7. POST /services/:id/time-slots create time slots for a day, either one slot or a full day generated from startTime, endTime and the service's slot_minutes
// 8. PUT /services/time-slots/:slotId enable or disable a slot, or change its times

// 9. DELETE /services/time-slots/:slotId delete a slot that has no check-ins
servicesRouter.delete("/time-slots/:slotId", async (req, res) => {
    try {
        const { slotId } = req.params;

        const slots = await db.query(
            "DELETE FROM time_slots WHERE id = $1 RETURNING *",
            [slotId]
        )

        if (slots.length === 0) {
            res.status(404).json({ error: "Time slot not found" })
        }

        res.status(200).json(keysToCamel(slots[0]));
    } catch (err) {
        if (err.code === "23505") {
            return res
                .status(409)
                .json({ error: "Can't delete a time slot that has check-ins" });
        }
        res.status(400).send(err.message);
    }
});