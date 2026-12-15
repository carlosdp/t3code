import * as NodeSqlite from "node:sqlite";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { drizzle } from "drizzle-orm/node-sqlite";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as SqlError from "effect/sql/SqlError";

import * as RelayDb from "../src/db.ts";

const toSqlError = (cause: unknown) =>
  SqlError.isSqlError(cause)
    ? cause
    : new SqlError.SqlError({
        reason: new SqlError.UnknownError({
          cause,
          message: cause instanceof Error ? cause.message : String(cause),
        }),
      });

const TxDepth = Context.Reference<number>("effect/sql/SqlClient/TransactionConnection/sqlite", {
  defaultValue: () => 0,
});

// Separate from `TxDepth` so helpers that strip `effect/sql/SqlClient/TransactionConnection*`
// (like `CloudflareApiPause`) do not self-deadlock trying to re-acquire the single-connection lock.
const HoldsLock = Context.Reference<boolean>("t3code-relay/testkit/PGliteRelayDb/HoldsLock", {
  defaultValue: () => false,
});

const execSql = (sqlite: NodeSqlite.DatabaseSync, sqlText: string) =>
  Effect.try({
    try: () => sqlite.exec(sqlText),
    catch: toSqlError,
  }).pipe(Effect.asVoid);

const makeWithTransaction = (sqlite: NodeSqlite.DatabaseSync, lock: Semaphore.Semaphore) => {
  let savepointCounter = 0;

  return <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | SqlError.SqlError, R> =>
    Effect.gen(function* () {
      const depth = yield* TxDepth;
      const holdsLock = yield* HoldsLock;
      if (depth === 0 && !holdsLock) {
        return yield* lock.withPermits(1)(
          Effect.uninterruptibleMask((restore) =>
            Effect.gen(function* () {
              yield* execSql(sqlite, "BEGIN");
              const exit = yield* Effect.exit(
                restore(effect).pipe(
                  Effect.provideService(TxDepth, 1),
                  Effect.provideService(HoldsLock, true),
                ),
              );
              if (Exit.isSuccess(exit)) {
                yield* execSql(sqlite, "COMMIT");
                return exit.value;
              }
              yield* execSql(sqlite, "ROLLBACK").pipe(Effect.ignore);
              return yield* Effect.failCause(exit.cause);
            }),
          ),
        );
      }

      const sp = `sp_${++savepointCounter}`;
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          yield* execSql(sqlite, `SAVEPOINT ${sp}`);
          const exit = yield* Effect.exit(
            restore(effect).pipe(Effect.provideService(TxDepth, depth + 1)),
          );
          if (Exit.isSuccess(exit)) {
            yield* execSql(sqlite, `RELEASE SAVEPOINT ${sp}`);
            return exit.value;
          }
          yield* execSql(sqlite, `ROLLBACK TO SAVEPOINT ${sp}`).pipe(Effect.ignore);
          return yield* Effect.failCause(exit.cause);
        }),
      );
    });
};

// Production builders are Effects; node-sqlite's are QueryPromises, so each thenable builder
// delegates Effect protocol members to a lazy Effect.tryPromise.
const asEffects = (
  value: object,
  withTransaction: ReturnType<typeof makeWithTransaction>,
  lock: Semaphore.Semaphore,
): unknown => {
  const isThenable = typeof (value as { readonly then?: unknown }).then === "function";
  let cachedEffect: Effect.Effect<unknown, SqlError.SqlError> | undefined;
  const getEffect = () =>
    (cachedEffect ??= Effect.gen(function* () {
      const holdsLock = yield* HoldsLock;
      const runQuery = Effect.tryPromise({
        try: () => value as PromiseLike<unknown>,
        catch: toSqlError,
      });
      return holdsLock ? yield* runQuery : yield* lock.withPermits(1)(runQuery);
    }));

  return new Proxy(value, {
    has(target, key) {
      if (Reflect.has(target, key)) return true;
      return isThenable && Reflect.has(getEffect(), key);
    },
    get(target, key) {
      if (key === "$client") {
        const rawClient: unknown = Reflect.get(target, key);
        return typeof rawClient === "object" && rawClient !== null
          ? new Proxy(rawClient, {
              get(clientTarget, clientKey) {
                if (clientKey === "withTransaction") return withTransaction;
                return Reflect.get(clientTarget, clientKey);
              },
            })
          : rawClient;
      }
      if (isThenable && !Reflect.has(target, key)) {
        const effect = getEffect();
        if (Reflect.has(effect, key)) {
          const effectMember: unknown = Reflect.get(effect, key, effect);
          return typeof effectMember === "function" ? effectMember.bind(effect) : effectMember;
        }
      }
      const member: unknown = Reflect.get(target, key);
      if (typeof member !== "function") return member;
      return (...args: Array<unknown>) => {
        const result: unknown = member.apply(target, args);
        return typeof result === "object" && result !== null
          ? asEffects(result, withTransaction, lock)
          : result;
      };
    },
  });
};

let migrationStatementsPromise: Promise<ReadonlyArray<string>> | undefined;

const loadMigrationStatements = () => {
  migrationStatementsPromise ??= Effect.runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const migrationsDir = yield* path.fromFileUrl(
        new URL("../migrations/sqlite/", import.meta.url),
      );
      const statements: Array<string> = [];
      for (const name of (yield* fs.readDirectory(migrationsDir)).toSorted()) {
        const migration = yield* fs.readFileString(`${migrationsDir}${name}/migration.sql`);
        for (const statement of migration.split("--> statement-breakpoint")) {
          const trimmed = statement.trim();
          if (trimmed.length > 0) {
            statements.push(trimmed);
          }
        }
      }
      return statements;
    }).pipe(Effect.provide(NodeServices.layer)),
  );
  return migrationStatementsPromise;
};

/**
 * A migrated in-memory SQLite database matching the fork's D1 schema.
 * `db` seeds and reads rows, `pg` exposes the raw SQLite handle, `layer` provides both
 * `RelayDb` and `RelayTransactions` with real BEGIN/COMMIT/ROLLBACK semantics.
 */
export const makePgliteRelayDb = Effect.gen(function* () {
  const statements = yield* Effect.promise(loadMigrationStatements);
  const sqlite = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const client = new NodeSqlite.DatabaseSync(":memory:");
      for (const statement of statements) {
        client.exec(statement);
      }
      return client;
    }),
    (client) => Effect.sync(() => client.close()),
  );
  const db = drizzle({ client: sqlite });
  const lock = Semaphore.makeUnsafe(1);
  const withTransaction = makeWithTransaction(sqlite, lock);
  const effectDb = asEffects(db, withTransaction, lock) as RelayDb.RelayDb["Service"];
  const layerDb = Layer.succeed(RelayDb.RelayDb, effectDb);
  return {
    pg: sqlite,
    db,
    effectDb,
    layer: Layer.merge(
      layerDb,
      Layer.succeed(RelayDb.RelayTransactions, RelayDb.RelayTransactions.of({ withTransaction })),
    ),
  };
});
