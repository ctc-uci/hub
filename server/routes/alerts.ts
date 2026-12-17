import { keysToCamel } from "@/common/utils";
import express from "express";

import { db } from "../db/db-pgp";

const alertsRouter = express.Router();
alertsRouter.use(express.json());

alertsRouter.get("/", async (req, res) => {
  try {
    const { since, date } = req.query;

    const data = await db.query(
      `
        SELECT alerts.*, patron_flags.type, patron_flags.reason, 
                patrons.first_name, patrons.middle_initial, patrons.last_name
        FROM alerts
        JOIN patron_flags on alerts.flag_id = patron_flags.id 
        JOIN patrons ON patron_flags.patron_id = patrons.id
        WHERE ($1 IS NULL OR alerts.created_at > $1)
                AND ($2::DATE IS NULL OR alerts.created_at::DATE = $2::DATE)
        ORDER BY alerts.created_at DESC
      `,
      [since ?? null, date ?? null]
    );

    res.status(200).json(keysToCamel(data));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

alertsRouter.get("/patron/:patronId", async (req, res) => {
  try {
    const { patronId } = req.params;

    const data = await db.query(
      `
        SELECT alerts.*, patron_flags.type, patron_flags.reason
        FROM alerts
        JOIN patron_flags ON alerts.flag_id = patron_flags.id
        WHERE patron_flags.patron_id = $1
        ORDER BY alerts.created_at DESC `,
      [patronId]
    );

    res.status(200).json(keysToCamel(data));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

alertsRouter.put("/:id/dismiss", async (req, res) => {
  try {
    const { id } = req.params;
    const { userId } = req.body;

    if (!Number.isFinite(Number(id))) {
      return res.status(400).send("id is not a number");
    }

    const data = await db.query(
      `
        UPDATE alerts
        SET dismissed_at = NOW(), dismissed_by = $1
        WHERE id = $2 AND dismissed_at IS NULL
        RETURNING * `,
      [userId, id]
    );

    if (data.length == 0) {
      return res.status(404).send("Alert not found or already dismissed");
    }

    res.status(200).json(keysToCamel(data));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

export { alertsRouter };
