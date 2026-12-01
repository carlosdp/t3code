import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Drizzle from "@alchemy.run/drizzle";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import type { EffectSQLiteD1Database } from "drizzle-orm/effect-d1";
import type * as SQLiteD1Drizzle from "drizzle-orm/effect-d1";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/**
 * The Effect-native D1 SQL client behind the drizzle database (derived from
 * `drizzle-orm/effect-d1` so this package does not need a direct
 * `@effect/sql-d1` dependency).
 */
type RelayD1Client = Effect.Success<ReturnType<typeof SQLiteD1Drizzle.makeWithDefaults>>["$client"];

export class RelayDb extends Context.Service<
  RelayDb,
  EffectSQLiteD1Database & {
    readonly $client: RelayD1Client;
  }
>()("t3code-relay/db/RelayDb") {}

export class RelayTransactions extends Context.Service<
  RelayTransactions,
  {
    readonly withTransaction: RelayDb["Service"]["$client"]["withTransaction"];
  }
>()("t3code-relay/db/RelayTransactions") {
  /**
   * D1's Worker binding API has no interactive transactions (the underlying
   * `@effect/sql-d1` client dies if one is attempted), so `withTransaction`
   * runs its effect as plain sequential statements. Callers must keep the
   * grouped statements idempotent and safe to partially apply — the one
   * existing caller (`revokeEnvironmentLinkRecord`) revokes the environment
   * link first, and credential authentication always joins against active
   * links, so a failure between the two statements cannot leave a usable
   * credential behind.
   */
  static readonly layer = Layer.succeed(
    RelayTransactions,
    RelayTransactions.of({
      // @effect-diagnostics-next-line effectFnOpportunity:off - generic passthrough signature.
      withTransaction: (effect) => effect,
    }),
  );
}

/**
 * The relay's Cloudflare D1 database. Each Alchemy stage provisions its own
 * retained database (the physical name defaults to `${app}-${stage}-${id}`).
 * SQLite migrations are regenerated from the schema by `Drizzle.Schema` on
 * deploy and applied by the D1 resource's `migrations` support.
 */
export const RelayDatabase = Effect.gen(function* () {
  const schema = yield* Drizzle.Schema("RelaySchema", {
    schema: "./src/persistence/schema.ts",
    out: "./migrations/sqlite",
    dialect: "sqlite",
  });

  return yield* Cloudflare.D1.Database("RelayDatabase", {
    migrations: { dir: schema.out, table: "relay_migrations" },
  }).pipe(RemovalPolicy.retain());
});
