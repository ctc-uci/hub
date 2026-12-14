import { keysToCamel } from "@/common/utils";
import { admin } from "@/config/firebase";
import { db } from "@/db/db-pgp";
import { verifyRole } from "@/middleware";
import { Router } from "express";

export const demographicsRouter = Router();

demographicsRouter.get("/fields", async (req, res) => {
  try {
    const demoFields = await db.query(`
      SELECT
      df.id,
      df.key,
      df.label,
      df.type,
      df.is_required,
      df.sort_order,
      COALESCE(
        (
          SELECT json_agg(
            json_build_object(
              'id', o.id,
              'label', o.label,
              'sort_order', o.sort_order
            )
            ORDER BY o.sort_order, o.id
          )
          FROM demographic_field_options AS o
          WHERE o.field_id = df.id
        ),
        '[]'::json
      ) AS options
      FROM demographic_fields AS df
      ORDER BY df.sort_order, df.id
    `);

    res.status(200).json(keysToCamel(demoFields));
  } catch (err) {
    res.status(400).send(err.message);
  }
});

demographicsRouter.post("/fields", verifyRole("admin"), async (req, res) => {
  const {
    key,
    label,
    type,
    is_required = false,
    sort_order,
    options = [],
  } = req.body ?? {};

  const allowedTypes = [
    "single_select",
    "multi_select",
    "date",
    "text",
    "boolean",
  ];

  const isNonEmptyString = (value: unknown): value is string =>
    typeof value === "string" && value.trim().length > 0;

  // Validate the field.
  if (
    !isNonEmptyString(key) ||
    !isNonEmptyString(label) ||
    !allowedTypes.includes(type) ||
    typeof is_required !== "boolean" ||
    !Number.isInteger(sort_order)
  ) {
    return res.status(400).json({
      error:
        "Provide a non-empty key and label, valid type, boolean is_required, and integer sort_order",
    });
  }

  // Validate the options array.
  if (
    !Array.isArray(options) ||
    !options.every(
      (option) =>
        option !== null &&
        typeof option === "object" &&
        isNonEmptyString(option.label) &&
        Number.isInteger(option.sort_order)
    )
  ) {
    return res.status(400).json({
      error: "Each option needs a non-empty label and integer sort_order",
    });
  }

  const isSelectType = type === "single_select" || type === "multi_select";

  if (!isSelectType && options.length > 0) {
    return res.status(400).json({
      error: "Only select fields can have options",
    });
  }

  try {
    const result = await db.tx(async (t) => {
      const field = await t.one(
        `
            INSERT INTO demographic_fields (
              key, label, type, is_required, sort_order
            )
            VALUES ($1, $2, $3, $4, $5)
            RETURNING *
          `,
        [key.trim(), label.trim(), type, is_required, sort_order]
      );

      for (const option of options) {
        await t.none(
          `
              INSERT INTO demographic_field_options (
                field_id, label, sort_order
              )
              VALUES ($1, $2, $3)
            `,
          [field.id, option.label.trim(), option.sort_order]
        );
      }

      const savedOptions = await t.any(
        `
            SELECT id, label, sort_order
            FROM demographic_field_options
            WHERE field_id = $1
            ORDER BY sort_order, id
          `,
        [field.id]
      );

      return { ...field, options: savedOptions };
    });

    return res.status(201).json(result);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      return res.status(409).json({
        error: "Field key already exists or option labels are duplicated",
      });
    }

    return res.status(500).json({
      error: "Failed to create demographic field",
    });
  }
});

demographicsRouter.delete(
  "/fields/:id",
  verifyRole("admin"),
  async (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Invalid field ID" });
    }

    try {
      const deletedField = await db.tx(async (t) => {
        await t.none(
          `
            DELETE FROM demographic_field_options
            WHERE field_id = $1
          `,
          [id]
        );

        return t.oneOrNone(
          `
            DELETE FROM demographic_fields
            WHERE id = $1
            RETURNING *
          `,
          [id]
        );
      });

      if (!deletedField) {
        return res.status(404).json({ error: "Field not found" });
      }

      return res.status(200).json(deletedField);
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? error.code
          : undefined;

      if (code === "23503") {
        return res.status(409).json({
          error: "Cannot delete a field with existing answers",
        });
      }

      return res.status(500).json({
        error: "Failed to delete demographic field",
      });
    }
  }
);

demographicsRouter.put("/fields/:id", verifyRole("admin"), async (req, res) => {
  const id = Number(req.params.id);
  const { label, is_required, sort_order } = req.body ?? {};

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ error: "Invalid field ID" });
  }

  if (
    label === undefined &&
    is_required === undefined &&
    sort_order === undefined
  ) {
    return res.status(400).json({
      error: "Provide label, is_required, or sort_order to update",
    });
  }

  if (
    (label !== undefined &&
      (typeof label !== "string" || label.trim() === "")) ||
    (is_required !== undefined && typeof is_required !== "boolean") ||
    (sort_order !== undefined && !Number.isInteger(sort_order))
  ) {
    return res.status(400).json({
      error:
        "Label must be a non-empty string, is_required a boolean, and sort_order an integer",
    });
  }

  try {
    const field = await db.oneOrNone(
      `
          UPDATE demographic_fields
          SET
            label = COALESCE($1, label),
            is_required = COALESCE($2, is_required),
            sort_order = COALESCE($3, sort_order)
          WHERE id = $4
          RETURNING *
        `,
      [
        label === undefined ? null : label.trim(),
        is_required ?? null,
        sort_order ?? null,
        id,
      ]
    );

    if (!field) {
      return res.status(404).json({ error: "Field not found" });
    }

    return res.status(200).json(field);
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? error.code
        : undefined;

    if (code === "22003") {
      return res.status(400).json({
        error: "ID or sort_order is outside the supported integer range",
      });
    }

    return res.status(500).json({
      error: "Failed to update demographic field",
    });
  }
});

demographicsRouter.post(
  "/fields/:id/options",
  verifyRole("admin"),
  async (req, res) => {
    const id = Number(req.params.id);
    const { label, sort_order } = req.body ?? {};

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Invalid field ID" });
    }

    if (typeof label !== "string" || label.trim() === "") {
      return res.status(400).json({
        error: "Option label must be a non-empty string",
      });
    }

    try {
      const field = await db.oneOrNone(
        `
          SELECT type
          FROM demographic_fields
          WHERE id = $1
        `,
        [id]
      );

      if (!field) {
        return res.status(404).json({ error: "Field not found" });
      }

      if (field.type !== "single_select" && field.type !== "multi_select") {
        return res.status(400).json({
          error: "Only select fields can have options",
        });
      }

      const option = await db.one(
        `
          INSERT INTO demographic_field_options (
            field_id, label, sort_order
          )
          VALUES ($1, $2, $3)
          RETURNING *
        `,
        [id, label.trim(), sort_order]
      );

      return res.status(201).json(option);
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? error.code
          : undefined;

      if (code === "23505") {
        return res.status(409).json({
          error: "Option already exists for this field",
        });
      }

      if (code === "23503") {
        return res.status(404).json({ error: "Field not found" });
      }

      if (code === "23502" || code === "22P02" || code === "22003") {
        return res.status(400).json({
          error: "Missing or invalid sort_order",
        });
      }

      return res.status(500).json({
        error: "Failed to create demographic option",
      });
    }
  }
);

demographicsRouter.put(
  "/options/:id",
  verifyRole("admin"),
  async (req, res) => {
    const id = Number(req.params.id);
    const { label, sort_order } = req.body ?? {};

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Invalid option ID" });
    }

    if (label === undefined && sort_order === undefined) {
      return res.status(400).json({
        error: "Provide label or sort_order to update",
      });
    }

    if (
      label !== undefined &&
      (typeof label !== "string" || label.trim() === "")
    ) {
      return res.status(400).json({ error: "Invalid label" });
    }

    if (sort_order !== undefined && !Number.isInteger(sort_order)) {
      return res.status(400).json({ error: "Invalid sort_order" });
    }

    try {
      const option = await db.oneOrNone(
        `
          UPDATE demographic_field_options
          SET
            label = COALESCE($1, label),
            sort_order = COALESCE($2, sort_order)
          WHERE id = $3
          RETURNING *
        `,
        [label?.trim() ?? null, sort_order ?? null, id]
      );

      if (!option) {
        return res.status(404).json({ error: "Option not found" });
      }

      return res.status(200).json(option);
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? error.code
          : undefined;

      if (code === "23505") {
        return res.status(409).json({
          error: "Option label already exists for this field",
        });
      }

      if (code === "22003") {
        return res.status(400).json({
          error: "sort_order is outside the supported integer range",
        });
      }

      return res.status(500).json({
        error: "Failed to update demographic option",
      });
    }
  }
);

demographicsRouter.delete(
  "/options/:id",
  verifyRole("admin"),
  async (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Invalid option ID" });
    }

    try {
      const deletedOption = await db.oneOrNone(
        `
          DELETE FROM demographic_field_options
          WHERE id = $1
          RETURNING *
        `,
        [id]
      );

      if (!deletedOption) {
        return res.status(404).json({ error: "Option not found" });
      }

      return res.status(200).json(deletedOption);
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? error.code
          : undefined;

      if (code === "23503") {
        return res.status(409).json({
          error: "Cannot delete an option with existing answers",
        });
      }

      console.error("Failed to delete demographic option:", error);

      return res.status(500).json({
        error: "Failed to delete demographic option",
      });
    }
  }
);
// Get a patron's answer by ID
demographicsRouter.get("/patrons/:patronId", async (req, res) => {
  try {
    const { patronId } = req.params;

    const answers = await db.query("SELECT * FROM patron_demographic_answers WHERE patron_id = $1", 
        [patronId]);

    res.status(200).json(keysToCamel(answers));
  } catch (err) {
    res.status(400).send(err.message);
  }
});

// Save a patron's answers 
demographicsRouter.put("/patrons/:patronId", async (req, res) => {
  try {
    const { patronId } = req.params;
    const { answers } = req.body

    if (!Array.isArray(answers)) {
        return res.status(400).send("Answers must be an array");
    }

    const rows = [];
    for (const answer of answers) {
        const { fieldId, value} = answer;

        const field = await db.query("SELECT type FROM demographic_fields WHERE id = $1",
            [fieldId]);
        if (field.length === 0) {
            return res.status(400).send("Invalid field ID");
        }

        const fieldType = field[0].type

        if (fieldType === "single_select") {
            if(!Number.isInteger(value)) {
                return res.status(400).send("Value must be an integer"); 
            }
            rows.push({
                patron_id: patronId,
                field_id: fieldId,
                option_id: value,
                value_text: null,
                field_type: fieldType
            });

        } else if (fieldType === "multi_select") {
            if(!Array.isArray(value)) {
                return res.status(400).send("Value must be an array");
            }
            for (const v of value) {
                if(!Number.isInteger(v)) {
                return res.status(400).send("Value must be an integer"); 
            }
                rows.push({
                    patron_id: patronId,
                    field_id: fieldId,
                    option_id: v,
                    value_text: null,
                    field_type: fieldType
                })
            }

        } else if (fieldType === "text" || fieldType === "date" || fieldType === "boolean") {
            if (fieldType === "text" && typeof value !== "string") {
                return res.status(400).send("Value must be a string");
            }

            if (fieldType === "boolean" && typeof value !== "boolean") {
                return res.status(400).send("Value must be a boolean");
            }

            if (fieldType === "date" && (
                typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
                isNaN(Date.parse(value)) ||
                new Date(value).toISOString().slice(0, 10) !== value
            )) {
                return res.status(400).send("Value must be a valid date");
            }

            rows.push({
                patron_id: patronId,
                field_id: fieldId,
                option_id: null,
                value_text: String(value),
                field_type: fieldType
            })

        } else {
            return res.status(400).send("Invalid field type");
        }
    }

    const saved = await db.tx(async (t) => {

        const patron = await t.query(
            "SELECT id FROM patrons WHERE id = $1 FOR UPDATE",
            [patronId]
        );

        if (patron.length === 0) {
            return false;
        }

        await t.query(
            "DELETE FROM patron_demographic_answers WHERE patron_id = $1",
            [patronId]
        );

        for (const row of rows) {
            await t.query(
                "INSERT INTO patron_demographic_answers (patron_id, field_id, option_id, value_text, field_type) VALUES ($1, $2, $3, $4, $5)",
                [row.patron_id, row.field_id, row.option_id, row.value_text, row.field_type]
            );
        }

        return true;
    });

    if (!saved) {
        return res.status(404).send("Patron not found");
    }

    res.status(200).json({ message: "Answers saved successfully" });

  } catch (err) {
    res.status(400).send(err.message);
  }
});
