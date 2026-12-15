import { keysToCamel } from "@/common/utils";
import { db } from "@/db/db-pgp";
import { verifyRole } from "@/middleware";
import { Router } from "express";
import { isReadonlyKeywordOrPlusOrMinusToken } from "typescript";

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
servicesRouter.post("/:id/time-slots", async (req, res) => {
    try {
        const { id } = req.params;
        const { date, startTime, endTime, fullDay } = req.body;

        const services = await db.query("SELECT * FROM services WHERE id = $1",
            [id]
        )

        const service = services[0];
        if (!service) {
            return res.status(404).json({ error: "Service not found" });
        }

        if (service.check_in_mode !== "slotted") {
            return res
                .status(400)
                .json({ error: "Only slotted services have time slots" });
        }

        // Insert exactly as sent for one slot
        if (!fullDay) {
            const slots = await db.query(
                `INSERT INTO time_slots (service_id, slot_date, start_time, end_time)
                VALUES ($1, $2, $3, $4)
                RETURNING *`,
                [id, date, startTime, endTime]
            );
            return res.status(201).json(keysToCamel(slots[0]));
        }

        // Calculate num whole slots in a full date
        const toMinutes = (time: string) => {
            const [hours, minutes] = time.split(":");
            return Number(hours) * 60 + Number(minutes);
        };

        const totalMinutes = toMinutes(endTime) - toMinutes(startTime);
        const slotCount = Math.floor(totalMinutes / service.slot_minutes); // drop leftover time

        if (!slotCount || slotCount < 1) {
            return res
                .status(400)
                .json({ error: "The time range is shorter than one full slot" });
        }

        // db.tx ensures that if any insert fails, no slot is saved
        const slots = await db.tx(async (t) => {
            const created = [];
            for (let i = 0; i < slotCount; i++) {
                const rows = await t.query(
                    `INSERT INTO time_slots(service_id, slot_date, start_time, end_time)
                    VALUES($1, $2,
                        $3::time + $4 * INTERVAL '1 minute',
                        #3::time = $5 * INTERVAL '1 minute')
                    RETURNING *`,
                    [id, date, startTime, i * service.slot_minutes, (i + 1) * service.slot_minutes]
                );
                created.push(rows[0]);
            }
            return created;
        });

        res.status(201).json(keysToCamel(slots));
    } catch (err) {
        if (err.code === "23P01" || err.code === "23505") {
            return res
                .status(409)
                .json({ error: "Time slot overlaps or duplicates existing slot" });
        }
        res.status(400).send(err.message);
    }
});

// 8. PUT /services/time-slots/:slotId enable or disable a slot, or change its times
servicesRouter.put("time-slots/:slotId", async (req, res) => {
    try {
        const { slotId } = req.params;
        const { isEnabled, startTime, endTime } = req.body;

        if (startTime !== undefined || endTime !== undefined) {
            const checkIns = await db.query(
                "sELECT id FROM check_ins WHERE time_slot_id = $1 LIMIT 1",
                [slotId]
            );
            if (checkIns.length > 0) {
                return res
                    .status(409)
                    .json({ error: "Can't change the times of a slot that has check-ins" });
            }
        }
        const slots = await db.query(
            `UPDATE time_slots
            SET is_enabled = COALESCE($1, is_enabled),
                start_time = COALESCE($2, start_time)
                end_time = COALESCE($3, end_time)
            WHERE id = $4
            RETURNING *`,
            [isEnabled, startTime, endTime, slotId]
        );

        if (slots.length === 0) {
            return res.status(404).json({ error: "Time slot not found" });
        }

        res.status(200).json(keysToCamel(slots[0]));
    } catch (err) {
        if (err.code === "23P01" || err.code === "23505") {
            return res
                .status(409)
                .json({ error: "Tiem slot overlaps or duplicates an existing slot" });
        }
        res.status(400).send(err.message);
    }
});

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