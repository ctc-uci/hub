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

// 3. PUT /services/:id edit a service's slot_minutes or waitlist_limit (admin)
// 4. POST /services/:id/units add a unit, like Shower 3 or Laundry 2 (admin)
// 5. PUT /services/units/:unitId rename or deactivate a unit (admin)
// 6. GET /services/:id/time-slots a service's time slots for a day, query param date
// 7. POST /services/:id/time-slots create time slots for a day, either one slot or a full day generated from startTime, endTime and the service's slot_minutes
// 8. PUT /services/time-slots/:slotId enable or disable a slot, or change its times
// 9. DELETE /services/time-slots/:slotId delete a slot that has no check-ins