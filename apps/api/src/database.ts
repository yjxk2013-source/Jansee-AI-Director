import { Pool, type PoolConfig } from "pg";

export interface DatabaseConfig {
  connectionString: string;
  ssl: boolean;
  maxConnections?: number;
}

export function createDatabasePool(config: DatabaseConfig): Pool {
  const poolConfig: PoolConfig = {
    connectionString: config.connectionString,
    max: config.maxConnections ?? 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    allowExitOnIdle: true,
    ...(config.ssl ? { ssl: { rejectUnauthorized: true } } : {}),
    application_name: "jansee-v4-api",
  };
  return new Pool(poolConfig);
}

export async function checkDatabase(pool: Pool): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}
