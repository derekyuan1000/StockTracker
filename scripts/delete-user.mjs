// Deletes one person and everything of theirs, for when they ask.
//   bun run db:delete-user someone@example.com            shows what would go
//   bun run db:delete-user someone@example.com --yes      deletes it
import { createClient } from "@libsql/client";

const [email, confirm] = process.argv.slice(2);
if (!email?.includes("@")) {
  console.error("Give their email address.");
  process.exit(1);
}

const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

const { rows } = await db.execute({
  sql: "SELECT id, name FROM user WHERE lower(email) = lower(?)",
  args: [email],
});
if (!rows.length) {
  console.error(`Nobody has signed up as ${email}.`);
  process.exit(1);
}
const { id, name } = rows[0];

// Found from the database itself, so a table added later isn't missed.
const { rows: tables } = await db.execute(`
  SELECT m.name AS name FROM sqlite_master m, pragma_table_info(m.name) c
  WHERE m.type = 'table' AND c.name = 'user_id'`);
// Lots point at holdings, so they go first.
const names = tables.map((t) => t.name).sort((a, b) => (b === "lots") - (a === "lots"));

console.log(`${name} <${email}>`);
for (const table of names) {
  const { rows: count } = await db.execute({
    sql: `SELECT count(*) AS n FROM "${table}" WHERE user_id = ?`,
    args: [id],
  });
  if (count[0].n) console.log(`  ${table}: ${count[0].n}`);
}

if (confirm !== "--yes") {
  console.log("Nothing deleted. Run it again with --yes to delete all of this.");
} else {
  await db.batch(
    [
      ...names.map((table) => ({ sql: `DELETE FROM "${table}" WHERE user_id = ?`, args: [id] })),
      {
        sql: "DELETE FROM verification WHERE lower(identifier) = lower(?) OR value = ?",
        args: [email, id],
      },
      { sql: "DELETE FROM user WHERE id = ?", args: [id] },
    ],
    "write",
  );
  console.log("Deleted.");
}
db.close();
