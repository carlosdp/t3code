import * as T from "three";

import {
  box,
  clamp,
  cyl,
  depth,
  geo,
  go,
  ink,
  mix,
  navy,
  node,
  orb,
  paper,
  pi,
  pulse,
  put,
  ring,
  rod,
  shade,
  tau,
  tilt,
  type Team,
} from "./geometry";

const crateZ = 25 / depth;
const beltSpeed = 24;
const beltTop = 12.67;
const cadence = 4.8;
const steel = 0xa9b9ce;
const slate = 0x475976;
const aluminum = 0xe3ebf7;
const graphite = 0x26344e;
const safety = 0xffad13;
const signal = 0x5bffca;
const yellow = 0xffb229;
const red = 0xff653e;

type Machine = { model: T.Group; floor: T.Group };

function joint(parent: T.Group, y: number, radius: number, facingFront = false, color = graphite) {
  const axle = node(parent, 0, y, 0);
  if (facingFront) axle.rotation.x = pi / 2;
  else axle.rotation.z = pi / 2;
  cyl(axle, 0, 0, 0, radius, radius * 2.21, color, radius, 12);
  for (const sign of [-1, 1]) {
    cyl(axle, 0, sign * radius * 1.16, 0, radius * 0.6, radius * 0.23, steel, radius * 0.6, 10);
  }
}

function walkingRobot(parent: T.Group) {
  const thighLength = 24;
  const shinLength = 23;
  const ankleHeight = beltTop + 5.75;
  const pelvis = node(parent, 0, ankleHeight + thighLength + shinLength + 3, 1);
  const torso = node(pelvis);
  box(torso, 0, -1, 0, 24, 12, 16, graphite, 4);
  cyl(torso, 0, 6, 0, 8, 13, navy);
  cyl(torso, 0, 10, 0, 9, 4, steel);
  box(torso, 0, 22, 0, 29, 24, 18, aluminum, 7);
  box(torso, 0, 24, 7, 25, 18, 9, paper, 4);
  box(torso, 0, 26, 11.6, 14, 3, 1.7, graphite, 1);
  box(torso, 1, 26, 12.5, 8, 1.5, 1, signal, 0);
  cyl(torso, 0, 36, 0, 5, 9, ink);
  const head = node(torso, 0, 45, 0);
  box(head, 0, 0, 0, 22, 22, 20, steel, 7.9);
  box(head, 0, 1.5, 1, 22.5, 20, 21, paper, 8);
  box(head, 0, 0, 6, 21.6, 17.4, 12, 0x0e1b30, 5.5);
  box(head, 0, 2, 12, 13, 1.6, 0.6, 0x58d3ff, 0);

  const limbs = [-1, 1].map((sign) => {
    box(head, sign * 10.5, 0, 0, 3.6, 9, 8, slate, 0);
    box(torso, sign * 8.4, 17, 10, 2.4, 5.2, 2.4, slate, 0.6).rotation.z = -sign * 0.7;
    const thigh = node(pelvis, sign * 7, -3, 0);
    joint(thigh, 0, 6);
    box(thigh, 0, -12, 0, 11, 20, 12, aluminum, 3.8);
    box(thigh, 0, -11, 5, 8, 14, 4, paper, 0);
    const shin = node(thigh, 0, -thighLength, 0);
    joint(shin, 0, 5.2);
    box(shin, 0, -12, -1, 8.7, 19, 10, steel, 3);
    box(shin, 0, -11, 3, 9, 17, 5, paper, 0);
    const foot = node(shin, 0, -shinLength, 0);
    joint(foot, 0, 4);
    box(foot, 0, -3, 3.5, 11, 5.5, 20, graphite);
    box(foot, 0, -1.4, 5, 10.3, 3, 15, steel, 1.3);
    const arm = node(torso, sign * 18, 27, 0);
    joint(arm, 0, 6.4);
    box(arm, 0, -9, 0, 8.5, 14, 10, paper, 3);
    const elbow = node(arm, 0, -19, 0);
    joint(elbow, 0, 4.65);
    box(elbow, 0, -10, 0, 8, 15, 9, aluminum, 3);
    cyl(elbow, 0, -17, 0, 4.3, 5, slate);
    box(elbow, 0, -21, 1, 7, 8, 7, graphite, 2.5);
    const contact = shade(parent, sign * 7, 4.5, 20, 30, 0.38, beltTop + 0.02);
    return { sign, thigh, shin, foot, arm, elbow, contact };
  });

  return (t: number) => {
    const phase = t * cadence + 0.7;
    const stride = Math.sin(phase);
    const armSwing = Math.cos(phase);
    const reach = thighLength + shinLength - 2 + stride * stride;
    pelvis.position.y = ankleHeight + reach + 3;
    for (const { sign, thigh, shin, foot, arm, elbow, contact } of limbs) {
      // The planted foot travels with the belt. Solve the two leg links back to the hip.
      const cycle = (phase + (sign < 0 ? pi : 0)) % tau;
      const z = (beltSpeed / cadence) * (pi / 2 - cycle + tau * go(cycle, pi, tau));
      const lift = 9 * Math.min(0, sign * stride) ** 2;
      const y = reach - lift;
      const knee = Math.acos(
        (y * y + z * z - thighLength ** 2 - shinLength ** 2) / (2 * thighLength * shinLength),
      );
      thigh.rotation.x =
        -Math.atan2(z, y) -
        Math.atan2(shinLength * Math.sin(knee), thighLength + shinLength * Math.cos(knee));
      shin.rotation.x = knee;
      foot.rotation.x = -thigh.rotation.x - shin.rotation.x;
      contact.position.z = z + 4.5;
      contact.scale.set(20 - lift, 30 - lift, 1);
      const step = sign * armSwing;
      arm.rotation.z = sign * (0.24 + 0.065 * Math.sin(t * 3.2));
      arm.rotation.x = step * 0.28;
      elbow.rotation.x = -0.5 - 0.23 * step;
    }
    torso.rotation.y = 0.06 * Math.sin(t * cadence);
    head.rotation.y = 0.48 * Math.sin(t * 1.7);
  };
}

function gantry({ model: parent, floor }: Machine, side: number) {
  box(parent, 0, 5.5, 1, 88, 11, 86, slate, 5);
  box(parent, 0, 11, 1, 73, 2, 84, graphite, 1);
  const treads = Array.from({ length: 8 }, () =>
    box(parent, 0, beltTop - 0.35, 0, 67, 0.7, 1.3, 0x607694, 0),
  );
  for (const sign of [-1, 1]) {
    box(parent, sign * 42, 11, 1, 5, 2, 80, yellow, 0);
    const post = node(parent, sign * 60, 0, 0);
    for (const end of [-1, 1]) {
      shade(floor, sign * 60, end * 33, 33, 28, 0.38);
      box(post, 0, 3, end * 33, 16, 6, 13, graphite, 0);
      rod(post, [0, 8, end * 26], [0, 44, 0], 2.65, steel);
    }
    box(post, 0, 9, 0, 15, 9, 83, steel, 0);
    box(post, 0, 82, 0, 10, 146, 11, slate, 0);
    box(post, 0, 85, 5.5, 5, 132, 1.6, aluminum, 0);
    box(post, 0, 20, 1, 15, 18, 16, safety);
    box(post, 0, 143, 0, 15, 21, 17, graphite, 0);
    box(post, 0, 149, 0, 16, 7, 18, safety, 0);
    rod(parent, [sign * 20, 133, 0], [sign * 15, 98, 0], 1.4, graphite);
    rod(parent, [sign * 15, 98, 0], [sign * 8, 80, 11.6], 1.6, 0xff762b);
  }
  box(parent, 0, 153, 0, 141, 12, 16, safety);
  for (let i = 0; i < 4; i++) {
    box(parent, side * (47 - i * 6), 153, 8.2, 3.7, 10, 0.9, graphite, 0).rotation.z = side * 0.48;
  }
  box(parent, 0, 150.25, 0, 25, 18, 22, slate);
  box(parent, 0, 148, 10.8, 14, 10, 3, graphite, 0);
  cyl(parent, 0, 138, 0, 4, 10, steel);
  box(parent, 0, 134, 0, 43, 4, 5, graphite, 0);
  cyl(parent, -side * 60, 160, 0, 6, 5, navy);
  cyl(parent, -side * 60, 167, 0, 4.3, 9, signal);

  const panel = node(parent, -side * 63, 77, 8);
  panel.rotation.set(-0.17, side * 0.32, 0);
  panel.scale.setScalar(0.68);
  box(panel, 0, 0, 0, 50, 34, 6, navy, 3);
  box(panel, 0, 0, 3, 45, 28, 1.4, 0x14293e);
  for (let i = 0; i < 4; i++) {
    box(panel, -13, 8 - i * 5, 4, 10 + (i % 2) * 6, 2, 0.5, i === 0 ? signal : 0x7cb3df, 0);
  }
  const waves = Array.from({ length: 8 }, (_, i) =>
    box(panel, i * 2.5, 1, 4, 1.6, 1, 0.6, signal, 0),
  );
  const walk = walkingRobot(parent);
  return (t: number) => {
    walk(t);
    for (let i = 0; i < treads.length; i++)
      treads[i]!.position.z = 40 - ((t * beltSpeed + i * 10) % 80);
    for (let i = 0; i < waves.length; i++)
      waves[i]!.scale.y = 3 + Math.abs(12 * Math.sin(i * 0.56 - t * 3.7));
  };
}

function cameraRig({ model: parent, floor }: Machine, side: number) {
  for (let i = 0; i < 3; i++) {
    const angle = (i * tau) / 3;
    const x = 25 * Math.sin(angle);
    const z = 25 * Math.cos(angle);
    rod(parent, [0, 52, 0], [x, 2, z], 2.2, navy);
    cyl(parent, x, 2.5, z, 4, 5, ink, 4, 10);
    shade(floor, x, z, 20, 17, 0.4);
  }
  cyl(parent, 0, 51, 0, 5, 16, steel);
  const head = node(parent, 0, 65, 0);
  box(head, 0, 0, 0, 46, 16, 15, aluminum, 4);
  box(head, 0, 0, 7, 43, 14, 4, ink);
  for (const sign of [-1, 1]) {
    const lens = node(head, sign * 14, 0, 9);
    lens.rotation.x = pi / 2;
    cyl(lens, 0, 1, 0, 6, 4, navy);
    cyl(lens, 0, 3, 0, 4, 1, 0x3f80ab);
    cyl(lens, 0, 4, 0, 2.3, 1, ink);
  }
  box(head, 0, 0, 9.5, 4, 3, 1, signal, 0);
  return (t: number) => {
    head.rotation.y = side * 0.42 * Math.sin(1.3 * t);
  };
}

function manipulator({ model: base, floor }: Machine, side: number, accent: number) {
  box(base, 0, 11, 0, 122, 21, 59, paper, 4);
  box(base, 0, 21, 0, 124, 4, 61, steel);
  box(base, 0, 8, 29, 104, 9, 2, slate, 1);
  for (let i = 0; i < 4; i++) box(base, side * (39 - i * 6), 8, 30, 2, 4, 1.3, signal);
  for (const sign of [-1, 1]) {
    box(base, sign * 53, 3.5, 2, 11, 7, 61, navy, 0);
    shade(floor, sign * 53, 2, 32, 92, 0.36);
  }
  shade(base, side * 31, -6, 61, 49, 0.36, 23.02);
  cyl(base, side * 31, 27.5, -6, 23, 9, graphite);
  cyl(base, side * 31, 35, -6, 20, 8, safety);
  const arm = node(base, side * 31, 41, -6);
  joint(arm, 0, 10, true);
  box(arm, 0, 26, 0, 16, 43, 16, safety, 5);
  box(arm, 0, 25, 8, 6, 24, 2, aluminum);
  const elbow = node(arm, 0, 51, 0);
  joint(elbow, 0, 11, true, slate);
  box(elbow, -side * 27, 0, 0, 43, 13, 14, safety, 4);
  box(elbow, -side * 23, 0, 7, 18, 3, 2, graphite);
  const hand = node(elbow, -side * 49, 0, 0);
  joint(hand, 0, 8, true, navy);
  cyl(hand, 0, -12, 0, 6, 15, steel);
  box(hand, 0, -20, 0, 23, 6, 8, navy);
  const left = box(hand, -8, -27, 0, 4, 13, 7, graphite);
  const right = box(hand, 8, -27, 0, 4, 13, 7, graphite);
  shade(base, -side * 36, 3, 52, 53, 0.36, 23.02);
  box(base, -side * 36, 25, 3, 35, 4, 35, graphite, 0);
  for (let i = 0; i < 3; i++)
    box(base, -side * 35, 28.5 + i * 3, 1, 25, 3, 25, i === 1 ? slate : accent, 0);

  return (t: number) => {
    const grip = 0.5 + 0.5 * Math.sin(t * 1.8);
    arm.rotation.z = side * (0.62 * grip - 0.27);
    elbow.rotation.z = -arm.rotation.z + side * (0.36 * grip - 0.18);
    hand.rotation.z = -elbow.rotation.z - arm.rotation.z;
    left.position.x = -(9 - 4 * grip);
    right.position.x = 9 - 4 * grip;
  };
}

function serverRack({ model: parent, floor }: Machine) {
  shade(floor, 0, 0, 87, 76, 0.36);
  box(parent, 0, 40, 0, 60, 80, 54, 0x51617d, 8);
  box(parent, 0, 42, -6, 63, 84, 44, 0xe2e8f1, 6);
  for (let i = 0; i < 5; i++) {
    const y = 11 + i * 14;
    box(parent, 0, y, 27, 50, 11, 3, ink, 0);
    box(parent, -12, y, 29, 19, 2, 2, 0xa8d1e8);
    box(parent, 17, y, 29, 4, 4, 2, i === 3 ? red : signal);
  }
  box(parent, 0, 87.5, 0, 21, 7, 21, navy, 0);
  box(parent, 0, 96, 0, 12, 10, 12, yellow);
}

function desk({ model: parent, floor }: Machine, accent: number) {
  for (const sign of [-1, 1]) {
    shade(floor, sign * 43, 0, 41, 81, 0.4);
    box(parent, sign * 43, 18, 0, 13, 26, 46, 0xa9bcc6, 4);
    box(parent, sign * 43, 4, 0, 17, 8, 52, accent, 0);
  }
  box(parent, 0, 33, 0, 120, 9, 58, paper, 4);
  box(parent, 0, 29, 0, 120, 3, 57, accent, 1);
  const top = 37.5;
  shade(parent, 1, -10, 37, 23, 0.36, top + 0.02);
  shade(parent, 0, 14, 56, 26, 0.36, top + 0.02);
  shade(parent, 42, 7, 25, 22, 0.36, top + 0.02);
  shade(parent, -41, 2, 36, 45, 0.36, top + 0.02);
  const display = node(parent, 1, top, -10);
  box(display, 0, 11, 0, 5, 20, 7, navy, 0);
  box(display, 0, 1, 0, 20, 2, 11, navy);
  box(display, 0, 24, 0, 56, 36, 6, 0x283954, 3);
  box(display, 0, 24, 3.1, 49, 29, 1, 0x16384d);
  for (let i = 0; i < 6; i++) {
    box(
      display,
      -18 + 3 * (i % 3),
      33 - i * 3.6,
      4,
      7 + (i % 3) * 6,
      1.6,
      1,
      i % 2 ? signal : 0x75bbfa,
    );
  }
  const bars = Array.from({ length: 4 }, (_, i) =>
    box(display, 6 + i * 4, 18 + i * 1.5, 4, 2.5, 5 + 3 * i, 1, signal),
  );
  box(parent, 0, top + 0.75, 14, 40, 1.5, 14, 0x60758c, 0);
  for (let i = 0; i < 3; i++) box(parent, -3, top + 2, 10 + i * 3.4, 30, 1, 1.6, paper);
  cyl(parent, 42, top + 6.5, 7, 6, 13, red);
  cyl(parent, 42, 50.7, 7, 4.9, 1, 0x57381c);
  ring(parent, 48, 45, 7, 3.4, 1.3, red, false);
  for (const [i, color] of [red, 0x94d849, yellow].entries()) {
    box(parent, -41, top + 1.5 + i * 3, 2, 19, 3, 29, color).rotation.y = i * 0.18;
  }
  return (t: number) => {
    for (let i = 0; i < bars.length; i++) {
      const bar = bars[i]!;
      bar.scale.y = 5 + 3 * i + 2 * Math.sin(2.8 * t + i);
      bar.position.y = 15.5 + bar.scale.y / 2;
    }
  };
}

function vineWall({ model: parent, floor }: Machine) {
  for (const sign of [-1, 1]) shade(floor, sign * 58, 6, 93, 52, 0.36);
  box(parent, 0, 56, -1, 171, 110, 9, navy, 4);
  box(parent, 0, 56, 4, 161, 103, 4, 0x23554c, 0);
  for (let i = -3; i <= 3; i++) box(parent, i * 21, 53, 7, 2, 102, 2, 0x56907a);
  for (let i = 0; i < 5; i++) box(parent, 0, 20 + i * 18, 7, 162, 2, 2, 0x62927d);
  box(parent, 0, 9.75, 6, 175, 19.5, 30, aluminum);
  box(parent, 0, 108, 4, 174, 9, 15, paper);
  box(parent, 0, 105, 12, 148, 4, 5, 0xe7ffa2, 0);
  for (const [i, count] of [6, 4, 5, 3, 6, 4, 7].entries()) {
    const x = (i - 3) * 21;
    rod(parent, [x, 105, 11], [x, 99 - (count - 1) * 12, 12], 1.3, 0x92d75e);
    for (let j = 0; j < count; j++) {
      const sign = (j + i) % 2 ? 1 : -1;
      const color = (j + 2 * i) % 3 === 0 ? 0xa5ce50 : sign > 0 ? 0x14965f : 0x3eb667;
      const leaf = orb(
        parent,
        x + sign * 5,
        97 - 12 * j,
        14 + 2 * Math.sin(i + j),
        7,
        12,
        4,
        color,
      );
      leaf.rotation.z = sign * 0.72;
    }
  }
}

function makeCrate(parent: T.Group, accent: number, side: number) {
  const site = node(parent, 0, 0, crateZ);
  site.visible = false;
  const chassis = node(site);
  chassis.rotation.y = side * 0.24;
  shade(chassis, 0, 1, 77, 56, 0.36);
  shade(chassis, 0, 1, 53, 35, 0.4);
  const cart = node(chassis);
  const lid = node(cart, 0, 25, -12);
  const handle = node(cart, 0, 30, 0);
  box(cart, 0, 6, 0, 42, 5, 26, navy);
  box(cart, 0, 8, 0, 38, 2, 22, graphite);
  for (const sign of [-1, 1]) {
    box(cart, 0, 16, sign * 11.5, 42, 18, 3, paper, 1.45);
    box(cart, sign * 19.5, 16, 0, 3, 18, 22, aluminum, 1.45);
    box(cart, sign * 20.9, 17, 0, 1.3, 4, 11, navy);
    for (const z of [-9, 9]) {
      cyl(cart, sign * 15, 3.5, z, 3.5, 5, ink, 3.5, 12).rotation.x = pi / 2;
      cyl(cart, sign * 15, 3.5, z * 1.3, 1.65, 0.7, steel, 1.65, 10).rotation.x = pi / 2;
    }
    box(cart, sign * 13, 16, 13, 5, 18, 1.5, accent);
    box(lid, sign * 13, 3, 12, 5, 6.2, 27.5, accent, 1);
    box(handle, sign * 6, 4, 0, 2.2, 9, 2.2, slate, 0);
  }
  box(lid, 0, 2.8, 12, 43, 5.6, 27, paper, 2.4);
  box(lid, 0, 0.65, 12, 42, 1.6, 26.7, navy);
  box(lid, 0, -0.1, 12, 36, 1.5, 21, slate);
  box(lid, 0, 0.25, 26, 9, 9, 2.6, graphite, 1.2);
  box(lid, 0, -0.7, 27.4, 5.6, 4.6, 1.6, yellow);
  box(handle, 0, 8, 0, 16, 4, 5, graphite, 1.9);

  const glint = geo("packing-glint", () => {
    const shape = new T.Shape();
    shape.moveTo(0, 1);
    shape.quadraticCurveTo(0.1, 0.14, 0.78, 0);
    shape.quadraticCurveTo(0.1, -0.14, 0, -1);
    shape.quadraticCurveTo(-0.1, -0.14, -0.78, 0);
    shape.quadraticCurveTo(-0.1, 0.14, 0, 1);
    return new T.ShapeGeometry(shape, 4);
  });
  const sparks = (
    [
      [-29, 33, 7, 0],
      [24, 43, 8, 0.04],
      [34, 25, 5, 0.09],
      [-16, 50, 4, 0.12],
    ] as const
  ).map(([x, height, radius, delay], i) => {
    const color = i % 2 ? yellow : accent;
    const shine = geo(
      "packing-shine:" + color,
      () => new T.MeshBasicMaterial({ color, toneMapped: false }),
    );
    const star = put(site, new T.Mesh(glint, shine));
    star.rotation.x = -tilt;
    return { star, x, height, radius, delay };
  });

  return (t: number, x: number, y: number, compression: number) => {
    site.visible = t > 0.03;
    if (t > 1.9) site.position.set(x, 0, y / depth);
    else site.position.set(0, 0, crateZ);
    const pop = go(t, 0.03, 0.32) + 0.12 * pulse(t, 0.19, 0.47, 0.13);
    const slam = pulse(t, 1.38, 1.57, 0.09);
    const hop = pulse(t, 1.49, 1.79, 0.15);
    const squash =
      0.12 * Math.min(1, compression) +
      0.19 * slam -
      0.09 * hop +
      0.06 * pulse(t, 1.74, 1.89, 0.075);
    site.scale.setScalar(pop);
    cart.scale.set(1 + 0.48 * squash, 1 - squash, 1 + 0.35 * squash);
    cart.rotation.z = 0.09 * hop - 0.035 * pulse(t, 1.72, 1.87, 0.075);
    const wheelDrop = 15 * cart.scale.x * Math.abs(Math.sin(cart.rotation.z));
    cart.position.y = Math.max(6 * hop, wheelDrop);
    lid.rotation.x =
      -1.98 * go(t, 0.14, 0.46) * (1 - go(t, 1.19, 1.45)) -
      0.22 * pulse(t, 0.32, 0.61, 0.14) -
      0.17 * pulse(t, 1.45, 1.61, 0.08);
    handle.visible = t > 1.53;
    handle.scale.y = go(t, 1.53, 1.74) + 0.21 * pulse(t, 1.62, 1.86, 0.12);
    for (const spark of sparks) {
      const f = clamp((t - 1.44 - spark.delay) / 0.33);
      spark.star.visible = f > 0 && f < 1;
      if (!spark.star.visible) continue;
      spark.star.position.set(spark.x * (0.75 + 0.34 * f), spark.height - 8 + 16 * f, 8);
      spark.star.scale.setScalar(spark.radius * pulse(f, 0, 1, 0.43));
      spark.star.rotation.z = (f - 0.45) * 0.83;
    }
  };
}

export function makeLab(parent: T.Group, team: Team, variant: number, side: number) {
  const items: Array<(elapsed: number) => number> = [];
  function machine(
    y: number,
    angle: number,
    size: number,
    width: number,
    length: number,
    offset = 0,
  ) {
    const x = side * (96 + offset);
    const z = y / depth;
    const root = node(parent, x, 0, z);
    root.rotation.y = -side * angle;
    root.scale.setScalar(size);
    const floor = node(parent, x, 0, z);
    floor.rotation.y = root.rotation.y;
    floor.scale.setScalar(size);
    shade(floor, 0, 2, width, length, 0.32);
    const start = items.length * 0.34;
    items.push((elapsed) => {
      const u = clamp((elapsed - start) / 0.84);
      root.visible = u < 1;
      floor.visible = u < 0.28;
      if (root.visible) {
        const dip = pulse(u, 0, 0.23, 0.105);
        const flight = go(u, 0.11, 0.82);
        const lift = Math.sin(pi * go(u, 0.11, 1));
        const drop = go(u, 0.78, 1);
        const scale = size * (1 - 0.82 * go(u, 0.1, 0.68)) * (1 - drop);
        root.position.set(
          x * (1 - flight),
          46 * lift + 30 * flight - 20 * drop,
          mix(z, crateZ, flight),
        );
        root.rotation.set(0, side * (0.83 * lift - angle), side * 0.28 * lift);
        root.scale.set(scale * (1 + 0.1 * dip), scale * (1 - 0.19 * dip + 0.1 * lift), scale);
        const fade = 1 - go(u, 0.11, 0.28);
        floor.scale.set(root.scale.x * fade, size, scale * fade);
      }
      return pulse(elapsed, start + 0.76, start + 0.96, 0.09);
    });
    return { model: root, floor };
  }

  let update: (t: number) => void;
  switch (variant) {
    case 0:
      update = gantry(machine(14, 0.4, 0.84, 211, 137), side);
      break;
    case 1: {
      const scan = cameraRig(machine(-28, 0.83, 0.94, 105, 64, 36), side);
      const display = desk(machine(18, 0.55, 0.83, 180, 104), team.hue);
      update = (t) => {
        scan(t);
        display(t);
      };
      break;
    }
    case 2:
      update = manipulator(machine(9, 0.5, 0.92, 195, 117), side, team.hue);
      serverRack(machine(-37, -0.52, 0.5, 113, 92, 47));
      break;
    default:
      vineWall(machine(-21, 0.36, 0.8, 205, 54));
      update = desk(machine(19, 0.39, 0.84, 180, 104), team.hue);
  }

  let crate: ReturnType<typeof makeCrate> | undefined;
  return {
    update,
    pack(elapsed: number, x: number, y: number) {
      let compression = 0;
      for (const packItem of items) compression += packItem(elapsed);
      crate ??= makeCrate(parent, team.hue, side);
      crate(elapsed, x, y, compression);
    },
  };
}
