import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import * as RelayConfiguration from "../Config.ts";
import * as IdentityProvider from "./IdentityProvider.ts";

const layer = IdentityProvider.layerServiceTokens.pipe(
  Layer.provide(
    RelayConfiguration.layer(
      RelayConfiguration.RelayConfiguration.of({
        relayIssuer: "https://relay.example.test/",
        apns: null,
        apnsDeliveryJobSigningSecret: Redacted.make("unused"),
        managedEndpointConnectorTokenKey: Redacted.make("unused"),
        serviceTokens: [
          { token: Redacted.make("token-owner"), userId: "owner" },
          { token: Redacted.make("token-secondary"), userId: "user_2" },
        ],
        cloudMintPrivateKey: Redacted.make("unused"),
        cloudMintPublicKey: "unused",
        managedEndpointBaseDomain: undefined,
        managedEndpointNamespace: undefined,
      }),
    ),
  ),
);

describe("IdentityProvider", () => {
  it.effect("accepts configured static service tokens for session and OAuth verification", () =>
    Effect.gen(function* () {
      const identity = yield* IdentityProvider.IdentityProvider;

      expect(yield* identity.verifySessionToken("token-owner")).toEqual({ sub: "owner" });
      expect(yield* identity.verifyOAuthToken("token-secondary")).toEqual({ sub: "user_2" });

      const empty = yield* identity.verifySessionToken("").pipe(Effect.flip);
      expect(empty._tag).toBe("IdentityProviderError");
      expect(empty.operation).toBe("verify_session_token");

      const wrong = yield* identity.verifyOAuthToken("token-wrong").pipe(Effect.flip);
      expect(wrong._tag).toBe("IdentityProviderError");
      expect(wrong.operation).toBe("verify_oauth_token");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("rejects getUserEmails because Clerk is disabled in this fork", () =>
    Effect.gen(function* () {
      const identity = yield* IdentityProvider.IdentityProvider;
      const error = yield* identity.getUserEmails("owner").pipe(Effect.flip);
      expect(error._tag).toBe("IdentityProviderError");
      expect(error.operation).toBe("get_user");
    }).pipe(Effect.provide(layer)),
  );
});
