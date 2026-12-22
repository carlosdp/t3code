import type * as T from "three";

import { box, cyl, navy, node, orb, paper, shade } from "./geometry";

const wood = 0xffcc88;
const brass = 0xffb229;
const steel = 0xa9b9ce;

/** The counter visitors stand behind. The camera is on the user's side, with the drawers. */
export function makeFrontDesk(parent: T.Object3D) {
  const desk = node(parent);
  shade(desk, 0, 50, 214, 74, 0.3);
  // Square, because rounded boxes always cast a shadow and this one would show past the card.
  box(desk, 0, 2, 46, 148, 4, 24, navy).castShadow = false;
  box(desk, 0, 18, 46, 156, 29, 28, paper).castShadow = false;
  for (const side of [-1, 1]) {
    const drawer = side * 37.5;
    box(desk, drawer, 18, 60.2, 68, 19, 1.2, 0xf1eadf).castShadow = false;
    box(desk, drawer, 21.5, 61.4, 15, 2.2, 1.4, steel).castShadow = false;
  }
  box(desk, 0, 35, 45, 170, 5, 38, wood).castShadow = false;
  desk.traverse((part) => {
    if (part === desk) return;
    part.updateMatrix();
    part.matrixAutoUpdate = false;
  });
  const bell = node(desk, 56, 37.5, 47);
  cyl(bell, 0, 1, 0, 8.6, 2, navy);
  orb(bell, 0, 3, 0, 7, 6.2, 7, brass);
  cyl(bell, 0, 10, 0, 1.5, 3, navy);
  return { desk, bell };
}
