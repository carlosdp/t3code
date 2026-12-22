import * as T from "three";

import {
  box,
  cyl,
  geo,
  go,
  ink,
  line,
  mix,
  navy,
  node,
  orb,
  paper,
  pi,
  pulse,
  ring,
  rod,
  shade,
  tau,
  type Team,
} from "./geometry";
import { makeIdle } from "./idle";

type Pose =
  | "done"
  | "working"
  | "attention"
  | "idle"
  | "walk"
  | "run"
  | "talk"
  | "present"
  | "pack"
  | "ready"
  | "listen"
  | "nod"
  | "shrug";

const { sin, cos, abs, max } = Math;
const sides = [-1, 1] as const;
const runCadence = 21;
const faces = [
  { skin: 0xffc999, hair: 0xc84c23, style: "bun" },
  { skin: 0xb5754d, hair: 0x262039, style: "puffs" },
  { skin: 0xffd2ac, hair: 0x76513e, style: "bob" },
  { skin: 0xe39054, hair: 0x232439, style: "twins" },
  { skin: 0xffbd87, hair: 0x402633, style: "headset" },
  { skin: 0x9e583c, hair: 0x281d33, style: "curls" },
] as const;
type Face = { skin: number; hair: number; style: (typeof faces)[number]["style"] };

// Whose coloring each hairstyle takes on a second person, so the two never pass for twins.
const recasts = [5, 0, 1, 2, 0, 2] as const;

/** The first six people are the leads' faces. The next six wear their hair in other colors. */
function person(variant: number): Face {
  const face = faces[variant % faces.length] ?? faces[0];
  if (variant % (2 * faces.length) < faces.length) return face;
  const { skin, hair } = faces[recasts[variant % faces.length] ?? 0];
  return { skin, hair, style: face.style };
}

function addHair(head: T.Group, { style, hair }: Face, color: number) {
  orb(head, 0, 5, -7, 26.3, 24.2, 20.6, hair);
  orb(head, 0, 17, -1, 26.5, 13, 24.7, hair);
  for (const side of sides) {
    orb(head, side * 22.1, 7, 6, 5.3, 10.2, 8.8, hair).rotation.z = -side * 0.16;
  }
  if (style === "puffs" || style === "curls") {
    for (let i = 0; i < 11; i++) {
      const angle = (i * tau) / 11;
      orb(head, 19 * sin(angle), 16 + 2 * sin(i * 5), 16 * cos(angle), 10, 10.8, 10, hair);
    }
    if (style === "curls") orb(head, -10, 26, 1, 15, 11, 16, hair);
  } else if (style === "bun" || style === "twins") {
    for (let i = -2; i <= 2; i++) {
      orb(
        head,
        i * 8.7,
        15 + abs(i) * 0.15,
        18 - i * i * 1.2,
        7.9,
        8.5 + sin(i * 4) * 2,
        6.5,
        hair,
      ).rotation.z = -0.41;
    }
  } else {
    orb(head, -7.4, 16, 17, 16.2, 8, 8, hair).rotation.z = 0.39;
    orb(head, 12, 16, 16, 11.5, 7.9, 7.5, hair).rotation.z = -0.56;
    orb(head, -4, 26, 4, 10.3, 7, 13, hair).rotation.z = 0.41;
  }
  if (style === "bun" || style === "puffs" || style === "twins") {
    for (const side of sides) {
      if (style === "bun" && side === 1) continue;
      orb(head, side * 17, 22, -10, 11, 10, 11, color);
      orb(head, side * 20, 27, -13, 12.6, 12.8, 13, hair);
    }
  }
  if (style === "bob" || style === "puffs") {
    for (const side of sides) {
      if (style === "bob") orb(head, side * 21, 0, -6, 7.5, 17, 12, hair);
      ring(head, side * 10, -0.55, 23.15, 8.55, 1.32, ink, false).rotation.y = side * 0.23;
      rod(head, [side * 18, 0, 21], [side * 26, 1, -1], 1.15, ink);
    }
    rod(head, [-2, 0, 24.7], [2, 0, 24.7], 1.35, ink);
  }
  if (style === "headset") {
    ring(head, 0, 5, -1, 27.6, 2.5, ink, false);
    for (const side of sides) {
      orb(head, side * 27, 0, 0, 6, 10, 11, ink);
      orb(head, side * 30, 0, 0, 5, 8.5, 8.5, paper);
      orb(head, side * 34, 0, 0, 1.8, 4, 4, color);
    }
    line(
      head,
      [
        [27, 0, 6],
        [27, -8, 16],
        [15, -11, 23],
        [9, -11, 24],
      ],
      1.1,
      ink,
    );
    orb(head, 9, -11, 24, 2.3, 2.3, 2.3, color);
  }
}

function addCoat(body: T.Group, team: Team, lead: boolean) {
  cyl(body, 0, 10, 0, 12, 27, lead ? team.hue : paper, 17);
  cyl(body, 0, -2.7, 0, 16.9, 1.8, lead ? team.ink : 0xd7e1ef, 17);
  orb(body, 0, 24, 0, 11, 5, 10, paper);
  box(body, 0, 18, 12.8, 8, 12, 2, lead ? team.ink : team.hue, 1);
  box(body, 0, 8, 15, 1, 11, 2, lead ? team.ink : 0xd1deed, 0.3);
  for (const side of sides) {
    const lapel = lead
      ? box(body, side * 5.7, 17.3, 13.7, 6.4, 15.7, 2.9, paper, 1)
      : box(body, side * 5.7, 18, 13, 5.4, 14, 2.7, 0xe0edff, 1);
    lapel.rotation.z = -side * 0.45;
  }
  for (const y of [3, 9]) orb(body, -2.3, y, 15.8, 1.25, 1.25, 1.25, lead ? paper : navy);
  box(body, 8, 8, 14, 8, 6, 2, lead ? paper : team.hue, 1).rotation.y = 0.38;
  box(body, 8, 8, 15.2, 4.5, 1.2, 1, lead ? team.ink : paper, 0).rotation.y = 0.38;
  if (!lead) return;

  const flask = node(body, 0, 9, -15.1);
  flask.rotation.x = Math.atan(5 / 27);
  line(
    flask,
    [
      [-2, 6.5, 0],
      [-2, 2.4, 0],
      [-6, -4.4, 0.82],
      [-5, -5.8, 0.6],
      [5, -5.8, 0.6],
      [6, -4.4, 0.82],
      [2, 2.4, 0],
      [2, 6.5, 0],
    ],
    1.35,
    paper,
  );
  rod(flask, [-3, 6.5, 0], [3, 6.5, 0], 1.35, paper);
  box(flask, 0, -3.7, 0.15, 9, 3.7, 1, paper, 0.5);
}

function addBuddy(site: T.Group, color: number, side: number) {
  const hull = node(site);
  const anchor = shade(site, 0, 15, 38, 25, 0.24, 0.8);
  const light = geo("buddy-light", () => new T.MeshBasicMaterial({ color: 0x95ffff }));
  const beacon = geo("buddy-beacon", () => new T.MeshBasicMaterial({ color: 0xffb923 }));
  box(hull, 0, 0, -1.1, 24.8, 20.3, 18.2, color, 8.1);
  box(hull, 0, 0.35, 2.4, 24.3, 18.1, 15.3, paper, 7.3);
  box(hull, 0, 0.05, 7.65, 21.8, 15.4, 8, 0x101b35, 3.9);
  cyl(hull, 0, -9.9, -1, 7.8, 3.5, navy, 6.5);
  cyl(hull, 0, -12, -1, 5.6, 1.2, light);
  const antenna = node(hull, 2.2, 9.3, -1);
  rod(antenna, [0, 0, 0], [0, 5.9, 0], 1.05, ink);
  orb(antenna, 0, 6.2, 0, 2.75, 2.75, 2.75, beacon);
  const parts = sides.map((sign) => {
    const eye = node(hull, sign * 4.35, 0.55, 11.85);
    box(eye, 0, 0, 0, 3.15, 6, 1.6, light, 0.79);
    const fin = node(hull, sign * 11.3, -1.4, 0.6);
    orb(fin, 0, 0, 0, 2.7, 2.7, 2.7, navy);
    box(fin, sign * 1.1, -3, 0, 5.3, 10.4, 8.3, color, 2.6);
    return { sign, eye, fin };
  });

  return (
    t: number,
    look: number,
    talk: number,
    walk: number,
    hop: number,
    chase: number,
    present: number,
  ) => {
    const wave = 3.7 * t;
    const chat = talk * sin(15 * t);
    const bob = 2.55 * sin(wave) + 1.8 * chat + 10 * hop;
    // Presenting, the buddy keeps off the pointing arm and watches from behind it.
    const post = mix(side * (39 + 1.3 * cos(wave * 0.61) + 5 * look), -45, present);
    const hover = (side === -1 ? 75 : 45) + bob + 5 * look + 18 * walk;
    const speed = abs(chase);
    // If the buddy starts on the leading side, swoop behind the scientist to follow.
    const cross =
      side * chase > 0
        ? 4 * speed * (1 - speed)
        : side === 1
          ? 4 * present * (1 - present) * (1 - speed)
          : 0;
    hull.position.set(
      post * (1 - speed) - 43 * chase,
      speed ? mix(hover, 61 + 3 * sin(t * runCadence - 0.7), speed) : hover,
      15 - 54 * cross,
    );
    anchor.position.x = hull.position.x;
    anchor.position.z = hull.position.z;
    hull.rotation.set(
      -0.41 + 0.08 * sin(wave) - 0.12 * look,
      -0.35 * side * (1 - look - speed) * (1 - present) +
        0.1 * cos(wave * 0.68) +
        0.62 * chase +
        0.5 * present * (1 - speed),
      0.08 * sin(wave * 0.83) - 0.16 * walk + 0.13 * look - 0.27 * chase,
      "YXZ",
    );
    antenna.rotation.z = -0.22 - 0.16 * cos(wave) - 0.19 * talk * sin(t * 13);
    const blink = 1 - 0.87 * max(0, cos(t * 2.55 + 1)) ** 110;
    for (const { sign, eye, fin } of parts) {
      eye.scale.y = blink * (1 + 0.16 * look + 0.22 * chat);
      const salute = sign === side ? look * (1.72 + 0.31 * sin(t * 13)) : 0;
      fin.rotation.z =
        sign * (0.17 + 0.23 * sin(wave * 2) + 0.16 * walk + 0.43 * talk + 0.66 * speed + salute);
    }
  };
}

const direction = new T.Vector3();
const up = new T.Vector3(0, 1, 0);

function segment(mesh: T.Mesh, start: T.Vector3, end: T.Vector3) {
  mesh.position.lerpVectors(start, end, 0.5);
  direction.subVectors(end, start);
  mesh.scale.y = direction.length() * 0.5 + 3;
  mesh.quaternion.setFromUnitVectors(up, direction.normalize());
}

/** A manila folder with a sheet of results showing, held upright. */
export function makeFolder(parent: T.Object3D) {
  const folder = node(parent);
  box(folder, 0, 1.4, -0.9, 22, 17, 1.2, 0xe99a2c, 0.8);
  box(folder, -5.5, 10.4, -0.9, 9, 3, 1.2, 0xe99a2c, 0.6);
  box(folder, 0.8, 2.6, 0.1, 19, 15.6, 0.8, paper, 0.4);
  box(folder, 0, -0.6, 1.2, 22, 14, 1.2, 0xffc45c, 0.8);
  box(folder, 0, 0.4, 2, 10, 4, 0.6, paper, 0.3);
  return folder;
}

function makeThumbsUp(body: T.Group, skin: number, side: number) {
  const fist = node(body);
  orb(fist, 0, 0, 0, 6, 6, 5.5, skin);
  for (let i = -1; i <= 1; i++) {
    orb(fist, side * 1.2, i * 3.4, 3.6, 5.2 - i * i * 0.5, 2.4, 2.9, skin);
  }
  orb(fist, -side * 3.8, 7, 1, 2.9, 7.8, 3.4, skin).rotation.z = -side * 0.17;
  return fist;
}

export function makeScientist(parent: T.Group, team: Team, seed: number, lead: boolean) {
  const variant = abs(Math.trunc(seed));
  const face = person(variant);
  const { skin, hair, style } = face;
  const side = variant % 2 === 0 ? 1 : -1;
  const site = node(parent);
  const turn = node(site);
  const root = node(turn);
  const size = lead ? 0.915 : 0.71;
  root.scale.setScalar(size);
  const body = node(root, 0, 18, 0);
  const head = node(body, 0, 48, 0);
  head.scale.setScalar(lead ? 0.91 : 0.92);
  const shadow = shade(turn, 0, 0, 91, 62, 0.26);
  const contact = shade(turn, 0, 0, 47, 29, 0.32);
  addCoat(body, team, lead);
  addHair(head, face, team.hue);
  orb(head, 0, 0, 0, 25.1, 24.8, 23, skin);
  const cheek = style === "curls" || style === "puffs" ? 0xd26b52 : 0xff8d74;
  const parts = sides.map((sign) => {
    const thigh = orb(root, 0, 0, 0, 5.1, 7, 5.1, navy);
    const shin = orb(root, 0, 0, 0, 5, 7, 5, navy);
    const shoe = node(root);
    orb(shoe, 0, 0, 2, 6.4, 5.4, 8.1, ink);
    orb(shoe, 0, -2, 2.5, 6.5, 3.2, 8.1, team.hue);

    const arm = node(body, sign * 14, 19, 0);
    orb(arm, 0, -7.2, 0, 5.8, 11.6, 6.4, lead ? team.hue : paper);
    if (lead) {
      cyl(arm, 0, -14, 0, 5.65, 4.3, paper);
      cyl(arm, 0, -11.75, 0, 5.85, 1.15, team.ink);
    } else {
      cyl(arm, 0, -14.5, 0, 5, 3, team.hue);
    }
    const hand = orb(arm, 0, -19, 0, 5.1, 5.7, 5.5, skin);

    orb(head, sign * 24, -2, 0, 4.7, 6.3, 4.5, skin);
    orb(head, sign * 26, -2, 1, 2, 3.7, 3.5, 0xef9170);
    orb(head, sign * 14, -6, 18, 4.25, 2.35, 1.4, cheek).rotation.y = sign * 0.59;
    const eye = node(head, sign * 9.3, -1.2, 21.4);
    eye.rotation.y = sign * 0.36;
    orb(eye, 0, 0, 0, 2.5, 4.3, 1.45, 0x201a2e);
    orb(eye, -0.5, 1.65, 1.28, 0.84, 1, 0.5, paper);
    const closed = node(head, sign * 9.3, -2, 21.9);
    closed.rotation.y = sign * 0.36;
    line(
      closed,
      [
        [-3, 0.6, 0],
        [0, -0.55, 0],
        [3, 0.6, 0],
      ],
      1,
      0x2a1c2e,
    );
    const brow = orb(head, sign * 9.3, 5.8, 21.1, 3.9, 1.13, 1, hair);
    brow.rotation.y = sign * 0.41;
    return { sign, thigh, shin, shoe, arm, hand, eye, closed, brow };
  });
  const smile = node(head, 0, -6.35, 22.6);
  line(
    smile,
    [
      [-3.1, 0.7, 0],
      [-1.6, -0.55, 0.05],
      [0, -0.9, 0.12],
      [1.6, -0.55, 0.05],
      [3.1, 0.7, 0],
    ],
    0.84,
    0x592839,
  );
  const mouth = orb(head, 0, -6.8, 22.6, 2.8, 2.4, 0.95, 0x622937);

  const idle = makeIdle(root, body);
  const hip = new T.Vector3();
  const knee = new T.Vector3();
  const target = new T.Vector3();
  const key = new T.Vector3();
  const buddySide = style === "headset" ? -1 : 1;
  const buddy = lead ? addBuddy(site, team.hue, buddySide) : undefined;
  const sleepSide = lead ? buddySide : side;
  // Side clearance differs for the ear cups, bob and exposed ears.
  const restingAngle = style === "headset" ? 1.274 : style === "bob" ? 1.38 : 1.388;

  let previous: Pose | undefined;
  let lastTime = 0;
  let entered = 0;
  let thumbsUp: T.Group | undefined;
  let folder: T.Group | undefined;
  let carry = 0;
  let done = 0;
  let work = 0;
  let look = 0;
  let hop = 0;
  let talk = 0;
  let present = 0;
  let ready = 0;
  let restDelay = 0;
  let walk = 0;
  let run = 0;
  let toss = 0;
  let wave = 0;
  let listen = 0;
  let nod = 0;
  let shrug = 0;
  let toward = 1;
  let lastIdentity: number | undefined;

  function pose(
    t: number,
    state: Pose,
    facing: number,
    identity = seed,
    recycled = false,
    distance?: number,
    carrying = false,
  ) {
    const reset = recycled || identity !== lastIdentity || t < lastTime;
    const dt = reset ? 0 : t - lastTime;
    lastIdentity = identity;
    if (state !== previous || reset) entered = t;
    const age = t - entered;
    const running = state === "run";
    const blend = reset ? 1 : 1 - Math.exp(-(running ? 28 : run ? 21 : 12) * dt);
    previous = state;
    lastTime = t;
    const delta = facing - turn.rotation.y;
    if (delta)
      turn.rotation.y += blend * (abs(delta) <= pi ? delta : Math.atan2(sin(delta), cos(delta)));

    // Blend independently so an interruption can start from a partially finished gesture.
    const packing = state === "pack";
    done = mix(done, state === "done" ? 1 : 0, blend);
    work = mix(work, state === "working" ? 1 : 0, blend);
    look = mix(look, state === "attention" ? 1 : 0, blend);
    hop = mix(
      hop,
      state === "attention"
        ? pulse(age, 0, 0.42, 0.2)
        : state === "present"
          ? 0.5 * pulse(age, 0.1, 0.5, 0.18)
          : 0,
      blend,
    );
    talk = mix(talk, state === "talk" ? 1 : 0, blend);
    present = mix(present, state === "present" ? 1 : 0, blend);
    ready = mix(ready, state === "ready" ? 1 : 0, blend);
    walk = mix(walk, state === "walk" ? 1 : packing ? pulse(age, 0.05, 0.78, 0.2) : 0, blend);
    run = mix(run, running ? (facing < 0 ? -1 : 1) : 0, blend);
    if (abs(run) < 0.001) run = 0;
    toss = mix(toss, packing ? pulse(age, 0.35, 1.29, 0.31) : 0, blend);
    wave = mix(wave, packing ? pulse(age, 1.28, 2, 0.26) : 0, blend);
    carry = mix(carry, carrying ? 1 : 0, blend);
    if (carry > 0.02) {
      folder ??= makeFolder(body);
      folder.visible = true;
      folder.position.set(0, 14 + 0.5 * sin(t * 3.7), 21);
      folder.rotation.x = -0.28;
      folder.scale.setScalar(carry);
    } else if (folder) folder.visible = false;
    if (state === "listen") toward = facing < 0 ? -1 : 1;
    listen = mix(listen, state === "listen" ? 1 : 0, blend);
    nod = mix(nod, state === "nod" ? 1 : 0, blend);
    shrug = mix(shrug, state === "shrug" ? 1 : 0, blend);
    // Keep the wake-up stages in order, but get to our feet before the row slides away.
    const motion = idle(t, identity, state === "idle", reset, running ? dt * 9 : dt);
    const { squat, sit, brace, curl, sleep, stretch, sip, phase } = motion;
    // Slow the resting pose without jumping to another point in the cycle on first send.
    if (reset) restDelay = 0;
    else if (state === "ready") restDelay += 0.56 * dt;
    const time = t + phase - restDelay;
    const energy = 1 - 0.8 * ready;
    const stride = walk ? sin(time * 14.3) : 0;
    const footPhase = walk ? cos(time * 14.3) : 0;
    const standing = 1 - squat;
    const sprint = abs(run) * standing;
    // A tracking shot advances the feet by floor distance, including on the reverse trip.
    const gait = distance === undefined ? time * runCadence : phase * runCadence + distance / 15;
    const pump = sprint ? sprint * sin(gait) : 0;
    const pass = sprint ? cos(gait) : 0;
    const flight = sprint ? 4 * sprint * max(0, 1 - 2.5 * pass * pass) ** 2 : 0;
    const breath = sin(time * 3.7);
    const typing = work * standing;
    const sway =
      (walk * stride * 0.09 + sin(time * 2.6) * 0.032 * energy - toss * 0.13) * (1 - typing);
    const roll = restingAngle * curl;
    const c = cos(roll);
    const s = sin(roll);
    // Roll over the rim of the seated coat. The hips stay on the floor as weight moves to the arm.
    const rim = 3.6 * c + 17 * s;
    const lift = (1.6 * walk * abs(stride) + 7 * hop + 5 * wave) * standing + flight;
    const bob = 0.78 * breath + talk * abs(sin(9 * t)) * 3 - 3 * toss;
    const height = mix(mix(18 + bob * (1 - typing), 11, squat), rim, sit) + lift;
    const shift = sleepSide * 17 * curl;
    body.position.set(shift, height, -4 * squat - 2 * sit);
    body.rotation.set(
      0.27 * (squat - sit) + 0.26 * sprint,
      0.14 * pump,
      standing * (sway + motion.lean) +
        sleepSide * roll +
        0.06 * pump -
        toward * listen * (0.25 + 0.012 * sin(time * 2.1)),
      "ZXY",
    );
    const nodding = nod * (pulse(age, 0.02, 0.32, 0.15) + 0.8 * pulse(age, 0.32, 0.62, 0.15));
    const shoulders = shrug * (1 + 0.35 * pulse(age, 0, 0.46, 0.2));
    head.position.y = 48 + sleep * 0.6 * sin(time * 2.3) - 2.2 * shoulders - 1.6 * nodding;
    head.rotation.set(
      -0.2 -
        0.19 * ready +
        0.05 * energy * sin(time * 2.4) +
        0.27 * work -
        0.26 * (look + done) +
        done * (0.16 * pulse(age, 0.18, 0.75, 0.18) + 0.035 * sin(time * 3)) +
        0.15 * talk * sin(t * 16) +
        motion.pitch -
        0.55 * stretch +
        0.38 * toss -
        0.2 * sprint +
        0.46 * nodding +
        0.05 * listen +
        0.08 * shrug,
      (0.22 * energy * sin(2.57 * time) + walk * 0.18) *
        (1 - look - done - sprint) *
        (1 - motion.hold) *
        (1 - 0.82 * max(listen, nod, shrug)) +
        motion.yaw -
        0.18 * run * standing +
        // Look where the arm points, then back to the reader.
        present * (0.34 - 0.92 * go(age, 0.95, 1.3)),
      0.052 * energy * cos(time * 2.3) +
        0.075 * look -
        sleepSide * 0.13 * curl -
        toward * 0.14 * listen +
        toward * 0.17 * shrug,
    );
    shadow.scale.set(91 + curl * 41, 62 + sit * 14, 1);
    contact.scale.set(47 + sit * 22 + curl * 33, 29 + sit * 27, 1);
    shadow.position.x = contact.position.x = -sleepSide * 9 * curl * size;
    shadow.position.z = contact.position.z = 4 * sit * size;

    const tapping = work ? sin(time * 13) : 0;
    const fold = 4 * typing * (1 - typing) * (1 - motion.hold);
    const rest = 0.22 + 0.14 * energy * sin(time * 3.2) + 1.93 * stretch + 0.55 * (squat - sit);
    const blink = 1 - 0.94 * max(0, cos(time * 2.53)) ** 110;
    for (const { sign, arm, hand, thigh, shin, shoe, eye, closed, brow } of parts) {
      const right = sign === 1;
      const upper = sign === sleepSide;
      const swing = walk * standing * sign;
      const step = swing * stride;
      const kick = sign * pump;
      const kneeDrive = sprint * max(0, sign * pass);
      const footLift = max(0, swing * footPhase) * 5 + 9 * kneeDrive;
      // Plant each sole independently. Knees fold forward before the feet slide out to sit.
      hip.set(shift + sign * 7 * c, height + 2 + sign * sleepSide * 7 * s, body.position.z);
      shoe.position.set(
        mix(sign * (7 + 4 * sit), shift + sleepSide * 4, curl),
        5.4 + (7 * hop + 5 * wave) * standing + footLift + flight + (upper ? 12 * curl : 0),
        11 * step + 14 * sit + 17 * kick,
      );
      shoe.rotation.set(0.48 * kneeDrive, mix(sign * 0.31 * sit, sleepSide * 1.1, curl), 0);
      knee.lerpVectors(hip, shoe.position, 0.5);
      knee.x += sign * (3 * squat + 2 * sit) * (1 - curl) - sleepSide * 11 * curl;
      knee.y += 4 * sit * (1 - curl) + 5 * kneeDrive;
      knee.z += 1 + 6 * squat - 4 * sit + footLift;
      segment(thigh, hip, knee);
      segment(shin, knee, shoe.position);

      const raise = right
        ? look * (1.95 + 0.23 * sin(t * 15)) + wave * (2.14 + 0.38 * sin(t * 20))
        : look * 0.1;
      let twist = sign * (rest + talk * (right ? 0.92 : 0.23) + raise + 0.34 * toss);
      let reach =
        step * 0.82 -
        0.51 * sprint +
        1.16 * kick -
        0.8 * sit -
        talk * (right ? 0.89 : 0.22) -
        look * 0.32 -
        toss * 1.27 -
        wave * 0.55;
      let weight = motion.hold;
      if (brace) {
        if (upper) target.set(sign * (20 - 19 * curl), 3 + 4 * curl, 9 + 13 * curl);
        else {
          const x = 22 + 9 * curl;
          target.set(sign * (x * c + (rim - 5.7) * s), x * s + (5.7 - rim) * c, 9 + 5 * curl);
        }
      } else if (weight) {
        target.copy(right ? motion.right : motion.left);
      }
      if (typing > 0.001) {
        const tap = max(0, sign * tapping);
        key.set(sign * (8 + 1.1 * sin(time * 4)), 30.96 + tap * 2.7 - height, 23.1);
        const amount = typing * (1 - weight);
        weight += amount;
        if (motion.hold) target.lerp(key, amount / weight);
        else target.copy(key);
      }
      if (carry > 0.02) {
        key.set(sign * 11.5, 12, 21);
        const amount = carry * (1 - weight);
        weight += amount;
        if (weight > amount) target.lerp(key, amount / weight);
        else target.copy(key);
      }
      let length = 1;
      // Cup the ear on the speaker's side; the buddy swings round behind to stay out of the way.
      const cupping = sign === toward ? listen * standing : 0;
      if (cupping > 0.001) {
        const ear = Math.sqrt(cupping);
        if (weight) target.multiplyScalar(1 - ear);
        else target.set(0, 0, 0);
        target.x += sign * 31.5 * ear;
        target.y += 43 * ear;
        target.z += 2 * ear;
        weight = max(weight, cupping);
      }
      if (weight) {
        target.sub(arm.position);
        const yz = Math.hypot(target.y, target.z);
        twist = mix(twist, Math.atan2(target.x, yz), weight);
        reach = mix(reach, -Math.atan2(target.z, -target.y), weight);
        // Draw the forearm in to clear the near edge of the desk before reaching across it.
        reach -= 0.58 * fold;
        length = mix(1, Math.hypot(target.x, yz) / 19, weight) - 0.53 * fold;
      }
      // Lift the hand opposite the buddy. Keep the thumb upright as the wrist turns.
      const approval = sign === -buddySide ? done * standing * (1 - carry) : 0;
      if (approval > 0.001) {
        twist = mix(twist, sign * 0.83, approval);
        reach = mix(
          reach,
          -2.06 - 0.13 * sin(time * 3) - 0.29 * pulse(age, 0, 0.72, 0.24),
          approval,
        );
        length = mix(length, 1.17, approval);
      }
      if (right && present > 0.001) {
        // Two small beats toward the page, then hold.
        const beat = pulse(age, 0.35, 0.72, 0.16) + 0.7 * pulse(age, 0.8, 1.15, 0.16);
        twist = mix(twist, 1.02, present);
        reach = mix(reach, -1.72 - 0.2 * beat, present);
        length = mix(length, 1.12 + 0.06 * beat, present);
      }
      if (shrug > 0.001) {
        twist = mix(twist, sign * (1.06 + 0.1 * (shoulders - shrug)), shrug);
        reach = mix(reach, -0.74, shrug);
      }
      arm.position.y = 19 + 3.4 * shoulders;
      arm.rotation.set(reach, 0, twist);
      arm.scale.y = length;
      hand.scale.y = 5.7 / length;
      if (lead && sign === -buddySide) {
        hand.visible = approval < 0.75;
        if (approval > 0.05) {
          const fist = (thumbsUp ??= makeThumbsUp(body, skin, sign));
          fist.visible = true;
          fist.position
            .copy(hand.position)
            .multiply(arm.scale)
            .applyQuaternion(arm.quaternion)
            .add(arm.position);
          fist.rotation.set(-0.46, sign * 0.12, sign * 0.06 * breath);
          fist.scale.setScalar(approval * (1.38 + 0.18 * pulse(age, 0, 0.72, 0.24)));
        } else if (thumbsUp) thumbsUp.visible = false;
      }
      eye.visible = sleep < 0.28 && stretch < 0.6 && sip < 0.8;
      eye.scale.y = blink * (1 + 0.1 * look);
      closed.visible = !eye.visible;
      brow.position.y = 5.8 + 2 * look + talk * 1.1 + 1.5 * listen + 2.1 * shrug;
      brow.rotation.z = sign * (0.08 - 0.28 * look - 0.3 * shrug);
    }
    smile.visible = sleep < 0.35 && stretch < 0.4 && talk < 0.35 && look < 0.4;
    mouth.visible = !smile.visible;
    if (mouth.visible) mouth.scale.y = 1.2 + 1.5 * stretch + talk * (2 + 1.5 * sin(t * 22));
    buddy?.(time, look + wave, talk, walk, hop, run || toward * 0.94 * listen, present);
    return sleep;
  }

  return { site, head, pose, size, facing: () => turn.rotation.y };
}
