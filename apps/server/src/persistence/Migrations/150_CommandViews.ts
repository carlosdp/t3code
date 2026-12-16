import * as Effect from "effect/Effect";

// The launcher and existing databases still require this migration number and name.
// Fresh installs no longer need the retired tables. Leave existing data alone.
export default Effect.void;
