import { isNumeric, keysToCamel } from "@/common/utils";
import express from "express";
import { db } from "@/db/db-pgp";
import { verifyRole } from "@/middleware";

const auditLogRouter = express.Router();
auditLogRouter.use(express.json());
auditLogRouter.use(verifyRole("admin"));

const isValidId = (value: unknown) =>
    value === undefined || (typeof value === "string" && isNumeric(value));

const isValidDate = (value: unknown) =>
    value === undefined ||
    (typeof value === "string" && !Number.isNaN(Date.parse(value)));

auditLogRouter.get("/", async (req, res) => {
    try {
        const { userId, patronId, entity, from, to } = req.query;

        if (!isValidId(userId) || !isValidId(patronId)) {
            return res.status(400).send("userId and patronId must be numbers");
        }
        if (!isValidDate(from) || !isValidDate(to)) {
            return res.status(400).send("from and to must be valid dates");
        }

        const toIsDateOnly = typeof to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(to);

        const sql = 
            `SELECT * FROM audit_logs
             WHERE ($1 IS NULL OR user_id = $1)
             AND ($2 IS NULL OR patron_id = $2)
             AND ($3 IS NULL OR entity = $3)
             AND ($4 IS NULL OR created_at >= $4)
             AND ($5 IS NULL OR created_at <= $5)
             AND ($6 IS NULL OR created_at < $6::date + 1)
             ORDER BY created_at DESC, id DESC`;

        const values = [
            userId ?? null,
            patronId ?? null,
            entity ?? null,
            from ?? null,
            toIsDateOnly ? null : to ?? null,
            toIsDateOnly ? to : null
        ];

        const data = await db.query(sql, values);
        res.status(200).json(
            data.map(({ changes, ...row}) => ({ ...keysToCamel(row), changes }))
        );
    } catch (err) {
        console.error(err);
        res.status(500).send("Failed to fetch audit logs");
    }
});

auditLogRouter.get("/patron/:patronId", async (req, res) => {
    try {
        if (!isNumeric(req.params.patronId)) {
            return res.status(400).send("patronId must be a number");
        }
        const sql = `SELECT * FROM audit_logs
                     WHERE patron_id = $1
                     ORDER BY created_at DESC, id DESC`;
        const values = [req.params.patronId];
        const data = await db.query(sql, values);
        res.status(200).json(
            data.map(({ changes, ...row}) => ({ ...keysToCamel(row), changes }))
        );
    } catch (err) {
        console.error(err);
        res.status(500).send("Failed to fetch audit logs");
    }
});

export { auditLogRouter }