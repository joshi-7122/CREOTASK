/* =========================================================
   CREOTASK — Database helper
   Provides: db.run(), db.get(), db.all(), db.exec(), db.transaction()
   ---------------------------------------------------------
   Two interchangeable backends, chosen by the environment:
   - TURSO_DATABASE_URL set  → libSQL (Turso, or a local "file:" URL). Hosted, so data
     survives redeploys and restarts of the server. TURSO_AUTH_TOKEN authenticates.
   - otherwise                → a local SQLite file (DB_PATH) through the sqlite3 module.
   Everything else in the app talks only to this wrapper, so it never knows which is in use.
   ---------------------------------------------------------
   SQLite here uses ONE shared connection. A naive BEGIN…COMMIT
   would silently absorb statements from other concurrent requests
   into the open transaction. db.transaction() therefore takes a
   process-wide lock: while a transaction is open, queries from any
   other async context wait until it commits or rolls back.
   (AsyncLocalStorage tells us which context owns the transaction.)
   ========================================================= */
"use strict";
const path = require("path");
const fs = require("fs");
const { AsyncLocalStorage } = require("async_hooks");

const TURSO_URL = process.env.TURSO_DATABASE_URL || "";
const USE_LIBSQL = !!TURSO_URL;

const DB_PATH = process.env.DB_PATH || "./server/data/creotask.db";
const resolved = USE_LIBSQL ? TURSO_URL : (DB_PATH === ":memory:" ? DB_PATH : path.resolve(DB_PATH));

let raw = null;       // sqlite3 connection (local backend)
let client = null;    // libSQL client (hosted backend)

if (USE_LIBSQL) {
  const { createClient } = require("@libsql/client");
  client = createClient({ url: TURSO_URL, authToken: process.env.TURSO_AUTH_TOKEN || undefined });
} else {
  const sqlite3 = require("sqlite3");
  if (resolved !== ":memory:") {
    const dir = path.dirname(resolved);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
  raw = new sqlite3.Database(resolved, (err) => {
    if (err) { console.error("❌  Failed to open DB:", err.message); process.exit(1); }
  });
  raw.serialize(() => {
    raw.run("PRAGMA journal_mode = WAL");
    raw.run("PRAGMA foreign_keys = ON");
    raw.run("PRAGMA busy_timeout = 5000");
  });
}

const txContext = new AsyncLocalStorage();
let txLock = Promise.resolve(); // resolves when no transaction is open

/** Wait for any open transaction owned by a different async context. */
async function gate() {
  if (txContext.getStore()) return; // we are inside the owning transaction
  // Loop: a new transaction may start between our await and our query.
  let current;
  do { current = txLock; await current; } while (current !== txLock);
}

// ── libSQL backend: the same four operations, through the open transaction if there is one ──
const handle = () => (txContext.getStore() && txContext.getStore().handle) || client;
const args = (params) => (params || []).map((v) => (v === undefined ? null : v));
const plain = (res) => res.rows.map((r) => Object.fromEntries(res.columns.map((c, i) => [c, r[i]])));

const libRun = async (sql, params) => {
  const r = await handle().execute({ sql, args: args(params) });
  return { lastID: r.lastInsertRowid == null ? 0 : Number(r.lastInsertRowid), changes: r.rowsAffected };
};
const libGet = async (sql, params) => plain(await handle().execute({ sql, args: args(params) }))[0];
const libAll = async (sql, params) => plain(await handle().execute({ sql, args: args(params) }));
const libExec = async (sql) => { await handle().executeMultiple(sql); };

// ── sqlite3 backend ──
const sqRun = (sql, params) => new Promise((resolve, reject) => {
  raw.run(sql, params, function (err) {
    if (err) reject(err); else resolve({ lastID: this.lastID, changes: this.changes });
  });
});
const sqGet = (sql, params) => new Promise((resolve, reject) => {
  raw.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
});
const sqAll = (sql, params) => new Promise((resolve, reject) => {
  raw.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
});
const sqExec = (sql) => new Promise((resolve, reject) => {
  raw.exec(sql, (err) => (err ? reject(err) : resolve()));
});

const rawRun  = USE_LIBSQL ? libRun  : sqRun;
const rawGet  = USE_LIBSQL ? libGet  : sqGet;
const rawAll  = USE_LIBSQL ? libAll  : sqAll;
const rawExec = USE_LIBSQL ? libExec : sqExec;

const db = {
  _raw: raw,
  backend: USE_LIBSQL ? "libsql" : "sqlite",
  path: resolved,

  async run(sql, params = []) { await gate(); return rawRun(sql, params); },
  async get(sql, params = []) { await gate(); return rawGet(sql, params); },
  async all(sql, params = []) { await gate(); return rawAll(sql, params); },
  async exec(sql)             { await gate(); return rawExec(sql); },

  /**
   * Run fn() atomically. All db calls made (directly or indirectly) inside fn
   * are part of the transaction; everything else waits. Nested calls reuse the
   * outer transaction. Throwing inside fn rolls back.
   */
  async transaction(fn) {
    if (txContext.getStore()) return fn(); // nested → join outer transaction
    await gate();
    let release;
    const prev = txLock;
    txLock = new Promise(r => { release = r; });
    await prev;
    try {
      if (USE_LIBSQL) {
        const tx = await client.transaction("write");
        try {
          return await txContext.run({ tx: true, handle: tx }, async () => {
            try {
              const result = await fn();
              await tx.commit();
              return result;
            } catch (err) {
              try { await tx.rollback(); } catch { /* already rolled back */ }
              throw err;
            }
          });
        } finally {
          tx.close();
        }
      }
      return await txContext.run({ tx: true }, async () => {
        await rawExec("BEGIN IMMEDIATE");
        try {
          const result = await fn();
          await rawExec("COMMIT");
          return result;
        } catch (err) {
          try { await rawExec("ROLLBACK"); } catch { /* already rolled back */ }
          throw err;
        }
      });
    } finally {
      release();
    }
  },

  close() {
    if (USE_LIBSQL) { client.close(); return Promise.resolve(); }
    return new Promise((resolve, reject) => raw.close(err => (err ? reject(err) : resolve())));
  },
};

module.exports = db;
