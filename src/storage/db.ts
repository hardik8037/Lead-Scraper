/**
 * src/storage/db.ts
 *
 * SINGLE shared SQLite connection for the whole process.
 *
 * BUG FIXED: jobStore, scheduleStore, auth.store each called
 * `new Database(dbPath)` → 3 separate WAL writers → lock races.
 * Now everyone imports `db` from here.
 */
import Database from "better-sqlite3";
import path from "node:path";
import { CFG } from "../config";

const dbPath = path.resolve(process.cwd(), CFG.DB_PATH);

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

export default db;
