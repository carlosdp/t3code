import { sha256 } from "@noble/hashes/sha2";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import * as RelayConfiguration from "../Config.ts";

export class IdentityProviderError extends Schema.TaggedError<IdentityProviderError>()(
  "IdentityProviderError",
  {
    operation: Schema.Literals(["verify_session_token", "verify_oauth_token", "get_user"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Identity provider ${this.operation} failed`;
  }
}

export interface IdentityUserEmails {
  readonly primaryEmail: string | null;
  readonly verifiedEmails: ReadonlyArray<string>;
}

export class IdentityProvider extends Context.Service<
  IdentityProvider,
  {
    readonly verifySessionToken: (
      token: string,
    ) => Effect.Effect<{ readonly sub?: string; readonly aud?: unknown }, IdentityProviderError>;
    readonly verifyOAuthToken: (
      token: string,
    ) => Effect.Effect<{ readonly sub: string }, IdentityProviderError>;
    readonly getUserEmails: (
      userId: string,
    ) => Effect.Effect<IdentityUserEmails, IdentityProviderError>;
  }
>()("t3code-relay/auth/IdentityProvider") {}

// Digest both sides before comparing so equality checks are constant-time regardless of where
// the first differing byte falls, without needing node:crypto.
function timingSafeStringEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const digestA = sha256(encoder.encode(a));
  const digestB = sha256(encoder.encode(b));
  let diff = 0;
  for (let i = 0; i < digestA.length; i++) {
    diff |= (digestA[i] ?? 0) ^ (digestB[i] ?? 0);
  }
  return diff === 0;
}

const makeServiceTokens = Effect.gen(function* () {
  const config = yield* RelayConfiguration.RelayConfiguration;

  const matchServiceToken = (token: string) =>
    config.serviceTokens.find(
      (candidate) =>
        token.length > 0 && timingSafeStringEqual(Redacted.value(candidate.token), token),
    );

  return IdentityProvider.of({
    verifySessionToken: Effect.fn("IdentityProvider.verifySessionToken")(function* (token) {
      const match = matchServiceToken(token);
      if (match === undefined) {
        return yield* new IdentityProviderError({
          operation: "verify_session_token",
          cause: "unknown_token",
        });
      }
      return { sub: match.userId };
    }),
    verifyOAuthToken: Effect.fn("IdentityProvider.verifyOAuthToken")(function* (token) {
      const match = matchServiceToken(token);
      if (match === undefined) {
        return yield* new IdentityProviderError({
          operation: "verify_oauth_token",
          cause: "unknown_token",
        });
      }
      return { sub: match.userId };
    }),
    getUserEmails: Effect.fn("IdentityProvider.getUserEmails")(function* (_userId) {
      return yield* new IdentityProviderError({
        operation: "get_user",
        cause: "Clerk is disabled in this self-hosted relay fork",
      });
    }),
  });
});

export const layerServiceTokens = Layer.effect(IdentityProvider, makeServiceTokens);
