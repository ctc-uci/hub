import { isNumeric, keysToCamel } from "@/common/utils";
import { admin } from "@/config/firebase";
import { db } from "@/db/db-pgp";
import { verifyRole } from "@/middleware";
import { Router } from "express";

export const usersRouter = Router();

const userRoles = ["volunteer", "staff", "admin"] as const;

// Get all users
usersRouter.get("/", verifyRole("admin"), async (req, res) => {
  try {
    const users = await db.query(`SELECT * FROM users ORDER BY id ASC`);

    res.status(200).json(keysToCamel(users));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// Get a user by their Firebase UID
usersRouter.get("/:firebaseUid", async (req, res) => {
  try {
    const { firebaseUid } = req.params;

    const user = await db.query("SELECT * FROM users WHERE firebase_uid = $1", [
      firebaseUid,
    ]);

    res.status(200).json(keysToCamel(user));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// Create user
usersRouter.post("/", async (req, res) => {
  try {
    const { email, firebaseUid, firstName, lastName } = req.body;

    if (
      typeof email !== "string" ||
      email.trim() === "" ||
      typeof firebaseUid !== "string" ||
      firebaseUid.trim() === "" ||
      typeof firstName !== "string" ||
      firstName.trim() === "" ||
      typeof lastName !== "string" ||
      lastName.trim() === ""
    ) {
      return res
        .status(400)
        .send("email, firebaseUid, firstName, and lastName are required");
    }

    const user = await db.one(
      "INSERT INTO users (email, firebase_uid, first_name, last_name) VALUES ($1, $2, $3, $4) RETURNING *",
      [email, firebaseUid, firstName, lastName]
    );

    res.status(201).json(keysToCamel(user));
  } catch (err) {
    if (err.code === "23505") {
      return res
        .status(409)
        .send("A user with that email or Firebase UID already exists");
    }

    res.status(500).send(err.message);
  }
});

// Update a user's name or email
usersRouter.put("/:id", async (req, res) => {
  try {
    const { email, firstName, lastName } = req.body;
    const { id } = req.params;

    if (!isNumeric(id)) {
      return res.status(400).send("User id must be a number");
    }

    if (
      email === undefined &&
      firstName === undefined &&
      lastName === undefined
    ) {
      return res.status(400).send("Provide an email or name to update");
    }

    const user = await db.tx(async (transaction) => {
      const updatedUser = await transaction.oneOrNone(
        "UPDATE users SET email = COALESCE($1, email), first_name = COALESCE($2, first_name), last_name = COALESCE($3, last_name) WHERE id = $4 RETURNING *",
        [email ?? null, firstName ?? null, lastName ?? null, id]
      );

      // Keep the Firebase login email in sync; if this throws, the db update rolls back
      if (updatedUser && email !== undefined && email !== null) {
        await admin.auth().updateUser(updatedUser.firebase_uid, { email });
      }

      return updatedUser;
    });

    if (!user) {
      return res.status(404).send("User not found");
    }

    res.status(200).json(keysToCamel(user));
  } catch (err) {
    if (err.code === "23505" || err.code === "auth/email-already-exists") {
      return res.status(409).send("A user with that email already exists");
    }

    if (err.code === "auth/invalid-email") {
      return res.status(400).send("Email is not valid");
    }

    res.status(500).send(err.message);
  }
});

// Update a user's role
usersRouter.put("/:id/role", verifyRole("admin"), async (req, res) => {
  try {
    const { role } = req.body;
    const { id } = req.params;

    if (!isNumeric(id)) {
      return res.status(400).send("User id must be a number");
    }

    if (!userRoles.includes(role)) {
      return res.status(400).send("Role must be volunteer, staff, or admin");
    }

    const user = await db.oneOrNone(
      "UPDATE users SET role = $1 WHERE id = $2 RETURNING *",
      [role, id]
    );

    if (!user) {
      return res.status(404).send("User not found");
    }

    res.status(200).json(keysToCamel(user));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// Delete a user by ID, both in Firebase and NPO DB
usersRouter.delete("/:id", verifyRole("admin"), async (req, res) => {
  try {
    const { id } = req.params;

    if (!isNumeric(id)) {
      return res.status(400).send("User id must be a number");
    }

    const existingUser = await db.oneOrNone(
      "SELECT firebase_uid FROM users WHERE id = $1",
      [id]
    );

    if (!existingUser) {
      return res.status(404).send("User not found");
    }

    try {
      await admin.auth().deleteUser(existingUser.firebase_uid);
    } catch (firebaseError) {
      // The Firebase account is already gone, so still remove the leftover db row
      if (firebaseError.code !== "auth/user-not-found") {
        throw firebaseError;
      }
    }

    const deletedUser = await db.one(
      "DELETE FROM users WHERE id = $1 RETURNING *",
      [id]
    );

    res.status(200).json(keysToCamel(deletedUser));
  } catch (err) {
    res.status(500).send(err.message);
  }
});
