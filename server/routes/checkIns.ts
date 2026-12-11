import { keysToCamel } from "@/common/utils";
import { db } from "@/db/db-pgp";
import { Router } from "express";
import { getActiveFlags, createAlerts } from "@/common/flags";

export const checkInRouter = Router();


// GET /check-ins list check-ins, query params serviceId, date, status and ticketGiven (powers the waitlist, Awaiting Ticket and Given Ticket Today lists)

checkInRouter.get("/", async (req, res) =>{
    try {  
        const { serviceId, date, status, ticketGiven } = req.query;
        const checkins = await db.query(
                `SELECT check_ins.*
                FROM check_ins
                JOIN patrons ON check_ins.patron_id = patrons.id
                WHERE patrons.deleted_at IS NULL 
                AND($1::integer IS NULL OR check_ins.service_id = $1 )
                AND ($2::date IS NULL OR (checked_in_at AT TIME ZONE 'America/Los_Angeles')::date = $2) 
                AND ($3::check_ins_status IS NULL OR check_ins.status = $3 )
                AND ($4::boolean IS NULL OR (check_ins.ticket_given_at IS NOT NULL) = $4::boolean)`,
                [
                serviceId ?? null, 
                date ?? null, 
                status ?? null, 
                ticketGiven ?? null
                ]
            );
        res.status(200).json(keysToCamel(checkins));

        } catch (error) {
            res.status(400).json(error.message);
        }

});

// GET /check-ins/patron/:patronId a patron's service history

checkInRouter.get("/patron/:patronId", async (req, res) => {
    try {
        const { patronId } = req.params;
        const service_history = await db.query(
            `SELECT check_ins.* 
            FROM check_ins
            JOIN patrons ON check_ins.patron_id = patrons.id
            WHERE patrons.deleted_at IS NULL
            AND ($1 = check_ins.patron_id)
            ORDER BY check_ins.checked_in_at DESC`,
            [
                patronId
            ]
        );
    
        res.status(200).json(keysToCamel(service_history));

    } catch (error){
        res.status(400).json(error.message);
    }
});



// GET /check-ins/unit-status each unit in a service with the patron booked in it right now (null if free), query param serviceId

checkInRouter.get("/unit-status", async (req, res) => {
    try {
        const { serviceId } = req.query;
        const units = await db.query(
            `SELECT service_units.*, current_bookings.patron_id
            FROM service_units 
            LEFT JOIN (
                SELECT check_ins.unit_id, check_ins.patron_id
                FROM check_ins
                JOIN time_slots ON check_ins.time_slot_id = time_slots.id
                JOIN patrons ON check_ins.patron_id = patrons.id
                WHERE patrons.deleted_at IS NULL
                AND check_ins.status = 'checked_in'
                AND time_slots.slot_date = (NOW() AT TIME ZONE 'America/Los_Angeles')::date 
                AND time_slots.start_time <= (NOW() AT TIME ZONE 'America/Los_Angeles')::time 
                AND time_slots.end_time >(NOW() AT TIME ZONE 'America/Los_Angeles')::time 
            ) AS current_bookings
            ON service_units.id = current_bookings.unit_id
            WHERE service_units.service_id = $1
            ORDER BY service_units.id`,
            [ serviceId ]
        );

        res.status(200).json(keysToCamel(units))

        
    } catch (error) {
        res.status(400).json(error.message);
    }
});


const TODAY = "(now() AT TIME ZONE 'America/Los_Angeles')::date";
const NOW = "(now() AT TIME ZONE 'America/Los_Angeles')::time";


/*
temp helpers for testing -> !! not going in final pr
const getActiveFlags = (patronId) =>
  db.any(
    `SELECT * FROM patron_flags
      WHERE patron_id = $1 AND lifted_at IS NULL
        AND start_date <= ${TODAY} AND (end_date IS NULL OR end_date >= ${TODAY})`,
    [patronId]
  );

const createAlerts = (checkInId, flags) =>
  Promise.all(
    flags.map((f) =>
      db.one("INSERT INTO alerts (check_in_id, flag_id) VALUES ($1, $2) RETURNING *", [checkInId, f.id])
    )
  );
 */
  

const getUserId = async (req, res) => {
  const user = process.env.NODE_ENV === "production"
    ? await db.oneOrNone("SELECT id FROM users WHERE firebase_uid = $1", [res.locals.decodedToken.uid])
    : await db.oneOrNone("SELECT id FROM users WHERE id::text = $1", [String(req.body?.userId)]);
  return user?.id;
};

// POST /check-ins  check a patron in to a service
checkInRouter.post("/", async (req, res) => {
  try {
    const { patronId, serviceId, unitId = null, timeSlotId = null } = req.body ?? {};
    const isId = (v: unknown) => /^\d+$/.test(String(v ?? ""));

    if (!isId(patronId) || !isId(serviceId)) return res.status(400).send("patronId and serviceId are required");
    if ((unitId !== null && !isId(unitId)) || (timeSlotId !== null && !isId(timeSlotId))) return res.status(400).send("Invalid unitId or timeSlotId");

    const userId = await getUserId(req, res);
    if (!userId) return res.status(403).send("No user account for this login");

    const patron = await db.oneOrNone("SELECT 1 FROM patrons WHERE id = $1 AND deleted_at IS NULL", [patronId]);
    if (!patron) return res.status(404).send("Patron not found");


    
    const flags = await getActiveFlags(patronId);
    const bans = flags.filter((f) => f.type === "ban");

    if (bans.length) {
      await createAlerts(null, bans);
      return res.status(403).send(`Patron is banned: ${bans.map((b) => b.reason).join("; ")}`);
    }




    const [status, body] = await db.tx(async (t) => {
      //first query to lock in service so check ins run one at a time

      const service = await t.oneOrNone(
        "SELECT id, check_in_mode, waitlist_limit FROM services WHERE id = $1 FOR UPDATE",
        [serviceId]
      );
      if (!service) return [404, "Service not found"];
      if (service.check_in_mode !== "slotted" && (unitId !== null || timeSlotId !== null))
        return [400, "unitId and timeSlotId are only for slotted services"];

      let checkInStatus = "checked_in";
      let slot = null;

      if (service.check_in_mode === "slotted") {
        

        const waitlisted = await t.oneOrNone(
          `SELECT 1 FROM check_ins
            WHERE patron_id = $1 AND service_id = $2 AND status = 'waitlisted'
              AND (checked_in_at AT TIME ZONE 'America/Los_Angeles')::date = ${TODAY}`,
          [patronId, serviceId]
        );
        if (waitlisted) return [409, "Patron is already waitlisted for this service today"];

        // next open slot / next open today
        slot = await t.oneOrNone(
          `SELECT su.id AS unit_id, ts.id AS time_slot_id
             FROM time_slots ts
             JOIN service_units su ON su.service_id = ts.service_id
            WHERE ts.service_id = $1 AND ts.is_enabled AND su.is_active
              AND ts.slot_date = ${TODAY} AND ts.end_time > ${NOW}
              AND ($2::int IS NULL OR su.id = $2) AND ($3::int IS NULL OR ts.id = $3)
              AND NOT EXISTS (SELECT 1 FROM check_ins c WHERE c.time_slot_id = ts.id AND (c.unit_id = su.id OR c.patron_id = $4))
            ORDER BY ts.start_time, su.id
            LIMIT 1`,
          [serviceId, unitId, timeSlotId, patronId]
        );


        if (!slot && (unitId !== null || timeSlotId !== null)) {
          return [409, "Requested unit or time slot is not available"];

        } else if (!slot) {
         
          const { full } = await t.one(
            `SELECT count(*) >= COALESCE($2, 2147483647) AS full FROM check_ins
              WHERE service_id = $1 AND status = 'waitlisted'
                AND (checked_in_at AT TIME ZONE 'America/Los_Angeles')::date = ${TODAY}`,
            [serviceId, service.waitlist_limit]
          );
          if (full) return [409, "Waitlist is full"];
          checkInStatus = "waitlisted";
        }
      }

      const checkIn = await t.one(
        `INSERT INTO check_ins (patron_id, service_id, unit_id, time_slot_id, status, checked_in_at, checked_in_by)
         VALUES ($1, $2, $3, $4, $5, now(), $6)
         RETURNING *`,
        [patronId, serviceId, slot?.unit_id ?? null, slot?.time_slot_id ?? null, checkInStatus, userId]
      );

      // insert alerts in the same transaction as the check-in
      const alerts = await t.any(
        "INSERT INTO alerts (check_in_id, flag_id) SELECT $1, unnest($2::int[]) RETURNING *",
        [checkIn.id, flags.filter((f) => f.type === "bolo").map((f) => f.id)]
      );

      return [201, { checkIn, alerts }];
    });

    if (status !== 201) return res.status(status).send(body);

    res.status(201).json(keysToCamel(body));

  } catch (err) {

    if ((err as { constraint?: string }).constraint === "uq_slot_unit") return res.status(409).send("That unit is already booked for that time slot");

    console.error(err);
    res.status(500).send("Internal server error");
  }
});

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



    // same service lock as POST, so two requests can't both pass the double-booking check
    const updated = await db.tx(async (t) => {
      await t.one("SELECT id FROM services WHERE id = $1 FOR UPDATE", [checkIn.service_id]);

      const doubleBooked = await t.oneOrNone(
        "SELECT 1 FROM check_ins WHERE patron_id = $1 AND time_slot_id = $2 AND id <> $3",
        [checkIn.patron_id, timeSlotId, id]
      );
    
      if (doubleBooked) return null;



      return t.one(
        `UPDATE check_ins
            SET unit_id = $2, time_slot_id = $3, status = 'checked_in'
          WHERE id = $1
          RETURNING *`,
        [id, unitId, timeSlotId]
      );
    });

    if (!updated) return res.status(409).send("Patron is already booked in that time slot");
    res.status(200).json(keysToCamel(updated));

  } catch (err) {
    if ((err as { constraint?: string }).constraint === "uq_slot_unit") return res.status(409).send("That unit is already booked for that time slot");
    console.error(err);
    res.status(500).send("Internal server error");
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
    console.error(err);
    res.status(500).send("Internal server error");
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
    console.error(err);
    res.status(500).send("Internal server error");
  }
});




// PUT /check-ins/:id/ticket  give a patron their ticket
checkInRouter.put("/:id/ticket", async (req, res) => {
  try {
    const { id } = req.params;
    if (!/^\d+$/.test(id)) return res.status(400).send("Invalid check-in id");

    const userId = await getUserId(req, res);
    if (!userId) return res.status(403).send("No user account for this login");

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
    console.error(err);
    res.status(500).send("Internal server error");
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
    console.error(err);
    res.status(500).send("Internal server error");
  }
});

