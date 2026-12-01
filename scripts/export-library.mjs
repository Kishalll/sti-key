// One-time export of the old server library into a file the extension can import
// (Add stickers -> pick sti-key-backup.json). Run from the project root: node scripts/export-library.mjs
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

const storage = path.resolve("storage");
const db = new DatabaseSync(path.join(storage, "stickers.db"), { readOnly: true });
const rows = db.prepare("SELECT tag, file_path, created_at FROM stickers ORDER BY created_at").all();

const stickers = [];
let missing = 0;
for (const row of rows) {
  const file = path.join(storage, "stickers", row.file_path);
  if (!fs.existsSync(file)) {
    missing++;
    continue;
  }
  stickers.push({ tag: row.tag, createdAt: row.created_at, data: fs.readFileSync(file).toString("base64") });
}

fs.writeFileSync("sti-key-backup.json", JSON.stringify({ app: "sti-key", version: 1, stickers }));
console.log(`Exported ${stickers.length} stickers to sti-key-backup.json${missing ? ` (${missing} files missing, skipped)` : ""}`);
