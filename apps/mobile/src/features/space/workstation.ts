import type * as T from "three";

import { box, cyl, ink, navy, node, orb, paper, pi, rod, shade, type Team } from "./geometry";

const steel = 0xa9b9ce;
const orange = 0xff653e;
const yellow = 0xffb229;
const mint = 0x5bffca;
const tops = [0xffcc88, paper, 0x84dcd3, navy, 0xffdfad, paper];

function monitor(desk: T.Group, x: number, width: number, casing: number, badge: number) {
  box(desk, x, 27, 35.5, 5, 6, 3, navy);
  const screen = node(desk, x, 35, 37);
  screen.rotation.set(0.24, x * 0.025, 0, "YXZ");
  box(screen, 0, 0, 0, width, 15, 4, casing);
  box(screen, 0, 0, -2, width - 3, 12, 1, 0x14344e).castShadow = false;
  box(screen, width * 0.1, 2, -2.6, width * 0.53, 2, 0.6, mint).castShadow = false;
  box(screen, width * 0.2, -2, -2.6, width * 0.33, 2, 0.6, 0x68c3ff);
  box(screen, 0, 0, 2, 5, 5, 1, badge).rotation.z = pi / 4;
}

function foot(desk: T.Group, x: number, width: number, color: number) {
  shade(desk, x, 30, width + 15, 42, 0.4);
  box(desk, x, 1.5, 30, width, 3, 26, color);
}

export function makeWorkstation(parent: T.Group, team: Team, seed: number) {
  const desk = node(parent);
  const style = Math.abs(Math.trunc(seed)) % tops.length;
  box(desk, 0, 22, 30, 60, 4, 30, tops[style]!);
  box(desk, 0, 24.5, 24, 30, 1, 10, ink).castShadow = false;
  box(desk, 0, 25.3, 22, 22, 0.7, 2.4, steel).castShadow = false;
  box(desk, 0, 25.3, 26, 26, 0.7, 2.4, paper).castShadow = false;

  switch (style) {
    case 0: {
      // Splayed trestles and a little succulent.
      for (const side of [-1, 1]) {
        foot(desk, side * 24, 7, navy);
        box(desk, side * 21, 11.5, 30, 5, 19, 20, team.hue).rotation.z = side * 0.32;
      }
      monitor(desk, -4, 31, navy, paper);
      cyl(desk, 22, 27.5, 34, 5.5, 7, orange, 4);
      orb(desk, 19.5, 33, 34, 2.9, 5, 3, 0x129961).rotation.z = 0.72;
      orb(desk, 24, 34, 34, 2.6, 5, 3, 0x8fd345).rotation.z = -0.51;
      break;
    }
    case 1: {
      // Dual displays on a single pedestal.
      foot(desk, 0, 36, team.hue);
      box(desk, 0, 11.5, 30, 16, 17, 15, steel);
      monitor(desk, -13, 19, navy, mint);
      monitor(desk, 7, 19, navy, yellow);
      cyl(desk, 24, 29, 31, 4.5, 10, orange);
      cyl(desk, 24, 34, 31, 3.5, 0.6, 0x5f2f25, 3.5, 10);
      break;
    }
    case 2: {
      // Wet bench with a sample flask and a squat lab terminal.
      for (const x of [-22, 22]) {
        foot(desk, x, 11, navy);
        box(desk, x, 11.5, 30, 8, 17, 23, paper);
      }
      box(desk, 5, 33, 38, 28, 18, 12, team.hue, 3);
      box(desk, 5, 33, 32, 22, 12, 1, 0x16374c).castShadow = false;
      box(desk, 5, 33, 31.5, 14, 3, 1, mint);
      for (const y of [31, 35]) box(desk, 5, y, 44, 15, 1.6, 1, navy);
      cyl(desk, -20, 28, 34, 2.5, 8, 0x9155ef, 6.5);
      cyl(desk, -20, 34, 34, 2.5, 4, paper);
      cyl(desk, -20, 37, 34, 3.5, 2, orange);
      break;
    }
    case 3: {
      // Electronics bench with an angled work light.
      for (const x of [-22, 22]) {
        foot(desk, x, 9, ink);
        box(desk, x, 11.5, 30, 6, 17, 10, yellow);
      }
      monitor(desk, -5, 30, team.hue, paper);
      cyl(desk, 23, 25, 36, 5, 2, yellow);
      rod(desk, [23, 26, 36], [23, 43, 36], 1.5, ink);
      rod(desk, [23, 43, 36], [17, 41, 32], 1.5, ink);
      cyl(desk, 17, 40, 32, 3, 6, yellow, 6).rotation.z = -0.48;
      break;
    }
    case 4: {
      // Archive desk with a drawer unit and stacked notebooks.
      foot(desk, -19, 17, navy);
      box(desk, -19, 11.5, 30, 16, 17, 24, team.hue);
      for (const y of [8, 15]) box(desk, -19, y, 42, 8, 2, 1, paper);
      foot(desk, 23, 7, navy);
      box(desk, 23, 11.5, 30, 4, 17, 20, steel);
      monitor(desk, 5, 30, navy, yellow);
      box(desk, -22.5, 25.5, 34, 13, 3, 17, 0x4d6feb);
      box(desk, -22.5, 28.5, 34, 12, 3, 16, orange).rotation.y = 0.19;
      box(desk, -22.5, 31.5, 34, 12, 3, 15, yellow).rotation.y = -0.1;
      break;
    }
    default: {
      // Instrument console with a rack of sample tubes.
      foot(desk, 0, 49, navy);
      box(desk, 0, 11.5, 30, 44, 17, 21, team.hue);
      box(desk, 0, 12, 40.5, 35, 7, 1, ink);
      box(desk, 10, 12, 41, 8, 2, 1, mint);
      const panel = node(desk, -6, 30, 37);
      panel.rotation.x = 0.55;
      box(panel, 0, 0, 0, 35, 13, 5, navy);
      box(panel, 0, 0, -2.5, 31, 10, 1, ink).castShadow = false;
      box(panel, 5, 1, -3, 14, 3, 1, mint);
      box(panel, -9, 1, -3, 5, 3, 1, yellow);
      box(panel, 0, 1, 2.5, 18, 3, 1, steel).castShadow = false;
      box(desk, 22, 26, 34, 12, 4, 12, navy);
      cyl(desk, 19, 32, 34, 2, 8, 0x18bdeb, 2, 10);
      cyl(desk, 25, 34, 34, 2, 12, 0xf75384, 2, 10);
    }
  }
  desk.traverse((part) => {
    if (part === desk) return;
    part.updateMatrix();
    part.matrixAutoUpdate = false;
  });
  return desk;
}
