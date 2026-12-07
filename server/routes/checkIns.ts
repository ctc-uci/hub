import { keysToCamel } from "@/common/utils";
import { db } from "@/db/db-pgp";
import { Router } from "express";

export const checkInRouter = Router();

// POST /check-ins check a patron in to a service

checkInRouter.post("/", async (req, res) => {

});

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




