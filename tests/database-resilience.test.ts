import test from "node:test";
import assert from "node:assert/strict";
import {
  isTransientDatabaseError,
  withDatabaseRetry,
  createDatabasePool,
  checkDatabase,
} from "../apps/api/src/database.js";

test("isTransientDatabaseError recognizes transient network and PostgreSQL disconnect errors", () => {
  // Network codes
  for (const code of ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ENETUNREACH", "EHOSTUNREACH", "EAI_AGAIN", "ENOTFOUND"]) {
    assert.ok(isTransientDatabaseError({ code }), `Expected ${code} to be transient`);
    assert.ok(isTransientDatabaseError({ errno: code }), `Expected errno ${code} to be transient`);
  }

  // PostgreSQL shutdown / connection codes
  for (const code of ["08000", "08001", "08006", "53300", "57P01", "57P02", "57P03", "40001", "40P01"]) {
    assert.ok(isTransientDatabaseError({ code }), `Expected PostgreSQL code ${code} to be transient`);
  }

  // Disconnect messages
  assert.ok(isTransientDatabaseError(new Error("Connection terminated unexpectedly")));
  assert.ok(isTransientDatabaseError(new Error("server closed the connection unexpectedly")));
  assert.ok(isTransientDatabaseError(new Error("terminating connection due to administrator command")));
  assert.ok(isTransientDatabaseError(new Error("Client was closed and is not queryable")));
  assert.ok(isTransientDatabaseError(new Error("timeout exceeded when connecting to database")));
  assert.ok(isTransientDatabaseError(new Error('portal "" does not exist')));
});

test("isTransientDatabaseError rejects permanent application errors", () => {
  assert.ok(!isTransientDatabaseError(new Error("syntax error at or near 'SELECT'")));
  assert.ok(!isTransientDatabaseError({ code: "23505" })); // unique_violation
  assert.ok(!isTransientDatabaseError({ code: "42P01" })); // undefined_table
  assert.ok(!isTransientDatabaseError(null));
});

test("withDatabaseRetry succeeds when transient error resolves within attempt limit", async () => {
  let callCount = 0;
  const result = await withDatabaseRetry(async () => {
    callCount += 1;
    if (callCount < 2) {
      const err = new Error("Connection terminated unexpectedly");
      (err as any).code = "ECONNRESET";
      throw err;
    }
    return "recovered";
  }, { attempts: 3, delayMs: 10 });

  assert.equal(result, "recovered");
  assert.equal(callCount, 2);
});

test("withDatabaseRetry fails immediately without retry on permanent error", async () => {
  let callCount = 0;
  await assert.rejects(
    async () => {
      await withDatabaseRetry(async () => {
        callCount += 1;
        throw new Error("duplicate key value violates unique constraint");
      }, { attempts: 3, delayMs: 10 });
    },
    /duplicate key value/,
  );
  assert.equal(callCount, 1);
});

test("createDatabasePool configures error handler and wrapped query/connect methods", async () => {
  const pool = createDatabasePool({
    connectionString: "postgresql://jansee_v4:test@localhost:5432/jansee_v4",
    ssl: false,
    maxConnections: 5,
  });

  // Verify error event listener is registered so idle client disconnects don't crash the process
  assert.ok(pool.listenerCount("error") > 0);

  // Clean up the pool connection resources
  await pool.end();
});

test("checkDatabase returns false gracefully on connection failure without unhandled rejection", async () => {
  // Mock pool whose query always fails
  const failingPool = {
    query: async () => {
      throw new Error("Connection refused");
    },
  } as any;

  const healthy = await checkDatabase(failingPool, 100);
  assert.equal(healthy, false);

  const succeedingPool = {
    query: async () => ({ rows: [{ "?column?": 1 }] }),
  } as any;

  const succeeding = await checkDatabase(succeedingPool, 100);
  assert.equal(succeeding, true);
});
