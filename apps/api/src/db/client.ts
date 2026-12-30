import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "./schema.js";
import { loadConfig } from "../config.js";

const config = loadConfig();

export const pool = new Pool({
  connectionString: config.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5_000
});

// Hosted databases close idle connections. Without a listener, that error
// would stop the whole process. The pool replaces the connection by itself.
pool.on("error", (error) => {
  console.error(
    JSON.stringify({
      level: "error",
      message: "Idle database connection closed",
      errorName: error.name
    })
  );
});

export const db = drizzle(pool, { schema });