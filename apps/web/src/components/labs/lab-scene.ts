import { depth, go, mix, node } from "@t3tools/space/geometry";
import { makeLab } from "@t3tools/space/lab";
import { makeScientist } from "@t3tools/space/scientist";
import { makeStage } from "@t3tools/space/space-stage";
import { teams } from "@t3tools/space/teams";
import { makeWorkstation } from "@t3tools/space/workstation";

export type LabSlot = {
  key: string;
  avatar: number;
  role: "row" | "hero";
  state: "working" | "attention" | "done" | "idle" | "ready";
  x: number;
  y: number;
  width: number;
  height: number;
};

type Spot = { x: number; y: number; scale: number };
type Group = ReturnType<typeof node>;
type Rig = { equipment: Group; lab: ReturnType<typeof makeLab> };
type ActorEntry = {
  actor: ReturnType<typeof makeScientist>;
  desk: ReturnType<typeof makeWorkstation> | undefined;
  key: string | undefined;
};
type SlotSnap = {
  present: boolean;
  state: LabSlot["state"];
  x: number;
  y: number;
  width: number;
  height: number;
};
type Walk = {
  lastFrame: number;
  elapsed: number;
  duration: number;
  from: Spot;
  previous: number;
  leaveDesk: boolean;
};

const MAX_POOL_PER_KEY = 4;
const MAX_POOL_SIZE = 48;
const SHRINK_DELAY_SECONDS = 2;
const IDLE_INTERVAL_MS = 32;

function setFeet(box: Pick<LabSlot, "x" | "y" | "width" | "height">, hero: boolean, out: Spot) {
  const { x, y, width, height } = box;
  const scale = hero ? Math.min(width / 131, height / 125) : Math.min(width / 194, height / 125);
  out.x = x + width * (hero ? 0.5 : 0.665);
  out.y = y + height * 0.5 + 32 * scale;
  out.scale = scale;
}

function copySpot(dst: Spot, src: Spot) {
  dst.x = src.x;
  dst.y = src.y;
  dst.scale = src.scale;
}

function emptySnap(): SlotSnap {
  return { present: false, state: "idle", x: 0, y: 0, width: 0, height: 0 };
}

function matchesSnap(snap: SlotSnap, slot: LabSlot | undefined) {
  if (!slot) return !snap.present;
  return (
    snap.present &&
    snap.state === slot.state &&
    snap.x === slot.x &&
    snap.y === slot.y &&
    snap.width === slot.width &&
    snap.height === slot.height
  );
}

function writeSnap(snap: SlotSnap, slot: LabSlot | undefined) {
  if (!slot) {
    snap.present = false;
    return;
  }
  snap.present = true;
  snap.state = slot.state;
  snap.x = slot.x;
  snap.y = slot.y;
  snap.width = slot.width;
  snap.height = slot.height;
}

function hashKey(key: string) {
  let seed = 2166136261;
  for (let i = 0; i < key.length; i++) seed = Math.imul(seed ^ key.charCodeAt(i), 16777619);
  return seed >>> 0;
}

function createPool<T>(maxTotal: number) {
  const buckets = new Map<number, T[]>();
  let size = 0;
  return {
    take(id: number, match?: (item: T) => boolean): T | undefined {
      const bucket = buckets.get(id);
      if (!bucket?.length) return undefined;
      let index = bucket.length - 1;
      if (match) {
        for (let i = index; i >= 0; i--) {
          if (match(bucket[i]!)) {
            index = i;
            break;
          }
        }
      }
      const item = index === bucket.length - 1 ? bucket.pop()! : bucket.splice(index, 1)[0]!;
      size--;
      if (!bucket.length) buckets.delete(id);
      return item;
    },
    put(id: number, item: T) {
      let bucket = buckets.get(id);
      if (bucket) {
        if (bucket.length >= MAX_POOL_PER_KEY) {
          bucket.shift();
          size--;
        }
        buckets.delete(id);
        buckets.set(id, bucket);
        bucket.push(item);
      } else {
        bucket = [item];
        buckets.set(id, bucket);
      }
      size++;
      if (size > maxTotal) {
        const oldest = buckets.entries().next().value;
        if (oldest) {
          oldest[1].shift();
          if (!oldest[1].length) buckets.delete(oldest[0]);
          size--;
        }
      }
    },
    clear() {
      buckets.clear();
      size = 0;
    },
  };
}

type Lab = {
  root: Group;
  rig: Rig | undefined;
  actorEntry: ActorEntry;
  seed: number;
  avatar: number;
  teamIndex: number;
  face: number;
  actorKey: number;
  state: LabSlot["state"];
  row: SlotSnap;
  hero: SlotSnap;
  nextRow: LabSlot | undefined;
  nextHero: LabSlot | undefined;
  role: LabSlot["role"] | null;
  fresh: boolean;
  poseReset: boolean;
  position: Spot;
  target: Spot;
  stride: number;
  walk: Walk | null;
};

function place(
  lab: Lab,
  now: number,
  reduced: boolean,
  acquireRig: (teamIndex: number, variant: number, root: Group) => Rig,
) {
  const row = lab.row.present ? lab.row : undefined;
  const hero = lab.hero.present ? lab.hero : undefined;
  if (row) {
    const rig = lab.rig ?? (lab.rig = acquireRig(lab.teamIndex, lab.seed & 3, lab.root));
    const scale = Math.min(row.width / 455, row.height / 248);
    rig.equipment.visible = true;
    rig.equipment.scale.setScalar(scale);
    rig.equipment.position.set(
      row.x + row.width * 0.21 + 96 * scale,
      0,
      (row.y + row.height * 0.5 + 35 * scale) / depth,
    );
  } else if (lab.rig) {
    lab.rig.equipment.visible = false;
  }

  const slot = hero ?? row;
  const changingDraft =
    hero && lab.role === "hero" && (lab.state === "ready") !== (hero.state === "ready");
  if (slot) {
    lab.state = slot.state;
    setFeet(slot, !!hero, lab.target);
  } else if (lab.role) {
    // The row scrolled out of view. Let its scientist recede at the divider.
    lab.target.x = lab.position.x - lab.position.scale * 90;
    lab.target.y = lab.position.y;
    lab.target.scale = 0.02;
  }
  if (lab.fresh && row) setFeet(row, false, lab.position);
  const target = lab.target;
  if (reduced) {
    lab.walk = null;
  } else if (changingDraft || ((lab.role === "hero") !== !!hero && (!lab.fresh || row))) {
    const distance = Math.hypot(target.x - lab.position.x, target.y - lab.position.y);
    const duration = Math.min(0.88, 0.28 + distance / 840);
    if (lab.walk) {
      copySpot(lab.walk.from, lab.position);
      lab.walk.lastFrame = now;
      lab.walk.elapsed = 0;
      lab.walk.duration = duration;
      lab.walk.previous = 0;
      lab.walk.leaveDesk = false;
    } else {
      lab.walk = {
        lastFrame: now,
        elapsed: 0,
        duration,
        from: { x: lab.position.x, y: lab.position.y, scale: lab.position.scale },
        previous: 0,
        leaveDesk: !changingDraft,
      };
    }
  }
  lab.role = hero ? "hero" : row ? "row" : null;
  lab.fresh = false;
  if (!lab.walk) copySpot(lab.position, target);
}

function animate(lab: Lab, now: number, reduced: boolean) {
  const { actorEntry, seed, row, hero, walk, state, position, target } = lab;
  const { actor } = actorEntry;
  const time = reduced ? 0 : now;
  if (row.present && lab.rig) lab.rig.lab.update(time + (seed % 317) / 17);
  let run = false;
  let facing = state === "ready" ? 0.055 : state === "attention" || state === "done" ? 0 : -0.45;
  let deskScale = state === "working" ? 1 : 0;
  if (walk) {
    // The first message can mount the whole timeline between two frames. Don't skip the walk.
    walk.elapsed += Math.min(now - walk.lastFrame, 0.05);
    walk.lastFrame = now;
    const p = walk.elapsed / walk.duration;
    const progress = go(p, 0.04, 0.98);
    // Opposite bends let agents pass each other. Integrate the curve incrementally so a
    // scroll or resize can move the destination without teleporting a running scientist.
    const advance = progress - walk.previous;
    const step = walk.previous === 1 ? 1 : advance / (1 - walk.previous);
    const vx = target.x - walk.from.x;
    const vy = target.y - walk.from.y;
    // A new hire starts beside the paper. Walk straight left to clear it as it expands.
    const bend =
      hero.present && vx < 0
        ? 0
        : 4 * advance * (1 - progress) * Math.min(0.23, 44 / Math.hypot(vx, vy));
    const dx = (target.x - position.x) * step + vy * bend;
    const dy = (target.y - position.y) * step - vx * bend;
    const scale = mix(walk.from.scale, target.scale, go(p, 0.08, 0.94));
    position.x += dx;
    position.y += dy;
    lab.stride += Math.min(
      Math.hypot(dx, dy) / (actor.size * scale),
      advance * walk.duration * 550,
    );
    position.scale = scale;
    walk.previous = progress;
    run = p < 0.93;
    if (run) {
      const angle = Math.atan2(vx, vy / depth);
      facing =
        Math.sign(angle || (hero.present ? 1 : -1)) *
        Math.max(0.55, Math.min(2.24, Math.abs(angle)));
    }
    deskScale *= (walk.leaveDesk ? go(p, 0.17, 0) : 0) + go(p, 0.89, 1.09);
    if (p >= 1.09) {
      copySpot(position, target);
      lab.walk = null;
    }
  }
  actor.site.position.set(position.x, 0, position.y / depth);
  actor.site.scale.setScalar(position.scale);
  actor.pose(time, run ? "run" : state, facing, seed, lab.poseReset || reduced, lab.stride);
  lab.poseReset = false;
  if (deskScale > 0.001) {
    let desk = actorEntry.desk;
    if (!desk) {
      desk = makeWorkstation(lab.root, teams[lab.teamIndex]!, lab.face);
      desk.rotation.y = -0.45;
      actorEntry.desk = desk;
    } else if (desk.parent !== lab.root) {
      lab.root.add(desk);
    }
    desk.visible = true;
    const anchor = walk && run ? walk.from : position;
    desk.position.set(anchor.x, 0, anchor.y / depth);
    desk.scale.setScalar(anchor.scale * actor.size * deskScale);
  } else if (actorEntry.desk) {
    actorEntry.desk.visible = false;
  }
}

export function createLabScene(canvas: HTMLCanvasElement) {
  const doc = canvas.ownerDocument;
  const view = doc.defaultView!;
  const stage = makeStage(canvas);
  const labs = new Map<string, Lab>();
  const actorPool = createPool<ActorEntry>(MAX_POOL_SIZE);
  const rigPool = createPool<Rig>(MAX_POOL_SIZE);
  const pending: LabSlot[] = [];
  let width = 0;
  let height = 0;
  let dpr = 0;
  let staticRight = 0;
  let walkRight = 0;
  let shrinkAt = 0;
  let reduced = false;
  let dirty = false;
  let hasDrawnContent = false;
  let disposed = false;
  let frame = 0;
  let timer = 0;

  function acquireRig(teamIndex: number, variant: number, root: Group): Rig {
    const cached = rigPool.take(teamIndex * 4 + variant);
    if (cached) {
      root.add(cached.equipment);
      return cached;
    }
    const equipment = node(root);
    return { equipment, lab: makeLab(equipment, teams[teamIndex]!, variant, -1) };
  }

  function createLab(slot: LabSlot): Lab {
    const seed = hashKey(slot.key);
    const rawTeam = Math.floor(slot.avatar / 6);
    const teamIndex = rawTeam >= 0 && rawTeam < teams.length ? rawTeam : 0;
    const face = slot.avatar % 6;
    const actorKey = teamIndex * 6 + (Math.abs(Math.trunc(face)) % 6 || 0);
    const root = node(stage.world);
    // Prefer the previous entry for this key so a briefly dropped row keeps its pose continuity.
    const cached = actorPool.take(actorKey, (entry) => entry.key === slot.key);
    let actorEntry: ActorEntry;
    let poseReset: boolean;
    if (cached) {
      poseReset = cached.key !== slot.key;
      cached.key = slot.key;
      root.add(cached.actor.site);
      actorEntry = cached;
    } else {
      actorEntry = {
        actor: makeScientist(root, teams[teamIndex]!, face, true),
        desk: undefined,
        key: slot.key,
      };
      poseReset = true;
    }
    const position: Spot = { x: 0, y: 0, scale: 0 };
    setFeet(slot, slot.role === "hero", position);
    return {
      root,
      rig: undefined,
      actorEntry,
      seed,
      avatar: slot.avatar,
      teamIndex,
      face,
      actorKey,
      state: slot.state,
      row: emptySnap(),
      hero: emptySnap(),
      nextRow: undefined,
      nextHero: undefined,
      role: "row",
      fresh: true,
      poseReset,
      position,
      target: { x: position.x, y: position.y, scale: position.scale },
      stride: 0,
      walk: null,
    };
  }

  function releaseLab(key: string, lab: Lab, forgetOwner: boolean) {
    labs.delete(key);
    lab.root.removeFromParent();
    lab.root.clear();
    if (lab.rig) rigPool.put(lab.teamIndex * 4 + (lab.seed & 3), lab.rig);
    if (lab.actorEntry.desk) lab.actorEntry.desk.visible = false;
    if (forgetOwner || lab.poseReset) lab.actorEntry.key = undefined;
    actorPool.put(lab.actorKey, lab.actorEntry);
  }

  function applySize(now: number, moving: boolean) {
    const vw = Math.max(0, view.innerWidth);
    const h = Math.max(0, view.innerHeight);
    const nextDpr = Math.min(view.devicePixelRatio || 1, 2);
    const right = moving && walkRight > staticRight ? walkRight : staticRight;
    // Row and hero slots hug the sidebar. Keep the rest of the window out of the MSAA buffer,
    // and delay shrinking so brief gaps or walks during thread switches avoid reallocating it.
    const targetW = Math.min(vw, Math.ceil((right + 42) / 128) * 128);
    if (targetW >= width) shrinkAt = 0;
    else if (!shrinkAt) shrinkAt = now + SHRINK_DELAY_SECONDS;
    const shouldShrink = targetW < width && !moving && now >= shrinkAt;
    const w = targetW > width || width > vw || shouldShrink ? targetW : width;
    if (w === width && h === height && nextDpr === dpr) return false;
    if (w <= targetW) shrinkAt = 0;
    width = w;
    height = h;
    dpr = nextDpr;
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    if (w === 0 || h === 0) return false;
    const distance = h / (2 * depth) + 500;
    stage.camera.position.setLength(distance);
    stage.camera.far = distance * 2;
    stage.world.position.set(-w / 2, 0, -h / (2 * depth));
    stage.resize(w, h, 1);
    return true;
  }

  function stop() {
    if (timer) {
      view.clearTimeout(timer);
      timer = 0;
    }
    if (frame) {
      view.cancelAnimationFrame(frame);
      frame = 0;
    }
  }

  function onFrame() {
    frame = 0;
    draw();
  }

  function schedule() {
    timer = 0;
    if (!frame && !disposed && !doc.hidden) frame = view.requestAnimationFrame(onFrame);
  }

  function draw(now = view.performance.now() / 1000) {
    stop();
    if (disposed || doc.hidden) return;
    if (!labs.size && !hasDrawnContent) {
      dirty = false;
      return;
    }
    const startMs = now * 1000;
    let moving = false;
    for (const [key, lab] of labs) {
      animate(lab, now, reduced);
      if (lab.walk) moving = true;
      else if (!lab.hero.present && !lab.row.present) {
        releaseLab(key, lab, false);
      }
    }
    if (labs.size > 0 || width > 0) {
      if (!moving && (shrinkAt > 0 || walkRight > staticRight)) {
        walkRight = 0;
        applySize(now, false);
      } else if (width === 0 || height === 0) {
        applySize(now, moving);
      }
    }
    if (width <= 0 || height <= 0) {
      dirty = labs.size > 0 || hasDrawnContent;
      return;
    }
    dirty = false;
    hasDrawnContent = labs.size > 0;
    stage.draw();
    if (reduced || !labs.size) return;
    if (moving) schedule();
    else {
      const elapsed = view.performance.now() - startMs;
      timer = view.setTimeout(schedule, Math.max(0, IDLE_INTERVAL_MS - elapsed));
    }
  }

  function update(slots: readonly LabSlot[], reduceMotion: boolean) {
    if (disposed) return;
    const now = view.performance.now() / 1000;
    const motionChanged = reduceMotion !== reduced;
    let changed = motionChanged;
    reduced = reduceMotion;
    pending.length = 0;
    let right = 0;
    let hasHero = false;
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]!;
      if (slot.width <= 0 || slot.height <= 0) continue;
      if (slot.role === "hero") hasHero = true;
      right = Math.max(right, slot.x + slot.width);
      const lab = labs.get(slot.key);
      if (lab && lab.avatar === slot.avatar) {
        if (slot.role === "row") lab.nextRow = slot;
        else lab.nextHero = slot;
      } else {
        if (lab) {
          releaseLab(slot.key, lab, true);
          changed = true;
        }
        pending.push(slot);
      }
    }
    let nextStaticRight = right;
    let nextWalkRight = 0;
    let hasWalk = false;
    const includeBounds = (lab: Lab) => {
      if (lab.hero.present) {
        nextStaticRight = Math.max(nextStaticRight, lab.target.x + lab.target.scale * 106);
      }
      if (lab.walk) {
        hasWalk = true;
        nextWalkRight = Math.max(nextWalkRight, lab.walk.from.x + lab.walk.from.scale * 106);
      }
    };
    // Release exiting labs before acquiring new ones so same-frame scroll swaps reuse pooled rigs.
    for (const [key, lab] of labs) {
      const nextRow = lab.nextRow;
      const nextHero = lab.nextHero;
      lab.nextRow = undefined;
      lab.nextHero = undefined;
      if (!nextRow && !nextHero && (reduced || !hasHero || (lab.role !== "hero" && !lab.walk))) {
        releaseLab(key, lab, false);
        changed = true;
        continue;
      }
      if (!matchesSnap(lab.row, nextRow) || !matchesSnap(lab.hero, nextHero) || motionChanged) {
        writeSnap(lab.row, nextRow);
        writeSnap(lab.hero, nextHero);
        place(lab, now, reduced, acquireRig);
        changed = true;
      }
      includeBounds(lab);
    }
    if (pending.length) {
      changed = true;
      for (let i = 0; i < pending.length; i++) {
        const slot = pending[i]!;
        let lab = labs.get(slot.key);
        if (!lab || lab.avatar !== slot.avatar) {
          if (lab) releaseLab(slot.key, lab, true);
          lab = createLab(slot);
          labs.set(slot.key, lab);
        }
        if (slot.role === "row") lab.nextRow = slot;
        else lab.nextHero = slot;
      }
      for (let i = 0; i < pending.length; i++) {
        const lab = labs.get(pending[i]!.key);
        if (!lab?.fresh) continue;
        writeSnap(lab.row, lab.nextRow);
        writeSnap(lab.hero, lab.nextHero);
        lab.nextRow = undefined;
        lab.nextHero = undefined;
        place(lab, now, reduced, acquireRig);
        includeBounds(lab);
      }
      pending.length = 0;
    }
    staticRight = nextStaticRight;
    walkRight = nextWalkRight;
    const resized = labs.size > 0 || width > 0 ? applySize(now, hasWalk) : false;
    if (changed || resized) dirty = labs.size > 0 || hasDrawnContent;
    if (doc.hidden) {
      stop();
      return;
    }
    if (dirty && (labs.size > 0 || hasDrawnContent)) {
      draw(now);
    } else if (!reduced && labs.size > 0 && width > 0 && height > 0 && !frame && !timer) {
      if (hasWalk) schedule();
      else timer = view.setTimeout(schedule, IDLE_INTERVAL_MS);
    }
  }

  function onVisibility() {
    if (doc.hidden) stop();
    else if (dirty || (!reduced && labs.size > 0 && !frame && !timer)) draw();
  }

  function onContextRestored() {
    dirty = labs.size > 0 || hasDrawnContent;
    if (!doc.hidden && dirty) draw();
  }

  doc.addEventListener("visibilitychange", onVisibility);
  canvas.addEventListener("webglcontextrestored", onContextRestored);
  return {
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      doc.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      for (const lab of labs.values()) {
        lab.root.removeFromParent();
        lab.root.clear();
      }
      labs.clear();
      pending.length = 0;
      actorPool.clear();
      rigPool.clear();
      stage.dispose();
    },
  };
}
