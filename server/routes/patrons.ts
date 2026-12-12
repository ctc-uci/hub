import { isNumeric, keysToCamel } from "@/common/utils";
import { db } from "@/db/db-pgp";
import { Router } from "express";

const patronsRouter = Router();

// Postgres error codes: https://www.postgresql.org/docs/current/errcodes-appendix.html
// Only errors the database alone can detect are caught; bad input is validated first.
const PG_ERRORS = {
  UNIQUE_VIOLATION: "23505", // e.g. duplicate patron name
  FOREIGN_KEY_VIOLATION: "23503", // e.g. userId not in users
};

const PATRON_PHASES = ["basic", "basic_classes", "full", "housed"];

// ========================= Validation helpers =========================
// True when a value was actually sent (not undefined or null)
const isPresent = (value) => value !== undefined && value !== null;

const isNonBlankString = (value) =>
  typeof value === "string" && value.trim() !== "";

const isValidPhase = (value) => PATRON_PHASES.includes(value);

const isValidMiddleInitial = (value) =>
  typeof value === "string" && /^[A-Za-z]$/.test(value);

// A real calendar date in YYYY-MM-DD form (rejects things like 2026-02-30)
const isValidDate = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};

const PHASE_ERROR = `must be one of: ${PATRON_PHASES.join(", ")}`;
const DATE_ERROR = "firstVisitDate must be a valid date in YYYY-MM-DD format";

// ========================= Search and browse patrons =========================
patronsRouter.get("/", async (req, res) => {
  try {
    const { search, phase, includeDeleted } = req.query;

    if (phase && !isValidPhase(phase)) {
      return res.status(400).send(`phase ${PHASE_ERROR}`);
    }

    // Build the WHERE clause from the filters that were sent.
    // Values always go in `values` and the SQL only gets $1, $2... placeholders.
    const conditions = [];
    const values = [];

    if (includeDeleted !== "true") {
      conditions.push("deleted_at IS NULL");
    }

    if (phase) {
      values.push(phase);
      conditions.push(`current_phase = $${values.length}`);
    }

    if (search) {
      values.push(`%${search}%`);
      const param = `$${values.length}`;
      conditions.push(
        `(first_name ILIKE ${param} OR last_name ILIKE ${param} OR first_name || ' ' || last_name ILIKE ${param})`
      );
    }

    const where =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const patrons = await db.query(
      `SELECT * FROM patrons ${where} ORDER BY last_name ASC, first_name ASC`,
      values
    );

    res.status(200).json(keysToCamel(patrons));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// Get one patron's profile
patronsRouter.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!isNumeric(id)) {
      return res.status(400).send("Patron id must be a number");
    }

    const patron = await db.oneOrNone(
      "SELECT * FROM patrons WHERE id = $1 AND deleted_at IS NULL",
      [id]
    );

    if (!patron) {
      return res.status(404).send("Patron not found");
    }

    res.status(200).json(keysToCamel(patron));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// Create a patron and their first phase_history row
patronsRouter.post("/", async (req, res) => {
  try {
    const {
      firstName,
      middleInitial,
      lastName,
      currentPhase,
      notice,
      firstVisitDate,
      userId,
    } = req.body;

    if (!isNonBlankString(firstName) || !isNonBlankString(lastName)) {
      return res.status(400).send("firstName and lastName are required");
    }

    if (isPresent(middleInitial) && !isValidMiddleInitial(middleInitial)) {
      return res.status(400).send("middleInitial must be a single letter");
    }

    if (!isValidPhase(currentPhase)) {
      return res.status(400).send(`currentPhase ${PHASE_ERROR}`);
    }

    if (isPresent(notice) && typeof notice !== "string") {
      return res.status(400).send("notice must be text");
    }

    if (!isValidDate(firstVisitDate)) {
      return res.status(400).send(DATE_ERROR);
    }
    // Until auth is wired up, the acting user's id comes from the body
    if (userId === undefined || !isNumeric(String(userId))) {
      return res.status(400).send("userId is required and must be a number");
    }

    // Both inserts succeed or fail together
    const patron = await db.tx(async (t) => {
      const newPatron = await t.one(
        `INSERT INTO patrons
           (first_name, middle_initial, last_name, current_phase, notice, first_visit_date, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          firstName,
          middleInitial ?? null,
          lastName,
          currentPhase,
          notice ?? null,
          firstVisitDate,
          userId,
        ]
      );

      await t.none(
        "INSERT INTO phase_history (patron_id, phase, changed_by) VALUES ($1, $2, $3)",
        [newPatron.id, currentPhase, userId]
      );

      return newPatron;
    });

    res.status(201).json(keysToCamel(patron));
  } catch (err) {
    // Same first name, middle initial, and last name as an existing patron
    if (err.code === PG_ERRORS.UNIQUE_VIOLATION) {
      return res
        .status(409)
        .send(
          "A patron with that name already exists. Add a middle initial to tell them apart."
        );
    }

    // userId does not match a row in users
    if (err.code === PG_ERRORS.FOREIGN_KEY_VIOLATION) {
      return res.status(400).send("userId does not match an existing user");
    }

    res.status(500).send(err.message);
  }
});

// Edit a patron's name, notice, or first visit date
patronsRouter.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { firstName, middleInitial, lastName, notice, firstVisitDate } =
      req.body;

    if (!isNumeric(id)) {
      return res.status(400).send("Patron id must be a number");
    }

    if (
      firstName === undefined &&
      middleInitial === undefined &&
      lastName === undefined &&
      notice === undefined &&
      firstVisitDate === undefined
    ) {
      return res
        .status(400)
        .send(
          "Provide firstName, middleInitial, lastName, notice, or firstVisitDate to update"
        );
    }

    // Only validate fields that were sent (null means "keep the current value")
    if (isPresent(firstName) && !isNonBlankString(firstName)) {
      return res.status(400).send("firstName cannot be empty");
    }

    if (isPresent(lastName) && !isNonBlankString(lastName)) {
      return res.status(400).send("lastName cannot be empty");
    }

    if (isPresent(middleInitial) && !isValidMiddleInitial(middleInitial)) {
      return res.status(400).send("middleInitial must be a single letter");
    }

    if (isPresent(notice) && typeof notice !== "string") {
      return res.status(400).send("notice must be text");
    }

    if (isPresent(firstVisitDate) && !isValidDate(firstVisitDate)) {
      return res.status(400).send(DATE_ERROR);
    }
    // COALESCE keeps the current value for any field that wasn't sent
    const patron = await db.oneOrNone(
      `UPDATE patrons SET
         first_name = COALESCE($1, first_name),
         middle_initial = COALESCE($2, middle_initial),
         last_name = COALESCE($3, last_name),
         notice = COALESCE($4, notice),
         first_visit_date = COALESCE($5, first_visit_date),
         updated_at = NOW()
       WHERE id = $6 AND deleted_at IS NULL
       RETURNING *`,
      [
        firstName ?? null,
        middleInitial ?? null,
        lastName ?? null,
        notice ?? null,
        firstVisitDate ?? null,
        id,
      ]
    );

    if (!patron) {
      return res.status(404).send("Patron not found");
    }

    res.status(200).json(keysToCamel(patron));
  } catch (err) {
    if (err.code === PG_ERRORS.UNIQUE_VIOLATION) {
      return res
        .status(409)
        .send(
          "Another patron already has that name. Add a middle initial to tell them apart."
        );
    }

    res.status(500).send(err.message);
  }
});

// Soft delete a patron: set deleted_at instead of removing the row
patronsRouter.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!isNumeric(id)) {
      return res.status(400).send("Patron id must be a number");
    }

    const patron = await db.oneOrNone(
      `UPDATE patrons SET deleted_at = NOW()
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING *`,
      [id]
    );

    if (!patron) {
      return res.status(404).send("Patron not found");
    }

    res.status(200).json(keysToCamel(patron));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

export { patronsRouter };
