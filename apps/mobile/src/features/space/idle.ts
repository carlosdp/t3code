import { Vector3, type Group } from "three";

import { box, cyl, go, ink, mix, node, orb, paper, pi, pulse, ring, shade } from "./geometry";

const activities = ["nap", "read", "marbles", "cocoa", "inspect", "stretch"] as const;
type Activity = (typeof activities)[number];

function randomSequence(seed: number) {
  return () => {
    seed = (seed + 0x9e3779b9) | 0;
    let n = Math.imul(seed ^ (seed >>> 16), 0x21f0aaad);
    n = Math.imul(n ^ (n >>> 15), 0x735a2d97);
    return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
  };
}

function book(body: Group) {
  const group = node(body);
  for (const side of [-1, 1]) {
    const cover = node(group);
    cover.rotation.y = side * 0.32;
    box(cover, side * 7, 0, 0, 14, 19, 2, 0xd34154);
    box(cover, side * 7, 0, -1.6, 13, 17, 1.8, 0xffedc6);
    box(cover, side * 7, 4, 1.1, 8, 1.6, 0.5, 0xffc84c);
  }
  box(group, 0, 0, 0, 2.2, 19, 2.6, 0x932545);
  const page = node(group, 0, 0, -2.5);
  box(page, 6, 0, 0, 12, 16, 0.5, paper);
  return { group, page };
}

function marbles(root: Group) {
  const group = node(root);
  const balls = [0x03bdc2, 0xff5353, 0xffbc18, 0x7b50ec].map((color) => {
    const ball = node(group);
    orb(ball, 0, 3.4, 0, 3.4, 3.4, 3.4, color);
    orb(ball, -0.9, 5.2, 2.5, 1, 1, 1, paper);
    shade(ball, 0, 0, 12, 10, 0.42);
    return ball;
  });
  balls[1]!.position.set(-11, 0, 38);
  balls[2]!.position.set(4, 0, 40);
  balls[3]!.position.set(15, 0, 36);
  return { group, shooter: balls[0]! };
}

function mug(body: Group) {
  const group = node(body);
  cyl(group, 0, 0, 0, 7, 12, 0xffa515, 6);
  cyl(group, 0, 6, 0, 6.1, 0.6, 0x62332b);
  ring(group, 7, 0, 0, 4, 1.5, 0xffa515, false);
  orb(group, 0, 0, 6.4, 3, 3, 0.8, paper);
  return group;
}

function specimen(body: Group) {
  const group = node(body);
  const lens = node(group);
  ring(lens, 0, 0, 0, 9, 1.9, ink, false);
  box(lens, 0, -13, 0, 4, 10, 4, 0xe78124);
  box(lens, -4, 3, 0, 1.7, 5, 1, 0x81eaff).rotation.z = -0.5;
  const plant = node(group, -10, 18, 25);
  cyl(plant, 0, 0, 0, 6, 8, 0xde6033, 4.5);
  cyl(plant, 0, 7, 0, 1, 7, 0x258148);
  orb(plant, -3, 10, 0, 3.5, 6, 3, 0x27b670).rotation.z = 0.8;
  orb(plant, 3, 12, 0, 3.5, 7, 3, 0x83df38).rotation.z = -0.6;
  return { group, lens };
}

export function makeIdle(root: Group, body: Group) {
  const order: Activity[] = [...activities];
  const ends = new Float64Array(order.length);
  let period = 0;
  let offset = 0;
  let round = -1;
  let activity: Activity = "nap";
  let progress = 0;
  let bookProp: ReturnType<typeof book> | undefined;
  let game: ReturnType<typeof marbles> | undefined;
  let cup: Group | undefined;
  let sample: ReturnType<typeof specimen> | undefined;
  let visible: Group | undefined;
  const motion = {
    phase: 0,
    squat: 0,
    sit: 0,
    brace: 0,
    curl: 0,
    sleep: 0,
    stretch: 0,
    sip: 0,
    pitch: 0,
    yaw: 0,
    lean: 0,
    hold: 0,
    left: new Vector3(),
    right: new Vector3(),
  };

  // Address the shuffle by scene time so a pooled actor can join halfway through a gesture.
  function shuffle(identity: number, cycle: number) {
    round = cycle;
    const random = randomSequence(identity + Math.imul(cycle, 0x85ebca6b));
    for (let i = 0; i < order.length; i++) {
      const j = Math.floor(random() * (i + 1));
      order[i] = order[j]!;
      order[j] = activities[i]!;
      ends[i] =
        ((i + 1) * period) / order.length + (i === order.length - 1 ? 0 : random() * 5 - 2.5);
    }
  }

  return (t: number, identity: number, active: boolean, reset: boolean, dt: number) => {
    if (reset) {
      const random = randomSequence(identity ^ 0x43b0d7e5);
      period = 96 + random() * 27;
      offset = period * random();
      motion.phase = random() * 100;
      round = -1;
      progress = 0;
    } else if (!active && !progress) return motion;
    if (visible) visible.visible = false;
    visible = undefined;
    if (active) {
      const clock = t + offset;
      const cycle = Math.floor(clock / period);
      if (cycle !== round) shuffle(identity, cycle);
      const local = clock - cycle * period;
      let i = 0;
      while (i < order.length - 1 && local >= ends[i]!) i++;
      activity = order[i]!;
      const edge = Math.min(local - (ends[i - 1] ?? 0), ends[i]! - local);
      progress = Math.min(edge, reset ? edge : progress + dt * 4);
    } else {
      // Unwind the same stages in reverse on an interruption, even midway through sitting down.
      const limit = activity === "nap" ? 5 : motion.sit ? 2.8 : activity === "stretch" ? 1.7 : 1.1;
      progress = Math.max(0, Math.min(limit, progress) - dt * (limit > 2 ? 6 : 4));
    }
    const floor = activity === "nap" || activity === "read" || activity === "marbles";
    const time = t + motion.phase;
    motion.squat = floor ? go(progress, 0.15, 1.1) : 0;
    motion.sit = floor ? go(progress, 0.96, 1.96) : 0;
    motion.brace = activity === "nap" ? go(progress, 1.95, 2.48) : 0;
    motion.curl = activity === "nap" ? go(progress, 2.48, 4.25) : 0;
    motion.sleep = activity === "nap" ? go(progress, 4.1, 5) : 0;
    motion.stretch = activity === "stretch" ? go(progress, 0.3, 1.7) : 0;
    motion.sip = motion.pitch = motion.yaw = motion.lean = 0;
    motion.hold = go(progress, floor ? 1.9 : 0.2, floor ? 2.8 : 1.1);
    if (!motion.hold) return motion;

    const { left, right, hold } = motion;
    switch (activity) {
      case "nap":
        motion.hold = motion.brace;
        motion.pitch = 0.19 * hold;
        break;
      case "read": {
        bookProp ??= book(body);
        visible = bookProp.group;
        const turn = go(time % 4, 3.1, 3.95);
        bookProp.page.rotation.y = 0.34 + (pi - 0.68) * turn;
        const y = 15 + Math.sin(time * 2.2);
        visible.position.set(0, y, 26);
        visible.rotation.x = -0.66;
        left.set(-14, y, 21);
        right.set(14, y + 3 * Math.sin(pi * turn), 21);
        motion.pitch = 0.5 * hold;
        motion.yaw = 0.14 * Math.sin(time * 3.14) * hold;
        break;
      }
      case "marbles": {
        game ??= marbles(root);
        visible = game.group;
        const beat = time % 3.8;
        const roll = go(beat, 0.4, 1.57) - go(beat, 2.3, 3.47);
        const flick = pulse(beat, 0.05, 1.2, 0.42) - pulse(beat, 1.95, 3.1, 0.42);
        const x = 24 - 48 * roll;
        game.shooter.position.set(x, 0, 18 + 13 * Math.sqrt(Math.sin(pi * roll)));
        left.set(-28 - 2 * flick, 3, 15 - 2 * flick);
        right.set(28 - 2 * flick, 3, 15 + 2 * flick);
        motion.pitch = 0.67 * hold;
        motion.yaw = 0.022 * x * hold;
        break;
      }
      case "cocoa": {
        cup ??= mug(body);
        visible = cup;
        const drink = pulse(time % 5, 0.4, 3.3, 1);
        motion.sip = hold * drink;
        const y = mix(14, 36, drink);
        visible.position.set(0, y, 25 + drink * 3);
        visible.rotation.x = -0.52 * drink;
        left.set(-8, y, 22 + drink * 3);
        right.set(10, y, 22 + drink * 3);
        motion.pitch = 0.29 * hold + 0.08 * motion.sip;
        break;
      }
      case "inspect": {
        sample ??= specimen(body);
        visible = sample.group;
        const x = 7 + 3 * Math.sin(time * 2);
        const y = 42 + 3 * Math.cos(time * 2.7);
        sample.lens.position.set(x, y, 27);
        left.set(-12, 15, 21);
        right.set(x, y - 13, 24);
        motion.pitch = 0.43 * hold;
        motion.yaw = -0.23 * hold;
        break;
      }
      case "stretch":
        motion.lean = 0.26 * Math.sin(time * 1.6) * hold;
        motion.hold = 0;
        break;
    }
    if (visible) {
      visible.visible = true;
      visible.scale.setScalar(hold);
    }
    return motion;
  };
}
