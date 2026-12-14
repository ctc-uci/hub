import { keysToCamel } from "@/common/utils";
import { db } from "@/db/db-pgp";
import { Router } from "express";

export const phasesRouter = Router();

// Get patron's timeline of phases
phasesRouter.get("/patrons/:patronId", async (req, res) => {
  try {
    const { patronId } = req.params;

    const history = await db.query(
      `SELECT * FROM phase_history 
        WHERE patron_id = $1 
        ORDER BY changed_at ASC`,
      [patronId]
    );

    res.status(200).json(keysToCamel(history));
  } catch (err) {
    res.status(400).send(err.message);
  }
});

// Change a patron's phase
phasesRouter.put("/patrons/:patronId", async (req, res) => {
  try {
    const { patronId } = req.params;
    const { newPhase, userId } = req.body;

    const type = ["basic", "basic_classes", "full", "housed"];
    if (!type.includes(newPhase)) {
      return res.status(400).send("Needs to be proper type");
    }

    if (!Number.isInteger(userId)) {
      return res.status(400).send("userId must be an integer");
    }

    const saved = await db.tx(async (t) => {
      const phase = await t.query(
        "SELECT current_phase FROM patrons WHERE id = $1 FOR UPDATE",
        [patronId]
      );

      if (phase.length === 0) {
        return "not_found";
      }

      if (phase[0].current_phase === newPhase) {
        return "same_phase";
      }

      await t.query(
        "UPDATE patrons SET current_phase = $2, updated_at = NOW() WHERE id = $1",
        [patronId, newPhase]
      );

      await t.query(
        "INSERT INTO phase_history (patron_id, phase, changed_by) VALUES ($1, $2, $3)",
        [patronId, newPhase, userId]
      );

      return "success";
    });

    if (saved === "not_found") {
      return res.status(404).send("Patron not found");
    }

    if (saved === "same_phase") {
      return res.status(400).send("Patron is already in this phase");
    }

    if (saved === "success") {
      return res.status(200).send("Phase updated successfully");
    }
  } catch (err) {
    res.status(400).send(err.message);
  }
});
