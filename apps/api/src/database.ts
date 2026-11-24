import { Pool, type PoolClient, type PoolConfig } from "pg";

export interface DatabaseConfig {
  connectionString: string;
  ssl: boolean;
  maxConnections?: number;
}

const TRANSIENT_DATABASE_CODES = new Set([
  "08000", "08001", "08003", "08004", "08006", "08007", "08P01",
  "26000", "34000", "40001", "40P01", "53300", "57P01", "57P02", "57P03",
]);

const TRANSIENT_NETWORK_ERRORS = new Set([
  "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ENETUNREACH",
  "EHOSTUNREACH", "EAI_AGAIN", "ENOTFOUND", "ERR_SOCKET_CLOSED",
]);

export function isTransientDatabaseError(error: unknown): boolean {
  const candidate = error as { code?: unknown; errno?: unknown; name?: unknown; message?: unknown } | null;
  const code = typeof candidate?.code === "string" ? candidate.code : "";
  const errno = typeof candidate?.errno === "string" ? candidate.errno : "";
  const message = typeof candidate?.message === "string" ? candidate.message.toLowerCase() : "";
  return TRANSIENT_DATABASE_CODES.has(code)
    || TRANSIENT_NETWORK_ERRORS.has(code)
    || TRANSIENT_NETWORK_ERRORS.has(errno)
    || candidate?.name === "ConnectionError"
    || message.includes('portal "" does not exist')
    || message.includes("unnamed prepared statement does not exist")
    || (code === "22007" && message.includes("unnamed portal parameter"))
    || message.includes("connection terminated unexpectedly")
    || message.includes("terminating connection due to administrator command")
    || message.includes("server closed the connection unexpectedly")
    || message.includes("connection reset by peer")
    || message.includes("client was closed and is not queryable")
    || message.includes("timeout exceeded when connecting to database");
}

export async function withDatabaseRetry<T>(
  operation: () => Promise<T>,
  options: { attempts?: number; delayMs?: number } = {},
): Promise<T> {
  const attempts = Math.max(1, Math.min(3, options.attempts ?? 3));
  const delayMs = Math.max(0, options.delayMs ?? 100);
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isTransientDatabaseError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
  throw lastError;
}

export function createDatabasePool(config: DatabaseConfig): Pool {
  const poolConfig: PoolConfig = {
    connectionString: config.connectionString,
    max: config.maxConnections ?? 10,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    maxLifetimeSeconds: 180,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    ...(config.ssl ? { ssl: { rejectUnauthorized: true } } : {}),
    application_name: "jansee-v4-api",
  };
  const pool = new Pool(poolConfig);

  pool.on("error", (error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[database-pool] 闲置连接发生瞬态断开（已安全移出池）: ${message}`);
  });

  const originalQuery = pool.query.bind(pool);
  pool.query = (async (...args: any[]) => {
    if (typeof args[args.length - 1] === "function") {
      return Reflect.apply(originalQuery, pool, args);
    }
    return await withDatabaseRetry(
      () => Reflect.apply(originalQuery, pool, args),
      { attempts: 3, delayMs: 150 },
    );
  }) as typeof pool.query;

  const originalConnect = pool.connect.bind(pool);
  pool.connect = (async (...args: any[]) => {
    if (typeof args[0] === "function") {
      return Reflect.apply(originalConnect, pool, args);
    }
    return await withDatabaseRetry(
      () => Reflect.apply(originalConnect, pool, args) as Promise<PoolClient>,
      { attempts: 3, delayMs: 150 },
    );
  }) as typeof pool.connect;

  return pool;
}

export async function checkDatabase(pool: Pool, timeoutMs = 3_000): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("checkDatabase timeout")), timeoutMs);
    });
    await Promise.race([pool.query("SELECT 1"), timeoutPromise]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
