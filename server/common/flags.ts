import { keysToCamel } from "@/common/utils";

import { db } from "../db/db-pgp";

// Function to get active flags
const getActiveFlags = async (patronId: number) => {
  const data = await db.query(
    `
      SELECT id, type FROM patron_flags
      WHERE patron_id = $1
        AND lifted_at IS NULL
        AND start_date <= CURRENT_DATE
        AND (end_date IS NULL OR end_date >= CURRENT_DATE)
    `,
    [patronId]
  );

  if (data.length === 0) {
    return [];
  }

  return keysToCamel(data);
};

// Function to create alerts
const createAlerts = async (checkInId: number, flags) => {
  for (const flag of flags) {
    await db.query(
      `
        INSERT INTO alerts
        (check_in_id, flag_id, created_at)
        VALUES ($1, $2, now())
        ON CONFLICT (check_in_id, flag_id) DO NOTHING
      `,
      [checkInId, flag.id]
    );
  }
};

export { getActiveFlags, createAlerts };
