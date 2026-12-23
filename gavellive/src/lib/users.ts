import { withDb } from "./db";

/** The demo has no login: visitors pick a seeded bidder to act as. */

export interface PublicUser {
  id: string;
  display_name: string | null;
}

export async function listUsers(limit = 50): Promise<PublicUser[]> {
  return withDb(async (c) => {
    const { rows } = await c.query<PublicUser>(
      `SELECT id, display_name
         FROM users
        ORDER BY created_at ASC
        LIMIT $1`,
      [limit],
    );
    return rows;
  });
}
