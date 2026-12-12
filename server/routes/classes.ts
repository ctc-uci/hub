import { isNumeric, keysToCamel } from "@/common/utils";
import { db } from "@/db/db-pgp";
import { verifyRole } from "@/middleware";
import express from "express";
import type { Response } from "express";

const classesRouter = express.Router();
classesRouter.use(express.json());

const requireNumericParams = (
  res: Response,
  params: Record<string, string | undefined>
) => {
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || !isNumeric(value)) {
      res.status(400).send(`${name} must be a number`);
      return false;
    }
  }
  return true;
};

const isIdValue = (value: unknown) =>
  value !== undefined && value !== null && isNumeric(String(value));

const requireJsonObject = (res: Response, body: unknown) => {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    res.status(400).send("Request body must be a JSON object");
    return false;
  }
  return true;
};

// Get active classes
classesRouter.get("/", async (req, res) => {
  try {
    const data = await db.query(`SELECT * FROM classes WHERE is_active`);
    res.status(200).json(keysToCamel(data));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// Get class by ID
classesRouter.get("/:id", async (req, res) => {
  if (!requireNumericParams(res, { id: req.params.id })) {
    return;
  }

  try {
    const id = req.params.id;
    const data = await db.query(`SELECT * FROM classes WHERE id = $1`, [id]);

    if (data.length === 0) {
      res.status(404).send("Class not found.");
      return;
    }
    res.status(200).json(keysToCamel(data[0]));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// Create a class
classesRouter.post("/", verifyRole(["staff", "admin"]), async (req, res) => {
  if (!requireJsonObject(res, req.body)) {
    return;
  }

  const { name, description, is_active, created_by } = req.body;

  if (typeof name !== "string" || name.trim() === "") {
    res.status(400).send("name is required and must be a string");
    return;
  }
  if (!isIdValue(created_by)) {
    res.status(400).send("created_by must be a number");
    return;
  }
  if (is_active !== undefined && typeof is_active !== "boolean") {
    res.status(400).send("is_active must be a boolean");
    return;
  }

  try {
    const result = await db.query(
      `
            INSERT INTO classes (name, description, is_active, created_by)
            VALUES ($1, $2, $3, $4)
            RETURNING *`,
      [name, description, is_active ?? true, created_by]
    );

    res.status(200).json(keysToCamel(result[0]));
  } catch (err) {
    if (err.code === "23505") {
      res.status(409).send("Class of that name already exists.");
    } else {
      res.status(500).send(err.message);
    }
  }
});

// Update a class by ID
classesRouter.put("/:id", verifyRole(["staff", "admin"]), async (req, res) => {
  if (!requireNumericParams(res, { id: req.params.id })) {
    return;
  }
  if (!requireJsonObject(res, req.body)) {
    return;
  }

  const id = req.params.id;
  const sets = [];
  const values = [id];
  // Manually build SQL based on the request body (allows for partial updates and the ability to make any NULLABLE fields NULL). This is mainly for allowing description to be NULL.

  if (Object.hasOwn(req.body, "name")) {
    values.push(req.body.name);
    sets.push("name = $" + values.length);
  }
  if (Object.hasOwn(req.body, "description")) {
    values.push(req.body.description);
    sets.push("description = $" + values.length);
  }
  if (Object.hasOwn(req.body, "is_active")) {
    values.push(req.body.is_active);
    sets.push("is_active = $" + values.length);
  }
  if (sets.length === 0) {
    res.status(400).send("No fields to update.");
    return;
  }
  try {
    const result = await db.query(
      `UPDATE classes SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
      values
    );
    if (result.length === 0) {
      res.status(404).send("Class not found.");
    } else {
      res.status(200).json(keysToCamel(result[0]));
    }
  } catch (err) {
    if (err.code === "23505") {
      res.status(409).send("Class of that name already exists.");
    } else {
      res.status(500).send(err.message);
    }
  }
});

// Delete a class by ID
classesRouter.delete(
  "/:id",
  verifyRole(["staff", "admin"]),
  async (req, res) => {
    if (!requireNumericParams(res, { id: req.params.id })) {
      return;
    }

    const id = req.params.id;

    try {
      const result = await db.query(
        `DELETE FROM classes WHERE id = $1 RETURNING *`,
        [id]
      );
      if (result.length === 0) {
        res.status(404).send("Class not found.");
      } else {
        res.status(200).json(keysToCamel(result[0]));
      }
    } catch (err) {
      if (err.code === "23503") {
        try {
          const result = await db.query(
            `
                    UPDATE classes
                    SET is_active = FALSE
                    WHERE id = $1 RETURNING *`,
            [id]
          );
          if (result.length === 0) {
            res.status(404).send("Class not found.");
          } else {
            res.status(200).json(keysToCamel(result[0]));
          }
        } catch (updatedError) {
          res.status(500).send(updatedError.message);
        }
      } else {
        res.status(500).send(err.message);
      }
    }
  }
);

// List class's sessions
classesRouter.get("/:id/sessions", async (req, res) => {
  if (!requireNumericParams(res, { id: req.params.id })) {
    return;
  }

  const id = req.params.id;

  try {
    const data = await db.query(
      `SELECT * FROM class_sessions WHERE class_id = $1`,
      [id]
    );
    return res.status(200).json(keysToCamel(data));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// Insert a session
classesRouter.post(
  "/:id/sessions",
  verifyRole(["staff", "admin"]),
  async (req, res) => {
    if (!requireNumericParams(res, { id: req.params.id })) {
      return;
    }
    if (!requireJsonObject(res, req.body)) {
      return;
    }

    const class_id = req.params.id;
    const { session_at } = req.body;

    if (
      session_at === undefined ||
      session_at === null ||
      Number.isNaN(Date.parse(String(session_at)))
    ) {
      res.status(400).send("session_at must be a valid date");
      return;
    }

    try {
      const results = await db.query(
        `
            INSERT INTO class_sessions (class_id, session_at) VALUES ($1, $2)
            RETURNING *`,
        [class_id, session_at]
      );
      return res.status(200).json(keysToCamel(results[0]));
    } catch (err) {
      if (err.code === "23505") {
        res.status(409).send("Class already has a session at that exact time.");
      } else if (err.code === "23503") {
        res.status(404).send("Class not found.");
      } else {
        res.status(500).send(err.message);
      }
    }
  }
);

// Remove a session by ID
classesRouter.delete(
  "/:id/sessions/:sessionId",
  verifyRole(["staff", "admin"]),
  async (req, res) => {
    if (
      !requireNumericParams(res, {
        id: req.params.id,
        sessionId: req.params.sessionId,
      })
    ) {
      return;
    }

    try {
      const sql = `DELETE FROM class_sessions
                     WHERE id = $1 AND class_id = $2
                     RETURNING *`;
      const values = [req.params.sessionId, req.params.id];
      const result = await db.result(sql, values);

      if (result.rowCount === 0) {
        res.status(404).send("Session or class not found");
        return;
      }

      res.sendStatus(204);
    } catch (err: any) {
      if (err.code === "23503") {
        res.status(409).send("Session still has sign-ins.");
        return;
      }
      console.error(err);
      res.status(500).send("Failed to select session.");
    }
  }
);

classesRouter.get("/:id/sessions/:sessionId/attendance", async (req, res) => {
  if (
    !requireNumericParams(res, {
      id: req.params.id,
      sessionId: req.params.sessionId,
    })
  ) {
    return;
  }

  try {
    const sql = `SELECT a.*, p.first_name, p.middle_initial, p.last_name
                     FROM class_attendance a
                     JOIN patrons p ON p.id = a.patron_id
                     JOIN class_sessions cs ON cs.id = a.session_id
                     WHERE a.session_id = $1 AND cs.class_id = $2 AND p.deleted_at IS NULL
                     ORDER BY p.last_name, p.first_name`;
    const values = [req.params.sessionId, req.params.id];
    const data = await db.query(sql, values);

    res.status(200).json(keysToCamel(data));
  } catch (err) {
    console.error(err);
    res.status(500).send(err.message);
  }
});

classesRouter.post(
  "/:id/sessions/:sessionId/attendance",
  verifyRole(["volunteer", "staff", "admin"]),
  async (req, res) => {
    if (
      !requireNumericParams(res, {
        id: req.params.id,
        sessionId: req.params.sessionId,
      })
    ) {
      return;
    }
    if (!requireJsonObject(res, req.body)) {
      return;
    }
    if (!isIdValue(req.body.patronId)) {
      res.status(400).send("patronId must be a number");
      return;
    }
    if (!isIdValue(req.body.userId)) {
      res.status(400).send("userId must be a number");
      return;
    }

    try {
      const sql_patron = `SELECT * FROM patrons WHERE id = $1`;
      const values_patron = [req.body.patronId];
      const result_patron = await db.oneOrNone(sql_patron, values_patron);
      if (
        result_patron === null ||
        (result_patron.deleted_at !== null &&
          result_patron.deleted_at !== undefined)
      ) {
        res.status(404).send("Patron not found.");
        return;
      }

      const session = await db.oneOrNone(
        `SELECT id FROM class_sessions WHERE id = $1 AND class_id = $2`,
        [req.params.sessionId, req.params.id]
      );
      if (session === null) {
        res.status(404).send("Session or class not found.");
        return;
      }

      const sql = `INSERT INTO class_attendance (session_id, patron_id, signed_in_by)
                     VALUES ($1, $2, $3)
                     RETURNING *`;
      const values = [req.params.sessionId, req.body.patronId, req.body.userId];
      const result = await db.one(sql, values);

      res.status(201).json(keysToCamel(result));
    } catch (err: any) {
      if (err.code === "23505") {
        res.status(409).send("Already signed into session.");
        return;
      } else if (err.code === "23503") {
        res.status(409).send("Session or patron not found.");
        return;
      }
      console.error(err);
      res.status(500).send(err.message);
    }
  }
);

classesRouter.delete(
  "/:id/sessions/:sessionId/attendance/:patronId",
  verifyRole(["volunteer", "staff", "admin"]),
  async (req, res) => {
    if (
      !requireNumericParams(res, {
        id: req.params.id,
        sessionId: req.params.sessionId,
        patronId: req.params.patronId,
      })
    ) {
      return;
    }

    try {
      const sql = `DELETE FROM class_attendance a
                     USING class_sessions s
                     WHERE a.session_id = s.id
                       AND a.session_id = $1
                       AND s.class_id = $2
                       AND a.patron_id = $3`;
      const values = [req.params.sessionId, req.params.id, req.params.patronId];
      const result = await db.result(sql, values);

      if (result.rowCount === 0) {
        res.status(404).send("There is no sign-in to remove.");
        return;
      }

      res.sendStatus(204);
    } catch (err) {
      console.error(err);
      res.status(500).send(err.message);
    }
  }
);

export { classesRouter };
