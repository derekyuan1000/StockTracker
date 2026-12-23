// Deletes every row of everything. Only for a database on your own computer.
import { createClient } from "@libsql/client";

const url = process.env.TURSO_DATABASE_URL ?? "";
if (!process.argv.includes("--yes")) {
  console.error(
    `This deletes everything in ${url}. Run it again with --yes if that's what you want.`,
  );
  process.exit(1);
}
const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
const { rows } = await db.execute(
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations'",
);
await db.migrate(rows.map(({ name }) => `DELETE FROM "${name}"`));
console.log(`Emptied ${rows.length} tables.`);
db.close();
