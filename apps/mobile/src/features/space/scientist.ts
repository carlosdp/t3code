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

type Pose = "working" | "attention" | "idle" | "walk" | "talk" | "pack";

const { sin, cos, abs, max } = Math;
const sides = [-1, 1] as const;
const faces = [
  { skin: 0xffc999, hair: 0xc84c23, style: "bun" },
  { skin: 0xb5754d, hair: 0x262039, style: "puffs" },
  { skin: 0xffd2ac, hair: 0x76513e, style: "bob" },
  { skin: 0xe39054, hair: 0x232439, style: "twins" },
  { skin: 0xffbd87, hair: 0x402633, style: "headset" },
  { skin: 0x9e583c, hair: 0x281d33, style: "curls" },
] as const;
type Face = (typeof faces)[number];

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

function addBuddy(site: T.Group, color: number, phase: number, side: number) {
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

  return (t: number, look: number, talk: number, walk: number, hop: number) => {
    const wave = 3.7 * t + phase;
    const chat = talk * sin(15 * t);
    const bob = 2.55 * sin(wave) + 1.8 * chat + 10 * hop;
    hull.position.set(
      side * (39 + 1.3 * cos(wave * 0.61) + 5 * look),
      (side === -1 ? 75 : 45) + bob + 5 * look + 18 * walk,
      15,
    );
    anchor.position.x = hull.position.x;
    hull.rotation.set(
      -0.41 + 0.08 * sin(wave) - 0.12 * look,
      -0.35 * side * (1 - look) + 0.1 * cos(wave * 0.68),
      0.08 * sin(wave * 0.83) - 0.16 * walk + 0.13 * look,
      "YXZ",
    );
    antenna.rotation.z = -0.22 - 0.16 * cos(wave) - 0.19 * talk * sin(t * 13);
    const blink = 1 - 0.87 * max(0, cos(t * 2.55 + 1 + phase)) ** 110;
    for (const { sign, eye, fin } of parts) {
      eye.scale.y = blink * (1 + 0.16 * look + 0.22 * chat);
      const salute = sign === side ? look * (1.72 + 0.31 * sin(t * 13)) : 0;
      fin.rotation.z = sign * (0.17 + 0.23 * sin(wave * 2) + 0.16 * walk + 0.43 * talk + salute);
    }
  };
}

export function makeScientist(parent: T.Group, team: Team, seed: number, lead: boolean) {
  const variant = abs(Math.trunc(seed));
  const face = faces[variant % faces.length] ?? faces[0];
  const { skin, hair, style } = face;
  const phase = (variant % 97) * 0.72;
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
    const leg = node(body, sign * 7, 1, 0);
    cyl(leg, 0, -7, 0, 5.1, 14, navy);
    orb(leg, 0, -13, 2, 6.4, 5.4, 8.1, ink);
    orb(leg, 0, -15, 2.5, 6.5, 3.2, 8.1, team.hue);

    const arm = node(body, sign * 14, 19, 0);
    orb(arm, 0, -7.2, 0, 5.8, 11.6, 6.4, lead ? team.hue : paper);
    if (lead) {
      cyl(arm, 0, -14, 0, 5.65, 4.3, paper);
      cyl(arm, 0, -11.75, 0, 5.85, 1.15, team.ink);
    } else {
      cyl(arm, 0, -14.5, 0, 5, 3, team.hue);
    }
    orb(arm, 0, -19, 0, 5.1, 5.7, 5.5, skin);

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
    return { sign, leg, arm, eye, closed, brow };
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

  const tablet = node(body, 0, 13, 25);
  box(tablet, 0, 0, 0, 24, 17, 2.6, ink);
  box(tablet, 0, 0, -1.55, 21, 14, 0.9, 0x72f9ff);
  box(tablet, 0, 0, 1, 22, 14, 1, navy);
  orb(tablet, 0, 0, 1.5, 2.3, 2.3, 1, paper);
  function makePebble() {
    const group = node(turn);
    const stone = orb(group, 0, 4, 0, 6, 4.5, 5, 0x8996a8);
    shade(group, 0, 0, 19, 14, 0.4);
    return { group, stone };
  }
  let pebble: ReturnType<typeof makePebble> | undefined;
  const buddySide = style === "headset" ? -1 : 1;
  const buddy = lead ? addBuddy(site, team.hue, phase, buddySide) : undefined;
  const sleepSide = lead ? buddySide : side;

  let previous: Pose | undefined;
  let lastTime = 0;
  let entered = 0;
  let work = 0;
  let look = 0;
  let hop = 0;
  let talk = 0;
  let walk = 0;
  let toss = 0;
  let wave = 0;
  let play = 0;
  let sleep = 0;
  let stretch = 0;

  function pose(t: number, state: Pose, facing: number) {
    const reset = previous === undefined || t < lastTime;
    if (state !== previous || reset) entered = t;
    const age = t - entered;
    const blend = reset ? 1 : 1 - Math.exp(-12 * (t - lastTime));
    previous = state;
    lastTime = t;
    const delta = facing - turn.rotation.y;
    if (delta)
      turn.rotation.y += blend * (abs(delta) <= pi ? delta : Math.atan2(sin(delta), cos(delta)));

    // Blend independently so an interruption can start from a partially finished gesture.
    const packing = state === "pack";
    work = mix(work, state === "working" ? 1 : 0, blend);
    look = mix(look, state === "attention" ? 1 : 0, blend);
    hop = mix(hop, state === "attention" ? pulse(age, 0, 0.42, 0.2) : 0, blend);
    talk = mix(talk, state === "talk" ? 1 : 0, blend);
    walk = mix(walk, state === "walk" ? 1 : packing ? pulse(age, 0.05, 0.78, 0.2) : 0, blend);
    toss = mix(toss, packing ? pulse(age, 0.35, 1.29, 0.31) : 0, blend);
    wave = mix(wave, packing ? pulse(age, 1.28, 2, 0.26) : 0, blend);
    const idle = (age + (variant % 2) * 9 + (variant % 5) * 0.47) % 19;
    play = mix(play, state === "idle" ? pulse(idle, 0, 8.9, 0.55) : 0, blend);
    sleep = mix(sleep, state === "idle" ? pulse(idle, 10.2, 17.9, 1.45) : 0, blend);
    stretch = mix(stretch, state === "idle" ? pulse(idle, 17.55, 18.95, 0.52) : 0, blend);

    const time = t + phase;
    const stride = walk ? sin(time * 14.3) : 0;
    let kick = 0;
    if (play > 0.01) {
      pebble ??= makePebble();
      const { group, stone } = pebble;
      group.visible = true;
      const cycle = (time * 2.6 + tau - 0.18) % tau;
      kick = play * max(0, sin(cycle)) ** 5;
      const roll = go(cycle, 1.38, 2.45) - go(cycle, 3, 6.23);
      group.scale.setScalar(play * size);
      group.position.set(side * (9 + 30 * roll) * size, 0, (21 + 26 * roll) * size);
      stone.position.y = 4 + 6 * sin(pi * roll);
      stone.rotation.x = roll * tau;
    } else if (pebble) pebble.group.visible = false;

    shadow.scale.set(91 + sleep * 41, 62, 1);
    contact.scale.set(47 + sleep * 47, 29 + sleep * 16, 1);
    shadow.position.z = 14 * sleep * size;
    contact.position.z = shadow.position.z;
    root.rotation.set(-0.26 * sleep, 0, sleepSide * 1.37 * sleep, "YZX");
    const lift = 4 * walk * abs(stride) + 7 * hop + 5 * wave;
    root.position.set(sleepSide * 27 * sleep * size, (lift + 18 * sleep) * size, 33 * sleep * size);
    body.position.y = 18 + 0.78 * sin(time * 3.7) + talk * abs(sin(9 * t)) * 3 - 3 * toss;
    body.rotation.z =
      walk * stride * 0.09 + sin(time * 2.6) * 0.032 - side * kick * 0.126 - toss * 0.13;
    head.rotation.set(
      -0.2 +
        0.05 * sin(time * 2.4) +
        0.27 * work -
        0.26 * look +
        0.15 * talk * sin(t * 16) +
        kick * 0.22 -
        0.12 * sleep -
        0.55 * stretch +
        0.38 * toss,
      (0.22 * sin(2.57 * time) + walk * 0.18) * (1 - look) * (1 - sleep),
      0.052 * cos(time * 2.3) + 0.075 * look + 0.14 * sleep,
    );
    tablet.visible = work > 0.02;
    if (tablet.visible) {
      tablet.scale.setScalar(work);
      tablet.rotation.x = -0.66 + sin(t * 6.1) * 0.046;
    }
    const tapping = work ? 0.19 * sin(time * 13) : 0;
    const rest = 0.22 + 0.14 * sin(time * 3.2) + 2.34 * stretch;
    const blink = 1 - 0.94 * max(0, cos(time * 2.53)) ** 110;
    for (const { sign, arm, leg, eye, closed, brow } of parts) {
      const right = sign === 1;
      const raise = right
        ? look * (1.95 + 0.23 * sin(t * 15)) + wave * (2.14 + 0.38 * sin(t * 20))
        : look * 0.1;
      const roll =
        sign *
        (mix(rest, -0.14, work) + 0.3 * sleep + talk * (right ? 0.92 : 0.23) + raise + 0.34 * toss);
      const reach =
        (-1.14 - tapping * sign) * work +
        sign * walk * stride * 0.82 -
        talk * (right ? 0.89 : 0.22) -
        look * 0.32 -
        toss * 1.27 -
        wave * 0.55;
      arm.rotation.set(reach, 0, roll);
      leg.rotation.x =
        -sign * stride * 0.86 * walk - (sign === side ? kick * 1.05 : 0) - 0.16 * sleep * sign;
      leg.position.y = 1 + max(0, sign * stride) * walk * 2;
      eye.visible = sleep < 0.28 && stretch < 0.6;
      eye.scale.y = blink * (1 + 0.1 * look - 0.37 * play);
      closed.visible = !eye.visible;
      brow.position.y = 5.8 + 2 * look + talk * 1.1;
      brow.rotation.z = sign * (0.08 - 0.28 * look);
    }
    smile.visible = sleep < 0.35 && stretch < 0.4 && talk < 0.35 && look < 0.4;
    mouth.visible = !smile.visible;
    if (mouth.visible) mouth.scale.y = 1.2 + 1.5 * stretch + talk * (2 + 1.5 * sin(t * 22));
    buddy?.(t, look + wave, talk, walk, hop);
    return sleep;
  }

  return { site, head, pose };
}
