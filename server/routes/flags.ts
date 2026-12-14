import { keysToCamel } from "@/common/utils";
import express from "express";

import { db } from "../db/db-pgp"

const flagsRouter = express.Router();
flagsRouter.use(express.json());

// GET /flags by patronId
flagsRouter.get("/patronId/:patronId", async (req, res) => {
  try {
    const { patronId } = req.params;
    
    const data = await db.query(`
      SELECT * FROM patron_flags
      WHERE patron_id = $1
    `,
      [patronId]
    );

    res.status(200).json(keysToCamel(data));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// GET /flags by type
flagsRouter.get("/type/:type", async (req, res) => {
  try {
    const { type } = req.params;
    
    const data = await db.query(`
      SELECT * FROM patron_flags
      WHERE type = $1
    `,
      [type]
    );

    res.status(200).json(keysToCamel(data));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// GET /flags get all active flags or inactive flags
flagsRouter.get("/", async (req, res) => {
  try {
    const { active } = req.query;

    const isActive = `
      lifted_at IS NULL
      AND start_date <= CURRENT_DATE
      AND (end_date IS NULL OR end_date >= CURRENT_DATE)
    `;

    let query = "SELECT * FROM patron_flags";

    if (active === "true") {
      query += ` WHERE ${isActive}`;
    } else if (active === "false") {
      query += ` WHERE NOT (${isActive})`;
    } else {
      return res.status(400).send("active must be true or false");
    }

    const data = await db.query(query);
    res.status(200).json(keysToCamel(data));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// GET /flags/:id get flag by id
flagsRouter.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    
    const data = await db.query(`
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
flagsRouter.post("/", async (req, res) => {
  try {
    const {
      patronId,
      type,
      reason,
      startDate,
      endDate,
      createdBy,
      createdAt,
      liftedBy,
      liftedAt
    } = req.body;

    const data = await db.query(`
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
      createdAt,
      liftedBy ?? null,
      liftedAt ?? null
    ]);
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

    const data = await db.query(
      `UPDATE patron_flags
       SET reason = COALESCE($2, reason),
           start_date = COALESCE($3, start_date),
           end_date = COALESCE($4, end_date)
       WHERE id = $1
       RETURNING *`,
      [id, reason, startDate, endDate]
    );

    if (data.length === 0) {
      return res.status(404).send("Flag not found");
    }

    res.status(200).json(keysToCamel(data));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// PUT /flags/:id/lift update a flag's lifted by and at
flagsRouter.put("/:id/lift", async (req, res) => {
  try {
    const { id } = req.params;
    const { liftedBy, liftedAt } = req.body;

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
