import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import { drizzle } from "drizzle-orm/node-sqlite";
import { ne } from "drizzle-orm";
import { SQLiteDialect } from "drizzle-orm/sqlite-core";
import type { RelayT3ChatPlan } from "@t3tools/contracts/relay";

import * as RelayDb from "../db.ts";
import { relayManagedEndpointAllocations } from "../persistence/schema.ts";
import * as T3ChatAccounts from "../t3chat/T3ChatAccounts.ts";
import * as ManagedTunnelLimits from "./ManagedTunnelLimits.ts";

interface FakeDbInput {
  readonly otherSlots: () => number;
  readonly ownSlot?: boolean;
  readonly override?: number;
}

function makeFakeDb(input: FakeDbInput) {
  const dialect = new SQLiteDialect();
  return {
    select: () => ({
      from: (table: unknown) => ({
        where: (condition: unknown) => {
          if (table !== relayManagedEndpointAllocations) {
            return {
              limit: () =>
                Effect.succeed(
                  input.override === undefined ? [] : [{ maxTunnels: input.override }],
                ),
            };
          }
          const countsOthers = dialect
            .sqlToQuery(condition as never)
            .sql.includes('"relay_managed_endpoint_allocations"."environment_id" <>');
          return Effect.yieldNow.pipe(
            Effect.andThen(
              Effect.sync(() => [
                { slots: countsOthers ? input.otherSlots() : input.ownSlot ? 1 : 0 },
              ]),
            ),
          );
        },
      }),
    }),
  } as unknown as RelayDb.RelayDb["Service"];
}

const t3ChatLayer = (plan: RelayT3ChatPlan | "lookup-fails", lookups?: Array<string>) =>
  Layer.mock(T3ChatAccounts.T3ChatAccounts, {
    available: true,
    getLink: ({ userId }) => {
      lookups?.push(userId);
      return plan === "lookup-fails"
        ? Effect.fail(
            new T3ChatAccounts.T3ChatRequestFailed({
              operation: "get-link",
              cause: new Error("down"),
            }),
          )
        : Effect.succeed({ email: "theo@example.com", plan });
    },
  });

const reserve = (
  input: Omit<FakeDbInput, "otherSlots"> & {
    readonly activeTunnels: number;
    readonly plan: RelayT3ChatPlan | "lookup-fails";
    readonly lookups?: Array<string>;
  },
) =>
  Effect.gen(function* () {
    const limits = yield* ManagedTunnelLimits.ManagedTunnelLimits;
    return yield* limits.withCapacity({ userId: "user-1", environmentId: "env-new" }, Effect.void);
  }).pipe(
    Effect.provide(
      ManagedTunnelLimits.layer.pipe(
        Layer.provide(RelayDb.RelayTransactions.layer),
        Layer.provide(
          Layer.succeed(
            RelayDb.RelayDb,
            makeFakeDb({ ...input, otherSlots: () => input.activeTunnels }),
          ),
        ),
        Layer.provide(t3ChatLayer(input.plan, input.lookups)),
      ),
    ),
  );

const getOverride = (override?: number) =>
  Effect.gen(function* () {
    const limits = yield* ManagedTunnelLimits.ManagedTunnelLimits;
    return yield* limits.getOverride({ userId: "user-1" });
  }).pipe(
    Effect.provide(
      ManagedTunnelLimits.layer.pipe(
        Layer.provide(RelayDb.RelayTransactions.layer),
        Layer.provide(
          Layer.succeed(
            RelayDb.RelayDb,
            makeFakeDb({
              otherSlots: () => 0,
              ...(override === undefined ? {} : { override }),
            }),
          ),
        ),
        Layer.provide(t3ChatLayer("free")),
      ),
    ),
  );

describe("ManagedTunnelLimits", () => {
  it.effect("rejects concurrent reservations past the limit", () => {
    const reserved: Array<string> = [];
    const attempts = ManagedTunnelLimits.DEFAULT_MANAGED_TUNNEL_LIMIT + 2;
    const mutex = Semaphore.makeUnsafe(1);
    const serializedTransactions = Layer.succeed(
      RelayDb.RelayTransactions,
      RelayDb.RelayTransactions.of({
        withTransaction: (effect) => mutex.withPermits(1)(effect),
      }),
    );

    return Effect.gen(function* () {
      const limits = yield* ManagedTunnelLimits.ManagedTunnelLimits;
      const results = yield* Effect.forEach(
        Array.from({ length: attempts }, (_, index) => `environment-${index}`),
        (environmentId) =>
          limits
            .withCapacity(
              { userId: "user-1", environmentId },
              Effect.yieldNow.pipe(Effect.andThen(Effect.sync(() => reserved.push(environmentId)))),
            )
            .pipe(Effect.result),
        { concurrency: "unbounded" },
      );

      expect(reserved).toHaveLength(ManagedTunnelLimits.DEFAULT_MANAGED_TUNNEL_LIMIT);
      expect(
        results.filter(
          (result) =>
            result._tag === "Failure" && result.failure._tag === "ManagedTunnelLimitExceeded",
        ),
      ).toHaveLength(2);
    }).pipe(
      Effect.provide(
        ManagedTunnelLimits.layer.pipe(
          Layer.provide(serializedTransactions),
          Layer.provide(
            Layer.succeed(RelayDb.RelayDb, makeFakeDb({ otherSlots: () => reserved.length })),
          ),
          Layer.provide(t3ChatLayer("free")),
        ),
      ),
    );
  });

  it.effect("counts each allocation by its tunnel and link state", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sqlite = yield* Effect.acquireRelease(
        Effect.sync(() => new DatabaseSync(":memory:")),
        (client) => Effect.sync(() => client.close()),
      );
      const path = yield* Path.Path;
      const migrationsDir = yield* path.fromFileUrl(
        new URL("../../migrations/sqlite/", import.meta.url),
      );
      const migrations = (yield* fs.readDirectory(migrationsDir)).toSorted();
      for (const name of migrations) {
        const migration = yield* fs.readFileString(`${migrationsDir}${name}/migration.sql`);
        for (const statement of migration.split("--> statement-breakpoint")) {
          const trimmed = statement.trim();
          if (trimmed.length > 0) {
            sqlite.exec(trimmed);
          }
        }
      }

      const at = (minutes: number) => `2026-10-27T12:${String(minutes).padStart(2, "0")}:00.000Z`;
      const cases: ReadonlyArray<{
        readonly environmentId: string;
        readonly counted: boolean;
        readonly allocation: {
          readonly tunnelId?: string;
          readonly releasedAt?: number;
          readonly updatedAt: number;
        };
        readonly link?: {
          readonly revoked?: boolean;
          readonly publishOnly?: boolean;
          readonly updatedAt: number;
        };
      }> = [
        { environmentId: "pending", counted: true, allocation: { updatedAt: 50 } },
        { environmentId: "abandoned-reservation", counted: false, allocation: { updatedAt: 10 } },
        {
          environmentId: "live",
          counted: true,
          allocation: { tunnelId: "t", updatedAt: 10 },
          link: { updatedAt: 12 },
        },
        {
          environmentId: "released",
          counted: false,
          allocation: { tunnelId: "t", releasedAt: 20, updatedAt: 20 },
        },
        {
          environmentId: "re-reserved-after-release",
          counted: true,
          allocation: { tunnelId: "t", releasedAt: 20, updatedAt: 50 },
        },
        {
          environmentId: "revoked",
          counted: false,
          allocation: { tunnelId: "t", updatedAt: 10 },
          link: { revoked: true, updatedAt: 20 },
        },
        {
          environmentId: "revoked-pending",
          counted: false,
          allocation: { updatedAt: 50 },
          link: { revoked: true, updatedAt: 55 },
        },
        {
          environmentId: "publish-only",
          counted: false,
          allocation: { tunnelId: "t", updatedAt: 10 },
          link: { publishOnly: true, updatedAt: 20 },
        },
        // Reprovisioned after a revoke, but the Worker died before rewriting the link.
        {
          environmentId: "reprovision-before-link",
          counted: true,
          allocation: { tunnelId: "t", updatedAt: 20 },
          link: { revoked: true, updatedAt: 10 },
        },
        {
          environmentId: "reserved-before-link-rewrite",
          counted: true,
          allocation: { updatedAt: 50 },
          link: { revoked: true, updatedAt: 48 },
        },
        // Tunnel deleted but the row survived; deprovision marked it released, then a relink stalled.
        {
          environmentId: "released-after-failed-removal-then-reserved",
          counted: false,
          allocation: { tunnelId: "t", releasedAt: 20, updatedAt: 30 },
          link: { revoked: true, updatedAt: 15 },
        },
        {
          environmentId: "withdrawn-at-provisioning-write",
          counted: false,
          allocation: { tunnelId: "t", updatedAt: 20 },
          link: { revoked: true, updatedAt: 20 },
        },
        { environmentId: "self", counted: false, allocation: { tunnelId: "t", updatedAt: 10 } },
      ];

      const insertAllocation = sqlite.prepare(
        `insert into relay_managed_endpoint_allocations
          (user_id, environment_id, hostname, tunnel_id, tunnel_name, tunnel_released_at, created_at, updated_at)
          values ('user-1', ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insertLink = sqlite.prepare(
        `insert into relay_environment_links
          (user_id, environment_id, environment_public_key, endpoint_http_base_url,
           endpoint_ws_base_url, endpoint_provider_kind, revoked_at, managed_tunnels_enabled,
           created_at, updated_at)
          values ('user-1', ?, 'key', 'https://e', 'wss://e', 'cloudflare_tunnel', ?, ?, ?, ?)`,
      );
      for (const entry of cases) {
        insertAllocation.run(
          entry.environmentId,
          entry.environmentId,
          entry.allocation.tunnelId ?? null,
          entry.environmentId,
          entry.allocation.releasedAt === undefined ? null : at(entry.allocation.releasedAt),
          at(entry.allocation.updatedAt),
          at(entry.allocation.updatedAt),
        );
        if (entry.link !== undefined) {
          insertLink.run(
            entry.environmentId,
            entry.link.revoked === true ? at(entry.link.updatedAt) : null,
            entry.link.publishOnly === true ? 0 : 1,
            at(entry.link.updatedAt),
            at(entry.link.updatedAt),
          );
        }
      }
      sqlite
        .prepare(
          `insert into relay_managed_endpoint_allocations
            (user_id, environment_id, hostname, tunnel_id, tunnel_name, created_at, updated_at)
            values ('user-2', 'other-user', 'other-user', 't', 'other-user', ?, ?)`,
        )
        .run(at(10), at(10));

      const counted = drizzle({ client: sqlite })
        .select({ environmentId: relayManagedEndpointAllocations.environmentId })
        .from(relayManagedEndpointAllocations)
        .where(
          ManagedTunnelLimits.countedAllocations({
            userId: "user-1",
            environmentId: "self",
            pendingCutoff: at(45),
            environment: ne,
          }),
        )
        .all();

      expect(counted.map((row) => row.environmentId).toSorted()).toEqual(
        cases
          .filter((entry) => entry.counted)
          .map((entry) => entry.environmentId)
          .toSorted(),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("does not ask T3 Chat while the account is under its cap", () =>
    Effect.gen(function* () {
      const lookups: Array<string> = [];
      yield* reserve({
        activeTunnels: ManagedTunnelLimits.DEFAULT_MANAGED_TUNNEL_LIMIT - 1,
        plan: "free",
        lookups,
      });
      expect(lookups).toEqual([]);
    }),
  );

  it.effect("keeps the fork default cap for free plans and failed lookups", () =>
    Effect.gen(function* () {
      const limit = ManagedTunnelLimits.DEFAULT_MANAGED_TUNNEL_LIMIT;
      for (const plan of ["free", "lookup-fails"] as const) {
        const error = yield* Effect.flip(reserve({ activeTunnels: limit, plan }));
        expect(error).toMatchObject({ _tag: "ManagedTunnelLimitExceeded", maxTunnels: limit });
      }
    }),
  );

  it.effect("treats a manual override as the exact cap", () =>
    Effect.gen(function* () {
      const lookups: Array<string> = [];
      for (const override of [1, 200]) {
        const error = yield* Effect.flip(
          reserve({ override, activeTunnels: override, plan: "premier", lookups }),
        );
        expect(error).toMatchObject({ _tag: "ManagedTunnelLimitExceeded", maxTunnels: override });
        expect(yield* getOverride(override)).toBe(override);
      }
      expect(yield* getOverride()).toBeNull();
      expect(lookups).toEqual([]);
    }),
  );

  it.effect("lets an environment holding a slot relink without asking T3 Chat", () =>
    Effect.gen(function* () {
      const lookups: Array<string> = [];
      yield* reserve({
        activeTunnels: ManagedTunnelLimits.DEFAULT_MANAGED_TUNNEL_LIMIT,
        plan: "lookup-fails",
        ownSlot: true,
        lookups,
      });
      expect(lookups).toEqual([]);
    }),
  );
});
