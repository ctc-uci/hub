import { keysToCamel } from "@/common/utils";
import { verifyRole } from "@/middleware";
import express from "express";

import { db } from "../db/db-pgp";

const flagsRouter = express.Router();
flagsRouter.use(express.json());

// GET /flags with query params patronId, type, and active
flagsRouter.get("/", async (req, res) => {
  try {
    const { patronId, type, active } = req.query;

    if (type != null && type != "ban" && type != "bolo") {
      return res.status(400).send("Type is not ban or bolo");
    }

    const data = await db.query(
      `
      SELECT * FROM patron_flags
      WHERE patron_id = COALESCE($1, patron_id)
        AND type = COALESCE($2, type)
        AND ($3 IS NULL OR $3 = (
          lifted_at IS NULL
          AND start_date <= CURRENT_DATE
          AND (end_date IS NULL OR end_date >= CURRENT_DATE)
      ))`,
      [patronId ?? null, type ?? null, active ?? null]
    );
    res.status(200).json(keysToCamel(data));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// GET /flags/:id get flag by id
flagsRouter.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!Number.isFinite(Number(id))) {
      return res.status(400).send("id is not a number");
    }

    const data = await db.query(
      `
      SELECT * FROM patron_flags
      WHERE id = $1
    `,
      [id]
    );

    if (data.length === 0) {
      return res.status(404).send("Flag not found");
    }

    res.status(200).json(keysToCamel(data));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// POST /flags a new flag
flagsRouter.post("/", verifyRole("staff"), async (req, res) => {
  try {
    const {
      patronId,
      type,
      reason,
      startDate,
      endDate,
      createdBy,
      liftedBy,
      liftedAt,
    } = req.body;

    const required = [
      "patronId",
      "type",
      "reason",
      "startDate",
      "createdBy",
      "createdAt",
    ];
    const missing = required.filter((field) => req.body[field] === undefined);

    if (missing.length > 0) {
      return res
        .status(400)
        .send(`Missing required fields: ${missing.join(", ")}`);
    }

    const data = await db.query(
      `
      INSERT INTO patron_flags 
      (patron_id, type, reason, start_date, end_date, created_by, created_at, lifted_by, lifted_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *
    `,
      [
        patronId,
        type,
        reason,
        startDate,
        endDate ?? null,
        createdBy,
        liftedBy ?? null,
        liftedAt ?? null,
      ]
    );
    res.status(200).json(keysToCamel(data));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// PUT /flags/:id update a flag's reason, start_date, or end_date
flagsRouter.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { reason, startDate, endDate } = req.body;
    const endDateProvided = "endDate" in req.body;

    const data = await db.query(
      `UPDATE patron_flags
       SET reason = COALESCE($2, reason),
           start_date = COALESCE($3, start_date),
           end_date = CASE WHEN $5 THEN $4::date ELSE end_date END
       WHERE id = $1
       RETURNING *`,
      [id, reason ?? null, startDate ?? null, endDate ?? null, endDateProvided]
    );

    if (data.length === 0) {
      return res.status(404).send("Flag not found");
    }

    res.status(200).json(keysToCamel(data[0]));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// PUT /flags/:id/lift update a flag's lifted by and at
flagsRouter.put("/:id/lift", verifyRole("staff"), async (req, res) => {
  try {
    const { id } = req.params;
    const { liftedBy, liftedAt } = req.body;

    if (!Number.isFinite(Number(id))) {
      return res.status(400).send("id is not a number");
    }

    if (!liftedBy || !liftedAt) {
      return res.status(404).send("liftedBy or liftedAt is missing");
    }

    const data = await db.query(
      `UPDATE patron_flags
       SET lifted_by = $2,
           lifted_at = $3
       WHERE id = $1 AND lifted_at IS NULL
       RETURNING *`,
      [id, liftedBy, liftedAt]
    );

    if (data.length === 0) {
      return res.status(404).send("Flag not found");
    }

    res.status(200).json(keysToCamel(data));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

export { flagsRouter };
