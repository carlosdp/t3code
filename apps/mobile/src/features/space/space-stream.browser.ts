import { depth, go, mix, node, type Team } from "./geometry";
import { makeLab } from "./lab";
import { makeScientist } from "./scientist";
import { makeWorkstation } from "./workstation";
import { makeStage } from "./space-stage";
import portraits from "./lead-portraits.webp?inline";
import type { SpaceAgent, SpaceFocusLayout, SpaceRoom, SpaceSnapshot } from "./space-document";

import { teams } from "./teams";
const labVariants = 4;
const pitch = 402;
const rowGap = 84;
const plateScaleAt = (zoom: number) => Math.max(1, 0.78 / zoom);
const plateWidthAt = (ratio: number) => Math.min(292, 354 / ratio);
const maxActorPool = 320;
const maxLabPool = 36;
const maxPersonDomPool = 320;
const maxRingDomPool = 36;

function post(event: object) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- The native WebView bridge takes one string.
  window.ReactNativeWebView.postMessage(JSON.stringify(event));
}

type Position = { x: number; y: number };
type Bay = Position & {
  room: SpaceRoom;
  tint: number;
  index: number;
  height: number;
  plateHeight: number;
  extraGap: number;
  baseX: number;
  baseY: number;
  seenStamp: number;
  departure?: { start: number; removed: boolean };
};
type Visit = { target: string; start: number };
type Scientist = ReturnType<typeof makeScientist>;
type Lab = ReturnType<typeof makeLab>;
type Group3D = ReturnType<typeof node>;
type Pose = Parameters<Scientist["pose"]>[1];

type PooledActor = {
  actor: Scientist;
  desk: Group3D;
  poolKey: number;
};
type PooledLab = {
  equipment: Group3D;
  lab: Lab;
  poolKey: number;
  dense: boolean;
};
type PersonDom = {
  target: HTMLButtonElement;
  bubble: HTMLSpanElement;
  teamIdx: number;
  className: string;
  inert: boolean;
  label: string;
  style: string;
  message: string;
  tx: number;
  ty: number;
  scale: number;
  dx: number;
  dy: number;
};
type RingDom = {
  ring: HTMLButtonElement;
  plate: HTMLDivElement;
  icon: HTMLImageElement;
  iconSource?: string;
  title: HTMLSpanElement;
  extra: number;
  teamIdx: number;
  ringHeight: number;
  ringX: number;
  ringY: number;
  ringScale: number;
  plateScale: number;
  plateWidth: number;
  inert: boolean;
  hidden: boolean;
  ariaLabel: string;
  titleText: string;
};
type MountedPerson = {
  actorPool: PooledActor;
  size: number;
  identity: number;
  dom: PersonDom;
  ox: number;
  oy: number;
  x: number;
  y: number;
  baseMessage: string;
  baseStyle: string;
  sleep: number;
  posed: boolean;
  needsReset: boolean;
  visible3d: boolean;
};
type MountedModel = {
  bay: Bay;
  root: Group3D;
  labPool: PooledLab;
  ringDom: RingDom;
  people: MountedPerson[];
  packed: boolean;
  dirty: boolean;
  labPosed: boolean;
  labVisible3d: boolean;
};

// The outer rows follow the shorter chords of the floor ring. Overflow gets another
// ring belonging to the same thread rather than stretching one into a corridor.
const firstCapacity = 11;
const overflowCapacity = 12;
const ringStep = 252;
function overflow(count: number) {
  return Math.ceil(Math.max(0, count - firstCapacity) / overflowCapacity);
}
function spacing(count: number) {
  if (count <= 2) return 164;
  if (count <= 6) return 226;
  return 294 + ringStep * overflow(count);
}
function berthOffset(side: number, total: number, height: number, index: number, out: Position) {
  const top = -height / 2;
  if (index === 0) {
    out.x = side * (total === 1 ? 54 : 16);
    out.y = top + (total > 2 ? 81 : 96);
    return;
  }
  if (index === 1) {
    out.x = side * (total > 2 ? 100 : 113);
    out.y = top + 85;
    return;
  }
  if (index < firstCapacity) {
    const remaining = Math.min(total, firstCapacity) - 2;
    const middle = remaining <= 4 ? remaining : Math.ceil(remaining / 2);
    const front = index >= 2 + middle;
    const column = front ? index - 2 - middle : index - 2;
    const count = front ? remaining - middle : middle;
    const x =
      (column - (count - 1) / 2) * Math.min(86, (front ? 204 : 264) / Math.max(1, count - 1));
    out.x = side * x;
    out.y = top + (front ? 229 : 161) - (Math.abs(x) / 132) ** 2 * 9;
    return;
  }
  const relative = index - firstCapacity;
  const ring = Math.floor(relative / overflowCapacity);
  const slot = relative % overflowCapacity;
  const count = Math.min(overflowCapacity, total - firstCapacity - ring * overflowCapacity);
  const row = Math.floor(slot / 4);
  const columns = Math.min(4, count - row * 4);
  const rows = Math.ceil(count / 4);
  out.x = side * ((slot % 4) - (columns - 1) / 2) * (row === 1 ? 80 : 64);
  out.y = top + ringStep * (ring + 1) + 153 + (row - (rows - 1) / 2) * 63;
}

function setTeamVars(el: HTMLElement, team: Team) {
  el.style.setProperty("--color", team.mid);
  el.style.setProperty("--wash", team.wash);
}

type Edge = keyof SpaceSnapshot["guideLabels"];

function makeGuide(bay: Bay, focus: (bay: Bay) => void, chevron: HTMLTemplateElement) {
  const button = document.createElement("button");
  button.className = "guide";
  const team = teams[bay.tint]!;
  setTeamVars(button, team);
  button.style.color = team.ink;
  const face = document.createElement("span");
  // Same portraits as notifications, packed in avatar order (six faces by four coats).
  const avatar = bay.room.avatar;
  face.style.backgroundPosition =
    (avatar % 6) * 20 + "% " + (Math.floor(avatar / 6) * 100) / 3 + "%";
  face.append(chevron.content.cloneNode(true));
  button.append(face);
  const arrow = button.querySelector("g")!;
  button.onclick = () => {
    if (!bay.departure) focus(bay);
  };
  return { bay, button, arrow, angle: NaN };
}

function makeEdge(edge: Edge, guideFor: (bay: Bay) => ReturnType<typeof makeGuide>) {
  const horizontal = edge === "top" || edge === "bottom";
  const rail = document.createElement("div");
  rail.className = "guides " + edge;
  rail.hidden = true;
  document.body.append(rail);
  let items: ReturnType<typeof makeGuide>[] = [];
  let start = 0,
    cross = 0,
    length = 0,
    step = 0,
    pan = 0;
  let originX = 0,
    originY = 0,
    zoom = 1;

  function point() {
    rail.classList.toggle("more-before", pan > 0.5);
    rail.classList.toggle("more-after", pan + length < items.length * step - 0.5);
    // Even a long edge only needs to rotate the chevrons inside its scroll window.
    const first = Math.max(0, Math.floor(pan / step) - 1);
    const end = Math.min(items.length, Math.ceil((pan + length) / step) + 1);
    for (let i = first; i < end; i++) {
      const item = items[i]!;
      const at = start + (i + 0.5) * step - pan;
      const dx = originX + item.bay.baseX * zoom - (horizontal ? at : cross);
      const dy = originY + item.bay.baseY * zoom - (horizontal ? cross : at);
      const angle = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
      if (item.angle !== angle) {
        item.angle = angle;
        item.arrow.setAttribute("transform", "rotate(" + angle + " 28 28)");
      }
    }
  }
  rail.onscroll = () => {
    pan = horizontal ? rail.scrollLeft : rail.scrollTop;
    point();
  };
  return {
    set(targets: Bay[], label: string) {
      const next = targets.map((bay) => {
        const guide = guideFor(bay);
        const name = label + ", " + bay.room.title;
        if (guide.button.ariaLabel !== name) guide.button.ariaLabel = name;
        return guide;
      });
      if (items.length === next.length && items.every((item, i) => item === next[i])) return;
      items = next;
      rail.hidden = !items.length;
      rail.replaceChildren(...items.map((item) => item.button));
    },
    place(from: number, to: number, fixed: number, x: number, y: number, scale: number) {
      if (!items.length) return;
      originX = x;
      originY = y;
      zoom = scale;
      const available = Math.max(46, to - from);
      // Snap to whole portraits so every resting tap target is usable.
      const slots = Math.min(items.length, Math.floor(available / 46));
      const nextStep = Math.min(56, Math.floor(available / slots));
      if (step !== nextStep) {
        step = nextStep;
        rail.style.setProperty("--step", step + "px");
      }
      const size = items.length * step;
      const nextLength = slots * step;
      // Centre a short row on its labs. A crowded edge scrolls independently of the floor.
      const project = ({ bay }: (typeof items)[number]) =>
        Math.max(from, Math.min(to, horizontal ? x + bay.baseX * scale : y + bay.baseY * scale));
      const anchor = (project(items[0]!) + project(items[items.length - 1]!)) / 2;
      const nextStart = Math.round(
        Math.max(from, Math.min(to - nextLength, anchor - nextLength / 2)),
      );
      if (length !== nextLength) {
        length = nextLength;
        rail.style[horizontal ? "width" : "height"] = length + "px";
      }
      pan = Math.min(pan, size - length);
      if (start !== nextStart || cross !== fixed) {
        start = nextStart;
        cross = fixed;
        const tx = horizontal ? start : cross - 30;
        const ty = horizontal ? cross - 30 : start;
        rail.style.transform = "translate(" + tx + "px," + ty + "px)";
      }
      point();
    },
  };
}

function makeScene() {
  const entropy = (Math.random() * 0x100000000) >>> 0;
  function identity(key: string) {
    let seed = entropy;
    for (let i = 0; i < key.length; i++) seed = Math.imul(seed ^ key.charCodeAt(i), 16777619);
    return seed >>> 0;
  }
  const canvas = document.querySelector("canvas")!;
  const scroll = document.getElementById("scroll")!;
  const peopleLayer = document.getElementById("people")!;
  const floor = document.getElementById("floor")!;
  const grid = document.getElementById("grid")!;
  const zoomButton = document.querySelector<HTMLButtonElement>("#zoom")!;
  const empty = document.createElement("div");
  empty.style.cssText =
    "position:absolute;inset:0;display:grid;place-items:center;font-size:16px;font-weight:550;color:#5c687d;text-align:center;padding:36px;pointer-events:none";
  floor.append(empty);
  const stage = makeStage(canvas);
  const labs = node(stage.world);
  const visits = new Map<string, Visit>();
  const bays = new Map<string, Bay>();
  const departing = new Set<string>();
  const seen = new Map<string, string>();
  const models = new Map<string, MountedModel>();
  const roomMap = new Map<string, SpaceRoom>();
  let icons = new Map<string, string>();
  const agentRefs = new Map<string, { bay: Bay; index: number }>();
  const ringToBay = new WeakMap<HTMLButtonElement, Bay>();
  const personToKey = new WeakMap<HTMLButtonElement, string>();

  const actorPools: PooledActor[][] = Array.from({ length: teams.length * 6 * 2 }, () => []);
  const labPools: PooledLab[][] = Array.from({ length: teams.length * labVariants * 2 }, () => []);
  const personDomPool: PersonDom[] = [];
  const ringDomPool: RingDom[] = [];
  let pooledActorCount = 0;
  let pooledLabCount = 0;
  const scratchPos: Position = { x: 0, y: 0 };
  const visibleBays: Bay[] = [];
  let summaries = new Map<string, string>();
  const exposed: string[] = [];
  const smallTasks: string[] = [];
  let announced: string[] = [];
  const visitingBays = new Set<Bay>();

  let snapshot: SpaceSnapshot;
  let width = 0,
    height = 0,
    insetLeft = 0,
    insetRight = 0,
    usableWidth = 0,
    padX = 0,
    padY = 0,
    drawLeft = NaN,
    drawTop = NaN,
    closeScale = 1,
    gridScale = 1,
    scale = 1,
    overview = false,
    center = 0,
    left = 0,
    serial = 0;
  let columns = 1;
  let colBays: Bay[][] = [];
  let mapHeight = 0;
  let topOffset = 0;
  let gridScaleDrawn = 0,
    gridX = NaN,
    gridY = NaN;
  let layoutBuilt = false,
    rendered = false,
    layoutDirty = true,
    materializeBeforeRebuild = false,
    settling = false,
    agentRefsDirty = true;
  let lastBoardWidth = -1,
    lastFloorHeight = -1,
    lastOverview: boolean | undefined,
    lastZoomLabel = "",
    lastZoomTop = NaN,
    lastZoomHidden = true,
    lastEmptyTitle = "";
  let frame = 0,
    last = 0,
    lastAnim = -1,
    animTime = 0,
    renderStamp = 0;
  const seconds = () => performance.now() / 1000;

  const bayX = (bay: Bay) => (settling ? bay.x : bay.baseX);
  const bayY = (bay: Bay) => (settling ? bay.y : bay.baseY + topOffset);

  let measuredWidth = 0;
  function measurePlates() {
    // Reserve the tightest wrap up front so pinching never moves labs between columns.
    const ratio = plateScaleAt(gridScale);
    const compactWidth = plateWidthAt(ratio);
    const probes = document.createElement("div");
    probes.style.cssText = "position:absolute;visibility:hidden;contain:strict";
    const pending = [];
    for (const bay of bays.values()) {
      if (bay.plateHeight && compactWidth === measuredWidth) continue;
      const { plate, title } = createPlate();
      title.textContent = bay.room.title;
      plate.style.maxWidth = compactWidth + "px";
      probes.append(plate);
      pending.push({ bay, plate });
    }
    measuredWidth = compactWidth;
    if (!pending.length) return;
    document.body.append(probes);
    for (const { bay, plate } of pending) bay.plateHeight = plate.offsetHeight;
    probes.remove();
  }

  function ensureLayout() {
    if (!layoutDirty || !width || !height) return;
    guidesDirty = true;
    layoutDirty = false;
    const canBlend =
      materializeBeforeRebuild &&
      layoutBuilt &&
      !settling &&
      !snapshot?.reduced &&
      !pinch &&
      !glide;
    materializeBeforeRebuild = false;
    if (canBlend) {
      for (const bay of bays.values()) {
        if (Number.isFinite(bay.baseY)) {
          bay.x = bay.baseX;
          bay.y = bay.baseY + topOffset;
        }
      }
    }
    const count = Math.max(1, bays.size);
    columns = Math.min(
      count,
      Math.max(2, Math.floor(usableWidth / 190)),
      Math.max(
        1,
        Math.floor(usableWidth / 360),
        Math.round(Math.sqrt(((count * usableWidth) / height) * 0.75)),
      ),
    );
    colBays = Array.from({ length: columns }, () => []);
    measurePlates();
    const maxPlateScale = plateScaleAt(gridScale);
    const colHeights = Array<number>(columns).fill(0);
    for (const bay of bays.values()) {
      let col = 0;
      let minH = colHeights[0]!;
      for (let c = 1; c < columns; c++) {
        const h = colHeights[c]!;
        if (h < minH) {
          minH = h;
          col = c;
        }
      }
      bay.baseX =
        (col + 0.5 - columns / 2) * pitch + (columns === 1 ? (bay.index % 2 ? 17 : -17) : 0);
      bay.baseY = minH + bay.height / 2;
      colBays[col]!.push(bay);
      bay.extraGap = Math.max(0, bay.plateHeight * maxPlateScale - 60);
      colHeights[col] = minH + bay.height + rowGap + bay.extraGap;
    }
    mapHeight = Math.max(...colHeights);
    // Size the grid once in floor units. Its margins cover the viewport even at minimum zoom.
    const margin = Math.ceil(height / gridScale);
    grid.style.width =
      2 *
        Math.ceil(
          Math.max(
            width / gridScale,
            (columns * pitch) / 2 + Math.max(insetLeft, insetRight) / gridScale,
          ),
        ) +
      "px";
    grid.style.height = mapHeight + margin * 2 + "px";
    grid.style.top = -margin + "px";
    grid.style.transformOrigin = "50% " + margin + "px";
    layoutBuilt = true;
    if (canBlend) {
      const topPx = (snapshot?.top ?? 0) + Math.max(60, 50 * scale);
      const nextTopOff = topPx / scale;
      let needsSettle = false;
      for (const bay of bays.values()) {
        const ty = bay.baseY + nextTopOff;
        if (!Number.isFinite(bay.y)) {
          bay.x = bay.baseX;
          bay.y = ty;
        } else if (Math.abs(bay.baseX - bay.x) >= 0.12 || Math.abs(ty - bay.y) >= 0.12) {
          needsSettle = true;
        } else {
          bay.x = bay.baseX;
          bay.y = ty;
        }
      }
      settling = needsSettle;
    } else if (settling && (snapshot?.reduced || pinch || glide)) {
      settling = false;
    }
  }

  function acquireActor(root: Group3D, teamIdx: number, face: number, lead: boolean) {
    const poolKey = (teamIdx * 6 + face) * 2 + (lead ? 1 : 0);
    const bucket = actorPools[poolKey]!;
    const pooled = bucket.pop();
    if (pooled) {
      pooledActorCount--;
      pooled.actor.site.visible = true;
      root.add(pooled.actor.site, pooled.desk);
      return { pooled, reused: true };
    }
    const actor = makeScientist(root, teams[teamIdx]!, face, lead);
    return {
      pooled: {
        actor,
        poolKey,
        desk: makeWorkstation(root, teams[teamIdx]!, face),
      },
      reused: false,
    };
  }

  function acquireLab(
    root: Group3D,
    teamIdx: number,
    variant: number,
    side: number,
    dense: boolean,
  ) {
    const poolKey = (teamIdx * labVariants + variant) * 2 + (side > 0 ? 1 : 0);
    const bucket = labPools[poolKey]!;
    const pooled = bucket.pop();
    if (pooled) {
      pooledLabCount--;
      if (pooled.dense !== dense) {
        pooled.dense = dense;
        pooled.equipment.scale.setScalar(dense ? 0.86 : 1);
      }
      pooled.equipment.visible = true;
      root.add(pooled.equipment);
      return pooled;
    }
    const equipment = node(root);
    if (dense) equipment.scale.setScalar(0.86);
    const lab = makeLab(equipment, teams[teamIdx]!, variant, side);
    return { equipment, lab, poolKey, dense };
  }

  function acquirePersonDom(frag: DocumentFragment, teamIdx: number, className: string): PersonDom {
    const dom = personDomPool.pop();
    if (dom) {
      if (dom.teamIdx !== teamIdx) {
        dom.teamIdx = teamIdx;
        setTeamVars(dom.target, teams[teamIdx]!);
      }
      if (dom.className !== className) {
        dom.className = className;
        dom.target.className = className;
      }
      frag.append(dom.target);
      return dom;
    }
    const target = document.createElement("button");
    target.className = className;
    setTeamVars(target, teams[teamIdx]!);
    const bubble = document.createElement("span");
    target.append(bubble);
    frag.append(target);
    return {
      target,
      bubble,
      teamIdx,
      className,
      inert: false,
      label: "",
      style: "",
      message: "",
      tx: NaN,
      ty: NaN,
      scale: NaN,
      dx: 0,
      dy: 0,
    };
  }

  function createPlate() {
    const plate = document.createElement("div");
    plate.className = "plate";
    const icon = document.createElement("img");
    icon.alt = "";
    const title = document.createElement("span");
    plate.append(icon, title);
    return { plate, icon, title };
  }

  function acquireRingDom(frag: DocumentFragment, teamIdx: number, extra: number): RingDom {
    if (extra === 0) {
      const dom = ringDomPool.pop();
      if (dom) {
        if (dom.teamIdx !== teamIdx) {
          dom.teamIdx = teamIdx;
          setTeamVars(dom.ring, teams[teamIdx]!);
        }
        frag.append(dom.ring);
        return dom;
      }
    }
    const ring = document.createElement("button");
    ring.className = extra ? "pad cluster" : "pad";
    setTeamVars(ring, teams[teamIdx]!);
    if (extra) {
      for (let i = 0; i <= extra; i++) {
        const pad = document.createElement("span");
        pad.className = "satellite";
        pad.style.top = i * ringStep + "px";
        pad.style.height = i === extra ? "calc(100% - " + i * ringStep + "px)" : "294px";
        ring.prepend(pad);
      }
    }
    const { plate, icon, title } = createPlate();
    icon.draggable = false;
    icon.hidden = true;
    icon.onerror = () => {
      icon.hidden = true;
    };
    ring.append(plate);
    frag.append(ring);
    return {
      ring,
      plate,
      icon,
      title,
      extra,
      teamIdx,
      ringHeight: NaN,
      ringX: NaN,
      ringY: NaN,
      ringScale: NaN,
      plateScale: 1,
      plateWidth: 292,
      inert: false,
      hidden: false,
      ariaLabel: "",
      titleText: "",
    };
  }

  function updateIcon(dom: RingDom, room: SpaceRoom) {
    const source = icons.get(room.projectKey);
    if (dom.iconSource === source) return;
    dom.iconSource = source;
    dom.icon.hidden = !source;
    if (source) dom.icon.src = source;
    else dom.icon.removeAttribute("src");
  }

  function mount(bay: Bay, frag: DocumentFragment, buttons: DocumentFragment): MountedModel {
    const variant = bay.index % labVariants;
    const teamIdx = Math.floor(bay.room.avatar / 6);
    const side = bay.index % 2 ? 1 : -1;
    const agents = bay.room.agents;
    const total = agents.length;
    const dense = total > 2;
    const root = node(labs);
    const labPool = acquireLab(root, bay.tint, variant, side, dense);
    const extra = overflow(total);
    const ringDom = acquireRingDom(frag, bay.tint, extra);
    updateIcon(ringDom, bay.room);
    ringToBay.set(ringDom.ring, bay);
    const berthSide = -side;
    const people: MountedPerson[] = Array.from({ length: total });
    for (let i = 0; i < total; i++) {
      const agent = agents[i]!;
      const { pooled, reused } = acquireActor(
        root,
        i === 0 ? teamIdx : bay.tint,
        (bay.room.avatar + i) % 6,
        i === 0,
      );
      const compact = dense && i > 0;
      const className =
        "person" + (i === 0 ? " lead" : compact ? " compact" : "") + (total === 2 ? " duo" : "");
      const dom = acquirePersonDom(buttons, bay.tint, className);
      personToKey.set(dom.target, agent.key);
      berthOffset(berthSide, total, bay.height, i, scratchPos);
      const size = dense ? (i === 0 ? 0.94 : 0.77) : 1;
      pooled.desk.rotation.y = -Math.sign(scratchPos.x || berthSide) * 0.51;
      pooled.desk.position.set(scratchPos.x, 0, (scratchPos.y + bay.height / 2 - 82) / depth);
      pooled.desk.scale.setScalar(pooled.actor.size * size);
      people[i] = {
        identity: identity(agent.key),
        actorPool: pooled,
        size,
        dom,
        ox: scratchPos.x,
        oy: scratchPos.y,
        x: 0,
        y: 0,
        baseMessage: "",
        baseStyle: "",
        sleep: 0,
        posed: false,
        needsReset: reused,
        visible3d: true,
      };
    }
    return {
      bay,
      root,
      labPool,
      ringDom,
      people,
      packed: false,
      dirty: true,
      labPosed: false,
      labVisible3d: true,
    };
  }

  function unmount(key: string) {
    const model = models.get(key);
    if (!model) return;
    models.delete(key);
    labs.remove(model.root);
    if (!model.packed && pooledLabCount < maxLabPool) {
      model.root.remove(model.labPool.equipment);
      labPools[model.labPool.poolKey]!.push(model.labPool);
      pooledLabCount++;
    }
    model.ringDom.ring.remove();
    if (model.ringDom.extra === 0 && ringDomPool.length < maxRingDomPool) {
      ringDomPool.push(model.ringDom);
    }
    const people = model.people;
    for (let i = 0; i < people.length; i++) {
      const person = people[i]!;
      if (person !== dialogue?.person && pooledActorCount < maxActorPool) {
        model.root.remove(person.actorPool.actor.site, person.actorPool.desk);
        actorPools[person.actorPool.poolKey]!.push(person.actorPool);
        pooledActorCount++;
      }
      person.dom.target.remove();
      if (personDomPool.length < maxPersonDomPool) {
        personDomPool.push(person.dom);
      }
    }
  }

  function walkOff(bx: number, direction: number) {
    const edge = left + (direction > 0 ? width : 0);
    return (edge - center) / scale - bx + direction * 215;
  }

  function place(
    bay: Bay,
    bx: number,
    by: number,
    person: MountedPerson,
    agent: SpaceAgent,
    i: number,
    t: number,
    exit: number,
    direction: number,
    highlighted: SpaceAgent | undefined,
    offset: number,
    stepAnim: boolean,
    forceBubble: boolean,
  ) {
    const total = bay.room.agents.length;
    const dense = total > 2;
    const compact = dense && i > 0;
    const { actorPool, dom } = person;
    const { actor, desk } = actorPool;
    const { target, bubble } = dom;
    const actorMustStep = stepAnim || !person.posed || exit >= 0 || visits.size > 0;

    let x = bx + person.x;
    let y = by + person.y;
    let message = person.baseMessage;
    let style = person.baseStyle;
    let sleep = person.sleep;

    if (actorMustStep || forceBubble) {
      x = bx + person.ox;
      y = by + person.oy;
      let facing = agent.state === "attention" || agent.state === "done" ? 0 : desk.rotation.y;
      let pose: Pose = agent.state;
      message =
        agent.state === "attention" ? "!" : agent.state === "working" ? (agent.activity ?? "") : "";
      style = agent.state === "attention" ? "ask" : "";
      if (agent.state === "done") {
        message = "✓";
        style = "done";
      }
      if (message && !style && (overview || (dense && highlighted !== agent))) {
        message = "•••";
        style = "task";
      }
      let size = person.size;
      desk.visible = agent.state !== "idle";
      if (exit >= 0) {
        const delay = 0.12 * Math.min(i, 11);
        if (desk.visible) {
          const pack = go(exit, delay * 0.35, delay * 0.35 + 0.68);
          desk.visible = pack < 1;
          desk.position.set(
            person.ox * (1 - pack),
            58 * Math.sin(pack * Math.PI) + 20 * pack,
            mix(person.oy + bay.height / 2 - 82, 25, pack) / depth,
          );
          desk.scale.setScalar(actor.size * size * (1 - pack));
        }
        const leave = go(exit, 1.85 + delay, 4.05 + delay);
        const gather = go(exit, 0, 0.72);
        x =
          mix(x, dense ? x + direction * 12 : bx + direction * (i % 2 ? 61 : -50), gather) +
          leave * walkOff(bx, direction);
        y = mix(y, dense ? y : by + 16, gather) - leave * 192;
        size *= 1 - 0.38 * leave;
        pose = leave > 0 ? "walk" : "pack";
        facing = leave > 0 ? direction * 2.28 : (i % 2 ? -direction : direction) * 1.08;
        message = "";
        style = "";
      } else if (!snapshot.reduced) {
        const visit = visits.get(agent.key);
        const host = visit && positions.get(visit.target);
        const visitor = guests.get(agent.key);
        if (visit && host) {
          const age = last - visit.start;
          const progress = go(age, 0, 1.65) - go(age, 4.4, 6.05);
          const side = host.x > 0 ? -1 : 1;
          const dx = host.x + side * 69 - x,
            dy = host.y + 4 - y;
          x += dx * progress;
          y += dy * progress;
          const chatting = age >= 1.65 && age < 4.4;
          pose = chatting ? "talk" : "walk";
          facing = chatting
            ? -side * 1.07
            : Math.atan2(dx, dy / depth) + (age >= 4.4 ? Math.PI : 0);
          message = chatting && age < 3.1 ? "•••" : "";
          style = "reply";
        } else if (visitor) {
          const age = last - visitor.start;
          if (age > 1.65 && age < 4.4) {
            pose = "talk";
            facing = x > 0 ? -1.07 : 1.07;
            message = age > 3.1 ? "•••" : "";
            style = "reply";
          }
        }
      }
      person.x = x - bx;
      person.y = y - by;

      const px = center + x * scale;
      const py = y * scale;
      const actorVisible =
        exit >= 0 ||
        visits.size > 0 ||
        (py + 55 * scale >= drawTop - padY &&
          py - 115 * scale <= drawTop + padY + height &&
          px + 115 * scale >= drawLeft - padX &&
          px - 115 * scale <= drawLeft + padX + width);
      if (actorVisible) {
        const justShown = !person.visible3d;
        person.visible3d = true;
        actor.site.visible = true;
        if (actorMustStep || justShown) {
          actor.site.position.set(x - bx, 0, (y - by + bay.height / 2 - 82) / depth);
          actor.site.scale.setScalar(size);
          sleep = actor.pose(t, pose, facing, person.identity, person.needsReset);
          person.needsReset = false;
          person.sleep = sleep;
          person.posed = true;
        }
      } else if (person.visible3d) {
        person.visible3d = false;
        actor.site.visible = false;
      }

      if (exit < 0 && agent.state === "attention" && style === "reply") {
        message = "!";
        style = "ask";
      } else if (sleep > 0.55 && pose === "idle") {
        message = "zZ";
        style = "sleep";
      }
      person.baseMessage = message;
      person.baseStyle = style;
    } else {
      const px = center + x * scale;
      const py = y * scale;
      const actorVisible =
        py + 55 * scale >= drawTop - padY &&
        py - 115 * scale <= drawTop + padY + height &&
        px + 115 * scale >= drawLeft - padX &&
        px - 115 * scale <= drawLeft + padX + width;
      if (actorVisible) {
        if (!person.visible3d) {
          person.visible3d = true;
          actor.site.visible = true;
          person.posed = false;
          place(
            bay,
            bx,
            by,
            person,
            agent,
            i,
            animTime,
            exit,
            direction,
            highlighted,
            offset,
            true,
            false,
          );
          return;
        }
      } else if (person.visible3d) {
        person.visible3d = false;
        actor.site.visible = false;
      }
    }

    const px = center + x * scale;
    const py = y * scale;
    const outside = px < left || px > left + width;
    const nextInert = overview || exit >= 0 || outside || covered(py - 38 * scale - offset);
    if (dom.inert !== nextInert) {
      dom.inert = nextInert;
      target.inert = nextInert;
    }
    if (!nextInert && agent.state !== "idle" && style !== "reply") {
      const list = compact && agent.state === "working" ? smallTasks : exposed;
      if (list.length < 16) list.push(agent.key);
      const caption = summaries.get(agent.key);
      if (caption) {
        message = caption;
        style = "caption " + (agent.state === "done" ? "done-summary" : agent.state);
      }
    }
    const shownMessage = outside ? "" : message;

    const activity = style.startsWith("caption ") ? message : agent.activity;
    const name = activity ? agent.title + ", " + activity : agent.title;
    if (dom.label !== name) {
      dom.label = name;
      target.ariaLabel = name;
    }
    const tx = px - 27.5;
    const ty = py - (compact ? 54 : 77);
    if (dom.tx !== tx || dom.ty !== ty || dom.scale !== scale) {
      dom.tx = tx;
      dom.ty = ty;
      dom.scale = scale;
      target.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + scale + ")";
    }
    if (dom.style !== style) {
      dom.style = style;
      bubble.className = style;
    }
    if (dom.message !== shownMessage) {
      dom.message = shownMessage;
      bubble.textContent = shownMessage;
    }
    if (shownMessage) {
      const bound = Math.min((compact ? 35 : total === 2 ? 53 : 75) * scale, width / 2);
      const localX = px - left - insetLeft;
      const clamped = Math.max(bound, Math.min(usableWidth - bound, localX));
      const dx = (clamped - localX) / scale;
      const dy = style === "sleep" ? sleep * (compact ? 20 : 40) : 0;
      if (dom.dx !== dx || dom.dy !== dy) {
        dom.dx = dx;
        dom.dy = dy;
        bubble.style.translate = dx || dy ? dx + "px " + dy + "px" : "";
      }
    }
  }

  const covered = (y: number) => y < snapshot.top || y > height - snapshot.bottom;
  const midY = () => (height + snapshot.top - snapshot.bottom) / 2;
  function nearest(x: number, y: number) {
    if (!rendered) return undefined;
    ensureLayout();
    let found: Bay | undefined;
    let distance = Infinity;
    const scrollX = scroll.scrollLeft;
    const offset = scroll.scrollTop;
    for (const bay of bays.values()) {
      if (bay.departure) continue;
      const dx = center - scrollX + bayX(bay) * scale - x;
      const dy = Math.max(0, Math.abs(bayY(bay) * scale - offset - y) - (bay.height * scale) / 2);
      const d = dx * dx + dy * dy;
      if (d < distance) {
        distance = d;
        found = bay;
      }
    }
    return found;
  }

  type Anchor = Position & { bay: Bay };
  let pinch: (Anchor & { distance: number; dx: number; dy: number; released: boolean }) | undefined;
  let glide:
    | (Anchor & { start: number; from: number; to: number; endX: number; endY: number })
    | undefined;
  let scrolling = false;
  let lastScrollY = 0;
  function focus(to: number, selected?: Bay, targetY = midY()) {
    ensureLayout();
    const bay = selected ?? nearest(insetLeft + usableWidth / 2, midY());
    if (!bay) return;
    const x = center - scroll.scrollLeft + bayX(bay) * scale;
    const y = bayY(bay) * scale - scroll.scrollTop;
    glide = {
      bay,
      start: seconds(),
      from: scale,
      to,
      x,
      y,
      endX: selected ? insetLeft + usableWidth / 2 : x,
      endY: selected ? targetY : y,
    };
    pinch = undefined;
    requestTick();
  }
  zoomButton.onclick = () =>
    focus((glide ? glide.to === gridScale : overview) ? closeScale : gridScale);

  const focusGuide = (bay: Bay) => {
    const to = Math.max(scale, closeScale);
    // Aim at the lead in the first row, even when subagents fill multiple rings.
    focus(to, bay, midY() + (bay.height / 2 - 40) * to);
  };
  const chevron = document.querySelector<HTMLTemplateElement>("#chevron")!;
  const guidesByBay = new WeakMap<Bay, ReturnType<typeof makeGuide>>();
  function guideFor(bay: Bay) {
    let item = guidesByBay.get(bay);
    if (!item) {
      item = makeGuide(bay, focusGuide, chevron);
      guidesByBay.set(bay, item);
    }
    return item;
  }
  document.body.style.setProperty("--portraits", 'url("' + portraits + '")');
  const guides = {
    top: makeEdge("top", guideFor),
    bottom: makeEdge("bottom", guideFor),
    left: makeEdge("left", guideFor),
    right: makeEdge("right", guideFor),
  };
  let guidesDirty = true,
    guideLeft = 0,
    guideTop = 0,
    guideScale = 0;
  const ranges: { side: "left" | "right" | null; start: number; end: number }[] = [];

  function updateGuides(offset: number) {
    if (!guidesDirty && left === guideLeft && offset === guideTop && scale === guideScale) return;
    guideLeft = left;
    guideTop = offset;
    guideScale = scale;
    const top = snapshot.top,
      bottom = height - snapshot.bottom;
    const x = center - left,
      y = topOffset * scale - offset;
    const right = width - insetRight;
    for (let i = 0; i < colBays.length; i++) {
      const list = colBays[i]!;
      if (!list.length) continue;
      const cx = x + list[0]!.baseX * scale;
      const side = cx < insetLeft - 65 * scale ? "left" : cx > right + 65 * scale ? "right" : null;
      const firstAt = (line: number, extent: number) => {
        let lo = 0,
          hi = list.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          const bay = list[mid]!;
          if (y + (bay.baseY + extent * bay.height) * scale < line) lo = mid + 1;
          else hi = mid;
        }
        return lo;
      };
      const start = side ? 0 : firstAt(top, 0.2);
      const end = side ? list.length : firstAt(bottom, -0.2);
      const prev = ranges[i];
      if (prev?.side !== side || prev.start !== start || prev.end !== end) {
        ranges[i] = { side, start, end };
        guidesDirty = true;
      }
    }
    // Only rebuild membership when a lab crosses the viewport, not on every pixel of pan.
    if (guidesDirty) {
      guidesDirty = false;
      const targets: Record<Edge, Bay[]> = { top: [], bottom: [], left: [], right: [] };
      for (let i = 0; i < colBays.length; i++) {
        const list = colBays[i]!;
        if (!list.length) continue;
        const { side, start, end } = ranges[i]!;
        for (let j = 0; j < list.length; j++) {
          const bay = list[j]!;
          if (bay.departure) continue;
          const edge = side ?? (j < start ? "top" : j >= end ? "bottom" : null);
          if (edge) targets[edge].push(bay);
        }
      }
      const byRow = (a: Bay, b: Bay) => a.baseY - b.baseY || a.baseX - b.baseX;
      targets.left.sort(byRow);
      targets.right.sort(byRow);
      targets.top.sort((a, b) => b.baseY - a.baseY || a.baseX - b.baseX);
      targets.bottom.sort(byRow);
      for (const edge of Object.keys(guides) as Edge[])
        guides[edge].set(targets[edge], snapshot.guideLabels[edge]);
    }
    guides.top.place(insetLeft + 8, right - 60, top + 30, x, y, scale);
    guides.bottom.place(insetLeft + 8, right - 8, bottom - 36, x, y, scale);
    guides.left.place(top + 60, bottom - 60, insetLeft + 30, x, y, scale);
    guides.right.place(top + 60, bottom - 60, right - 30, x, y, scale);
  }

  floor.addEventListener("click", (event) => {
    const btn = (event.target as Element | null)?.closest("button");
    if (!btn) return;
    const key = personToKey.get(btn);
    if (key !== undefined) {
      post({ type: "open", key });
      return;
    }
    const bay = ringToBay.get(btn);
    if (!bay) return;
    if (overview) {
      focus(closeScale, bay);
      return;
    }
    const rect = btn.getBoundingClientRect();
    post({
      type: "menu",
      key: bay.room.key,
      tint: bay.tint,
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
    });
  });

  function fingers(touches: TouchList) {
    const a = touches[0]!,
      b = touches[1]!;
    return {
      x: (a.clientX + b.clientX) / 2,
      y: (a.clientY + b.clientY) / 2,
      distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    };
  }
  let suppressClick = false;
  let pinchChanged = false;
  scroll.addEventListener(
    "touchstart",
    (event) => {
      if (event.touches.length === 1) suppressClick = false;
      if (event.touches.length !== 2 || !snapshot?.active) return;
      ensureLayout();
      left = scroll.scrollLeft;
      const point = fingers(event.touches);
      const bay = nearest(point.x, point.y);
      if (!bay || covered(point.y)) return;
      event.preventDefault();
      suppressClick = true;
      glide = undefined;
      scroll.addEventListener("touchmove", movePinch, { passive: false });
      pinch = {
        ...point,
        bay,
        released: false,
        dx: (point.x + left - center) / scale - bayX(bay),
        dy: (point.y + scroll.scrollTop) / scale - bayY(bay),
      };
    },
    { passive: false },
  );
  function movePinch(event: TouchEvent) {
    if (!pinch || event.touches.length !== 2) return;
    event.preventDefault();
    const point = fingers(event.touches);
    pinch.x = point.x;
    pinch.y = point.y;
    scale = Math.max(
      gridScale,
      Math.min(Math.max(1.85, closeScale * 1.85), (scale * point.distance) / pinch.distance),
    );
    pinch.distance = point.distance;
    pinchChanged = true;
    requestTick();
  }
  function release() {
    scroll.removeEventListener("touchmove", movePinch);
    if (!pinch || pinch.released) return;
    // Apply the final touch sample even if touchend arrived before the next animation frame.
    pinch.released = true;
    requestTick();
  }
  scroll.addEventListener("touchend", release);
  scroll.addEventListener("touchcancel", release);
  scroll.addEventListener(
    "click",
    (event) => {
      if (pinch || glide || (suppressClick && event.detail)) event.stopPropagation();
    },
    true,
  );

  const positions = new Map<string, Position>();
  const guests = new Map<string, Visit>();

  function updatePlate(ringDom: RingDom, labelScale: number, labelWidth: number) {
    if (ringDom.plateScale !== labelScale) {
      ringDom.plateScale = labelScale;
      ringDom.plate.style.transform =
        labelScale === 1 ? "" : "translateX(-50%) scale(" + labelScale + ")";
    }
    if (ringDom.plateWidth !== labelWidth) {
      ringDom.plateWidth = labelWidth;
      ringDom.plate.style.maxWidth = labelWidth === 292 ? "" : labelWidth + "px";
    }
  }

  function render(t: number) {
    const dt = Math.max(0, t - last);
    last = t;
    const progress = glide && !snapshot.reduced ? go(t - glide.start, 0, 0.29) : 1;
    if (glide) scale = mix(glide.from, glide.to, progress);
    const nextZoom = scale / closeScale;
    if (stage.camera.zoom !== nextZoom) {
      stage.camera.zoom = nextZoom;
      stage.camera.updateProjectionMatrix();
    }
    overview = scale < Math.min(closeScale * 0.94, 0.76);
    const overviewChanged = overview !== lastOverview;
    const labelScale = plateScaleAt(scale);
    const labelWidth = plateWidthAt(labelScale);

    // Read native scroll offsets before any DOM writes to avoid forced synchronous layout.
    let offset = 0;
    if (!pinch && !glide) {
      left = scroll.scrollLeft;
      offset = scroll.scrollTop;
    }

    if (departing.size) {
      for (const key of departing) {
        const bay = bays.get(key);
        if (!bay?.departure) {
          departing.delete(key);
          continue;
        }
        const exit = t - bay.departure.start;
        if (snapshot.reduced || exit >= 4.2 + 0.12 * Math.min(11, bay.room.agents.length)) {
          unmount(key);
          departing.delete(key);
          if (bay.departure.removed) {
            bays.delete(key);
            materializeBeforeRebuild = true;
            layoutDirty = true;
            agentRefsDirty = true;
          } else {
            delete bay.departure;
            guidesDirty = true;
          }
        }
      }
    }

    ensureLayout();
    const topPx = snapshot.top + Math.max(60, 50 * scale);
    topOffset = topPx / scale;

    if (settling) {
      if (snapshot.reduced || pinch || glide) {
        settling = false;
      } else {
        const blend = 1 - Math.exp(-12 * dt);
        let stillSettling = false;
        for (const bay of bays.values()) {
          const x = bay.baseX;
          const y = bay.baseY + topOffset;
          if (!Number.isFinite(bay.y) || Math.abs(x - bay.x) < 0.12) bay.x = x;
          else bay.x = mix(bay.x, x, blend);
          if (!Number.isFinite(bay.y) || Math.abs(y - bay.y) < 0.12) bay.y = y;
          else bay.y = mix(bay.y, y, blend);
          if (bay.x !== x || bay.y !== y) stillSettling = true;
        }
        settling = stillSettling;
      }
    }

    visitingBays.clear();
    if (visits.size) {
      positions.clear();
      guests.clear();
      if (agentRefsDirty) {
        agentRefs.clear();
        for (const bay of bays.values()) {
          const agents = bay.room.agents;
          for (let i = 0; i < agents.length; i++) {
            agentRefs.set(agents[i]!.key, { bay, index: i });
          }
        }
        agentRefsDirty = false;
      }
      for (const [key, visit] of visits) {
        const fromRef = agentRefs.get(key);
        const toRef = agentRefs.get(visit.target);
        if (
          t - visit.start >= 6.05 ||
          !fromRef ||
          !toRef ||
          fromRef.bay.departure ||
          toRef.bay.departure
        ) {
          visits.delete(key);
          continue;
        }
        const hostBay = toRef.bay;
        berthOffset(
          hostBay.index % 2 ? -1 : 1,
          hostBay.room.agents.length,
          hostBay.height,
          toRef.index,
          scratchPos,
        );
        positions.set(visit.target, {
          x: bayX(hostBay) + scratchPos.x,
          y: bayY(hostBay) + scratchPos.y,
        });
        guests.set(visit.target, visit);
        visitingBays.add(fromRef.bay);
      }
    } else if (positions.size || guests.size) {
      positions.clear();
      guests.clear();
    }

    center = insetLeft + Math.max(usableWidth, columns * pitch * scale) / 2;
    const maxStack = topPx + mapHeight * scale;
    const nextBoardWidth = center * 2 - insetLeft + insetRight;
    const nextFloorHeight = Math.max(height, maxStack + snapshot.bottom);
    const maxScrollLeft = Math.max(0, Math.round(nextBoardWidth) - width);
    const maxScrollTop = Math.max(0, Math.round(nextFloorHeight) - height);

    let writeScroll = false;
    if (pinch) {
      const bx = bayX(pinch.bay);
      const by = bayY(pinch.bay);
      left = Math.max(
        0,
        Math.min(maxScrollLeft, Math.round(center + (bx + pinch.dx) * scale - pinch.x)),
      );
      offset = Math.max(0, Math.min(maxScrollTop, Math.round((by + pinch.dy) * scale - pinch.y)));
      writeScroll = true;
      if (pinch.released) pinch = undefined;
    } else if (glide) {
      const bx = bayX(glide.bay);
      const by = bayY(glide.bay);
      left = Math.max(
        0,
        Math.min(
          maxScrollLeft,
          Math.round(center + bx * scale - mix(glide.x, glide.endX, progress)),
        ),
      );
      offset = Math.max(
        0,
        Math.min(maxScrollTop, Math.round(by * scale - mix(glide.y, glide.endY, progress))),
      );
      writeScroll = true;
      if (progress === 1) glide = undefined;
    }

    updateGuides(offset);
    if (scale !== gridScaleDrawn || center !== gridX || topPx !== gridY) {
      gridScaleDrawn = scale;
      gridX = center;
      gridY = topPx;
      grid.style.transform = `translate(calc(-50% + ${center}px), ${topPx}px) scale(${scale})`;
    }
    if (nextBoardWidth !== lastBoardWidth) {
      lastBoardWidth = nextBoardWidth;
      floor.style.width = nextBoardWidth + "px";
    }
    if (nextFloorHeight !== lastFloorHeight) {
      lastFloorHeight = nextFloorHeight;
      floor.style.height = nextFloorHeight + "px";
    }
    if (overviewChanged) {
      lastOverview = overview;
      floor.classList.toggle("overview", overview);
      zoomButton.classList.toggle("overview", overview);
    }
    const nextZoomLabel = overview ? snapshot.closeupLabel : snapshot.overviewLabel;
    if (lastZoomLabel !== nextZoomLabel) {
      lastZoomLabel = nextZoomLabel;
      zoomButton.setAttribute("aria-label", nextZoomLabel);
    }
    const nextZoomTop = snapshot.top + 4;
    if (lastZoomTop !== nextZoomTop) {
      lastZoomTop = nextZoomTop;
      zoomButton.style.top = nextZoomTop + "px";
    }
    const nextZoomHidden = !bays.size;
    if (lastZoomHidden !== nextZoomHidden) {
      lastZoomHidden = nextZoomHidden;
      zoomButton.hidden = nextZoomHidden;
    }
    const emptyTitle = bays.size ? "" : snapshot.emptyLabel;
    if (lastEmptyTitle !== emptyTitle) {
      lastEmptyTitle = emptyTitle;
      empty.textContent = emptyTitle;
    }

    // WebKit scrolls off the JS thread. Keep the overscanned canvas in the same
    // scrolling layer as the floor, moving its origin and camera together.
    if (!inBuffer(left, offset)) {
      drawLeft = Math.round(left);
      const ahead = Math.max(-0.3 * padY, Math.min(0.3 * padY, offset - drawTop));
      drawTop = Math.round(offset + (Number.isFinite(ahead) ? ahead : 0));
      canvas.style.transform =
        "translate3d(" + (drawLeft - padX) + "px," + (drawTop - padY) + "px,0)";
    }
    const pan = center - drawLeft - width / 2;
    const topMargin = 40 * scale + 15;
    const bottomMargin = 95 * scale + 25;
    const minVisY = drawTop - padY - topMargin;
    const maxVisY = drawTop + padY + height + bottomMargin;
    const maxVisX = width / 2 + padX + 190 * scale;

    renderStamp++;
    exposed.length = 0;
    smallTasks.length = 0;
    visibleBays.length = 0;

    if (settling) {
      for (const bay of bays.values()) {
        const cy = bay.y * scale;
        const halfH = (bay.height * scale) / 2;
        if (
          cy + halfH + bay.extraGap * scale >= minVisY &&
          cy - halfH <= maxVisY &&
          Math.abs(bay.x * scale + pan) <= maxVisX
        ) {
          bay.seenStamp = renderStamp;
          visibleBays.push(bay);
        }
      }
    } else {
      for (let c = 0; c < columns; c++) {
        const colX = (c + 0.5 - columns / 2) * pitch;
        if (Math.abs(colX * scale + pan) > maxVisX + 17 * scale) continue;
        const list = colBays[c]!;
        let lo = 0;
        let hi = list.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          const bay = list[mid]!;
          const bottom = (bay.baseY + topOffset + bay.height / 2 + bay.extraGap) * scale;
          if (bottom < minVisY) lo = mid + 1;
          else hi = mid;
        }
        for (let idx = lo; idx < list.length; idx++) {
          const bay = list[idx]!;
          const cy = (bay.baseY + topOffset) * scale;
          const halfH = (bay.height * scale) / 2;
          if (cy - halfH > maxVisY) break;
          if (Math.abs(bay.baseX * scale + pan) <= maxVisX) {
            bay.seenStamp = renderStamp;
            visibleBays.push(bay);
          }
        }
      }
    }

    if (departing.size) {
      for (const key of departing) {
        const bay = bays.get(key);
        if (bay && bay.seenStamp !== renderStamp) {
          bay.seenStamp = renderStamp;
          visibleBays.push(bay);
        }
      }
    }
    if (visitingBays.size) {
      for (const bay of visitingBays) {
        if (bay.seenStamp !== renderStamp) {
          bay.seenStamp = renderStamp;
          visibleBays.push(bay);
        }
      }
    }

    // Unmount offscreen rooms first so newly visible rooms reuse their pooled 3D and DOM nodes.
    for (const [key, model] of models) {
      if (model.bay.seenStamp !== renderStamp) unmount(key);
    }

    let frag: DocumentFragment | undefined;
    let buttons: DocumentFragment | undefined;
    for (let i = 0; i < visibleBays.length; i++) {
      const bay = visibleBays[i]!;
      if (!models.has(bay.room.key)) {
        frag ??= document.createDocumentFragment();
        buttons ??= document.createDocumentFragment();
        models.set(bay.room.key, mount(bay, frag, buttons));
      }
    }
    if (frag) floor.append(frag);
    if (buttons) peopleLayer.append(buttons);

    const stepAnim =
      !snapshot.reduced && (lastAnim < 0 || t - lastAnim >= 1 / 30 - 0.002 || visits.size > 0);
    if (stepAnim) {
      animTime += lastAnim < 0 ? 0 : Math.min(0.1, t - lastAnim);
      lastAnim = t;
    } else if (snapshot.reduced) {
      animTime = 0;
    }
    const time = snapshot.reduced ? 0 : animTime;
    const menuSuffix = ", " + (overview ? snapshot.closeupLabel : snapshot.menuLabel);

    for (let i = 0; i < visibleBays.length; i++) {
      const bay = visibleBays[i]!;
      const model = models.get(bay.room.key)!;
      const { root, labPool, ringDom, people } = model;
      const bx = bayX(bay);
      const by = bayY(bay);
      const cy = by * scale;
      const direction = bay.index % 2 ? 1 : -1;
      root.position.set(
        bx + pan / scale,
        0,
        ((cy - drawTop - height / 2) / scale - bay.height / 2 + 82) / depth,
      );

      const exit = bay.departure ? t - bay.departure.start : -1;
      const bayTop = cy - (bay.height * scale) / 2;
      const labVisible =
        exit >= 0 ||
        (bayTop + 185 * scale >= drawTop - padY &&
          bayTop - 85 * scale <= drawTop + padY + height &&
          Math.abs(bx * scale + pan) <= maxVisX);
      if (labVisible) {
        const justShown = !model.labVisible3d;
        model.labVisible3d = true;
        labPool.equipment.visible = true;
        if (exit >= 0) {
          model.packed = true;
          const leaveProgress = go(exit, 1.9, 4.14);
          labPool.lab.pack(exit, walkOff(bx, direction) * leaveProgress, 25 - leaveProgress * 192);
          model.labPosed = true;
        } else if (stepAnim || !model.labPosed || justShown) {
          labPool.lab.update(time);
          model.labPosed = true;
        }
      } else if (model.labVisible3d) {
        model.labVisible3d = false;
        labPool.equipment.visible = false;
      }

      const ringInert = exit >= 0;
      if (ringDom.inert !== ringInert) {
        ringDom.inert = ringInert;
        ringDom.ring.inert = ringInert;
      }
      // Partly visible bays may still have a tappable name above the native dock.
      const hidden =
        covered(cy - offset) || Math.abs(bx * scale + center - left - width / 2) > width / 2;
      if (ringDom.hidden !== hidden) {
        ringDom.hidden = hidden;
        ringDom.ring.tabIndex = hidden ? -1 : 0;
        ringDom.ring.ariaHidden = hidden ? "true" : null;
      }
      const ringHeight = bay.height;
      if (ringDom.ringHeight !== ringHeight) {
        ringDom.ringHeight = ringHeight;
        ringDom.ring.style.height = ringHeight + "px";
      }
      updatePlate(ringDom, labelScale, labelWidth);
      const ringX = center + bx * scale - 171;
      const ringY = cy - ringHeight / 2;
      const ringScale = exit >= 0 ? scale * (1 - go(exit, 1.56, 2.54)) : scale;
      if (ringDom.ringX !== ringX || ringDom.ringY !== ringY || ringDom.ringScale !== ringScale) {
        ringDom.ringX = ringX;
        ringDom.ringY = ringY;
        ringDom.ringScale = ringScale;
        ringDom.ring.style.transform =
          "translate(" + ringX + "px," + ringY + "px) scale(" + ringScale + ")";
      }
      const label = bay.room.title + menuSuffix;
      if (ringDom.ariaLabel !== label) {
        ringDom.ariaLabel = label;
        ringDom.ring.ariaLabel = label;
      }
      if (ringDom.titleText !== bay.room.title) {
        ringDom.titleText = bay.room.title;
        ringDom.title.textContent = bay.room.title;
      }

      const agents = bay.room.agents;
      const highlighted = overview ? undefined : agents[0];
      const forceBubble = overviewChanged || model.dirty;
      model.dirty = false;
      for (let j = 0; j < agents.length; j++) {
        place(
          bay,
          bx,
          by,
          people[j]!,
          agents[j]!,
          j,
          time,
          exit,
          direction,
          highlighted,
          offset,
          stepAnim,
          forceBubble,
        );
      }
    }

    // Apply scroll offsets after all DOM mutations so pinch/glide resolve in a single layout pass.
    if (writeScroll) {
      scroll.scrollLeft = left;
      scroll.scrollTop = offset;
    }
    renderTop = offset;
    // Reserve slots for leads and requests before filling in crowded workstations.
    for (let i = 0; i < smallTasks.length && exposed.length < 16; i++) exposed.push(smallTasks[i]!);
    if (
      exposed.length !== announced.length ||
      exposed.some((key, index) => announced[index] !== key)
    ) {
      announced = exposed.slice();
      post({ type: "visible", keys: announced });
    }

    stage.draw();
    rendered = true;
  }

  const focusDuration = 0.4;
  let renderTop = 0;
  let resizePending = false;
  let pendingUpdate = false;
  let pendingMotion = false;
  let suppressTick = false;
  let dialogue: ReturnType<typeof enterDialogue> | undefined;
  let pendingFocus: { key: string; layout: SpaceFocusLayout } | undefined;

  function sameLayout(a: SpaceFocusLayout, b: SpaceFocusLayout) {
    return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
  }
  function enterDialogue(
    model: MountedModel,
    index: number,
    layout: SpaceFocusLayout,
    scrollX = scroll.scrollLeft,
    scrollY = scroll.scrollTop,
  ) {
    const person = model.people[index]!;
    const { actor, desk } = person.actorPool;
    const agent = model.bay.room.agents[index]!;
    const origin = {
      x: center + (bayX(model.bay) + person.x) * scale - scrollX,
      y: (bayY(model.bay) + person.y) * scale - scrollY,
      scale: scale * person.size,
    };
    const position = desk.position.clone();
    model.root.remove(actor.site, desk);

    // Keep a single low-resolution frame behind the moving actor. The live canvas
    // can now render just the scientist, without a second WebGL context.
    let still: HTMLCanvasElement | undefined;
    if (!snapshot.reduced && Number.isFinite(drawLeft)) {
      still = document.createElement("canvas");
      still.width = width;
      still.height = height;
      still.style.transform = "translate(" + scrollX + "px," + scrollY + "px)";
      stage.draw();
      still
        .getContext("2d")
        ?.drawImage(
          canvas,
          drawLeft - padX - scrollX,
          drawTop - padY - scrollY,
          width + 2 * padX,
          height + 2 * padY,
        );
      canvas.before(still);
    }
    labs.visible = false;
    stage.world.add(actor.site, desk);
    document.body.append(canvas);
    document.body.inert = true;
    person.visible3d = actor.site.visible = true;
    actor.site.scale.setScalar(1);
    desk.scale.setScalar(actor.size);
    return {
      model,
      person,
      agent,
      state: agent.state,
      origin,
      position,
      still,
      layout,
      start: seconds(),
      returning: false,
      framed: false,
      settled: false,
      dirty: true,
      tx: NaN,
      ty: NaN,
      px: NaN,
      pz: NaN,
    };
  }
  function focusAgent(
    key: string | null,
    layout?: SpaceFocusLayout,
    scrollX?: number,
    scrollY?: number,
  ) {
    pendingFocus = undefined;
    if (dialogue) {
      const returning = key === null;
      const layoutChanged = layout !== undefined && !sameLayout(dialogue.layout, layout);
      const returningChanged = dialogue.returning !== returning;
      if (!layoutChanged && !returningChanged) return;
      if (layoutChanged) {
        dialogue.layout = layout;
        dialogue.framed = false;
      }
      if (returningChanged) {
        const now = seconds();
        dialogue.start = now - Math.max(0, focusDuration - (now - dialogue.start));
        dialogue.returning = returning;
        if (returning && resizePending) resize();
        document.body.classList.toggle("honey", !returning);
      }
    } else if (key && layout) {
      if (!rendered) {
        pendingFocus = { key, layout };
        return;
      }
      for (const model of models.values()) {
        const index = model.bay.room.agents.findIndex((a) => a.key === key);
        if (index < 0) continue;
        dialogue = enterDialogue(model, index, layout, scrollX, scrollY);
        // Replace the old floor pixels in the same frame we move the canvas.
        if (snapshot.active) drawDialogue(dialogue.start, dialogue, true);
        document.body.classList.toggle("honey", true);
        break;
      }
    }
    if (!dialogue) return;
    if (!snapshot.reduced || !dialogue.framed || dialogue.returning) requestTick();
  }
  function drawDialogue(t: number, view: NonNullable<typeof dialogue>, forceDraw = false) {
    const { person, agent, origin, layout, returning } = view;
    const { actor, desk } = person.actorPool;
    const progress = snapshot.reduced ? 1 : go(t - view.start, 0, focusDuration);
    const k = returning ? 1 - progress : progress;
    if (returning && progress === 1) {
      view.model.root.add(actor.site, desk);
      desk.position.copy(view.position);
      desk.scale.setScalar(actor.size * person.size);
      person.posed = false;
      labs.visible = true;
      if (view.still) {
        view.still.width = view.still.height = 0;
        view.still.remove();
      }
      floor.insertBefore(canvas, peopleLayer);
      document.body.inert = false;
      dialogue = undefined;
      drawLeft = drawTop = NaN;
      suppressTick = true;
      if (pendingUpdate) api.update(snapshot);
      if (resizePending) resize();
      suppressTick = false;
      sizeCanvas(width + 2 * padX, height + 2 * padY);
      return false;
    }
    let needsDraw = forceDraw || view.dirty;
    if (!view.framed || returning) {
      const compact = k === 1;
      const size = Math.max(0.01, Math.min(layout.width / 131, layout.height / 125));
      const zoom = mix(origin.scale, size * (0.915 / actor.size), k);
      const targetX = layout.x + layout.width / 2;
      const targetY = layout.y + layout.height * 0.76;
      const w = compact ? Math.ceil(size * 131) : width + 2 * padX;
      const h = compact ? Math.ceil(size * 125) : height + 2 * padY;
      const x = compact ? Math.round(targetX - w / 2) : -padX;
      const y = compact ? Math.round(targetY - h * 0.76) : -padY;
      if (sizeCanvas(w, h)) needsDraw = true;
      if (x !== view.tx || y !== view.ty) {
        view.tx = x;
        view.ty = y;
        canvas.style.transform = "translate3d(" + x + "px," + y + "px,0)";
      }
      const nextZoom = zoom / bufferScale;
      if (stage.camera.zoom !== nextZoom) {
        stage.camera.zoom = nextZoom;
        stage.camera.updateProjectionMatrix();
        needsDraw = true;
      }
      const posX = (mix(origin.x, targetX, k) - x - w / 2) / zoom;
      const posZ = (mix(origin.y, targetY, k) - y - h / 2) / (depth * zoom);
      if (!(Math.abs(posX - view.px) <= 1e-6 && Math.abs(posZ - view.pz) <= 1e-6)) {
        view.px = posX;
        view.pz = posZ;
        actor.site.position.set(posX, 0, posZ);
        desk.position.set(posX, 0, posZ);
        needsDraw = true;
      }
      view.framed = compact;
      view.settled = compact && !returning;
    }
    if (
      !needsDraw &&
      view.framed &&
      !returning &&
      (snapshot.reduced || t - last < 1 / 30 - 0.002)
    ) {
      return true;
    }
    view.dirty = false;
    desk.visible = agent.state !== "idle";
    const facing = agent.state === "attention" || agent.state === "done" ? 0 : desk.rotation.y;
    animTime = snapshot.reduced ? 0 : animTime + Math.min(0.1, t - last);
    lastAnim = last = t;
    actor.pose(animTime, agent.state, facing, person.identity, snapshot.reduced);
    stage.draw();
    return true;
  }
  function inBuffer(x: number, y: number) {
    return Math.abs(x - drawLeft) < padX * 0.37 && Math.abs(y - drawTop) < padY * 0.37;
  }
  function tick() {
    frame = 0;
    if (!snapshot?.active || document.hidden || !width || !height) return;
    const t = seconds();
    if (dialogue) {
      if (
        dialogue.framed &&
        !dialogue.returning &&
        !dialogue.dirty &&
        !snapshot.reduced &&
        t - last < 1 / 30 - 0.002
      ) {
        requestTick();
        return;
      }
      if (drawDialogue(t, dialogue)) {
        if (!snapshot.reduced) requestTick();
        return;
      }
    }
    // Native pan is independent of ambient animation. Redraw on a fresh scroll
    // sample as soon as it crosses the buffer threshold, even between poses.
    const scrollY = scrolling ? scroll.scrollTop : lastScrollY;
    const refreshPan = scrolling && !inBuffer(scroll.scrollLeft, scrollY);
    const fastPan =
      scrolling &&
      Math.abs(scrollY - lastScrollY) > 12 &&
      !departing.size &&
      !visits.size &&
      !settling;
    if (
      Number.isFinite(drawLeft) &&
      !pinchChanged &&
      !pinch?.released &&
      !glide &&
      !refreshPan &&
      !snapshot.reduced &&
      t - last < (fastPan ? 1 / 15 : 1 / 30) - 0.002
    ) {
      requestTick();
      return;
    }
    lastScrollY = scrollY;
    scrolling = false;
    pinchChanged = false;
    render(t);
    if (pendingFocus) focusAgent(pendingFocus.key, pendingFocus.layout, left, renderTop);
    if (snapshot.reduced || !bays.size) return;
    // Visible labs animate even when the thread snapshot and camera are stationary.
    if (visibleBays.length || glide || settling || departing.size || visits.size) requestTick();
  }
  function requestTick() {
    if (!frame && !suppressTick) frame = requestAnimationFrame(tick);
  }
  let bufferW = 0,
    bufferH = 0,
    bufferScale = 0;
  function sizeCanvas(w: number, h: number) {
    if (w === bufferW && h === bufferH && (dialogue || closeScale === bufferScale)) return false;
    if (w !== bufferW) {
      bufferW = w;
      canvas.style.width = w + "px";
    }
    if (h !== bufferH) {
      bufferH = h;
      canvas.style.height = h + "px";
    }
    bufferScale = closeScale;
    stage.resize(w, h, closeScale);
    return true;
  }
  function resize() {
    if (dialogue && !dialogue.returning && (dialogue.framed || dialogue.settled)) {
      resizePending = true;
      return;
    }
    resizePending = false;
    const nextWidth = scroll.clientWidth;
    const nextHeight = scroll.clientHeight;
    const nextLeft = snapshot?.left ?? 0;
    const nextRight = snapshot?.right ?? 0;
    if (
      !nextWidth ||
      !nextHeight ||
      (nextWidth === width &&
        nextHeight === height &&
        insetLeft === nextLeft &&
        insetRight === nextRight)
    )
      return;
    const ratio = scale / closeScale;
    const selected =
      width && height && snapshot ? nearest(insetLeft + usableWidth / 2, midY()) : undefined;
    scroll.removeEventListener("touchmove", movePinch);
    pinch = glide = undefined;
    width = nextWidth;
    height = nextHeight;
    insetLeft = nextLeft;
    insetRight = nextRight;
    usableWidth = Math.max(1, width - insetLeft - insetRight);
    zoomButton.style.right = insetRight + 12 + "px";
    const across = Math.max(1, Math.floor(usableWidth / 360));
    closeScale = Math.min(usableWidth / (pitch * across), 1.35);
    gridScale = Math.min(usableWidth / (Math.max(2, Math.floor(usableWidth / 190)) * pitch), 0.64);
    scale = overview ? gridScale : Math.max(gridScale, closeScale * ratio);
    layoutDirty = true;
    materializeBeforeRebuild = false;
    settling = false;
    // Reserve about two fast fling frames on each side, capped on large iPads.
    const maxArea = 7_500_000 / Math.min(devicePixelRatio, 2) ** 2;
    padX = Math.min(
      104,
      Math.ceil(width * 0.14),
      Math.max(36, Math.floor((maxArea / (height + 244) - width) / 2)),
    );
    padY = Math.min(
      258,
      Math.ceil(height * 0.4),
      Math.max(36, Math.floor((maxArea / (width + 2 * padX) - height) / 2)),
    );
    drawLeft = drawTop = NaN;
    const bufferWidth = width + 2 * padX;
    const bufferHeight = height + 2 * padY;
    if (selected) focus(scale, selected);
    // The tilted floor spans a much deeper frustum on tall, zoomed-out maps.
    const distance = bufferHeight / (2 * gridScale * depth) + 300;
    stage.camera.position.setLength(distance);
    stage.camera.far = 2 * distance;
    if (dialogue) {
      stage.camera.updateProjectionMatrix();
      dialogue.framed = false;
    } else sizeCanvas(bufferWidth, bufferHeight);
    requestTick();
  }
  window.addEventListener("resize", resize);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && dialogue) dialogue.dirty = true;
    requestTick();
  });
  scroll.addEventListener(
    "scroll",
    () => {
      if (dialogue) return;
      scrolling = true;
      requestTick();
    },
    { passive: true },
  );
  canvas.addEventListener("webglcontextlost", () => post({ type: "error" }));
  resize();
  const api = {
    focus(key: string | null, layout?: SpaceFocusLayout) {
      focusAgent(key, layout);
    },
    setSummaries(entries: readonly [string, string][]) {
      summaries = new Map(entries);
      if (snapshot?.active && !dialogue) requestTick();
    },
    setIcons(entries: readonly [string, string][]) {
      icons = new Map(entries);
      for (const model of models.values()) updateIcon(model.ringDom, model.bay.room);
    },
    pause() {
      if (snapshot) snapshot = { ...snapshot, active: false };
    },
    update(next: SpaceSnapshot) {
      guidesDirty = true;
      const wasActive = snapshot?.active ?? false;
      const reducedChanged = snapshot?.reduced !== next.reduced;
      if (reducedChanged) document.body.classList.toggle("reduced", next.reduced);
      if (next.reduced) visits.clear();
      snapshot = next;
      if (insetLeft !== (next.left ?? 0) || insetRight !== (next.right ?? 0)) resize();
      if (dialogue) {
        pendingUpdate = true;
        if (reducedChanged) pendingMotion = true;
        const { model, agent } = dialogue;
        const roomKey = model.bay.room.key;
        const nextAgent =
          next.rooms.find((r) => r.key === roomKey)?.agents.find((a) => a.key === agent.key) ??
          agent;
        const stateChanged = nextAgent.state !== dialogue.state;
        dialogue.agent = nextAgent;
        dialogue.state = nextAgent.state;
        if (stateChanged || reducedChanged || !wasActive) dialogue.dirty = true;
        if (
          !snapshot.reduced ||
          !wasActive ||
          reducedChanged ||
          stateChanged ||
          !dialogue.framed ||
          dialogue.returning
        )
          requestTick();
        return;
      }
      const motionChanged = reducedChanged || pendingMotion;
      pendingUpdate = false;
      pendingMotion = false;
      roomMap.clear();
      for (const room of next.rooms) roomMap.set(room.key, room);
      let layoutChanged = false;
      let refsChanged = false;
      for (const [key, bay] of bays) {
        const room = roomMap.get(key);
        if (bay.departure) {
          if (!room) bay.departure.removed = true;
          if (!bay.departure.removed || !room) continue;
          delete bay.departure;
          departing.delete(key);
          unmount(key);
        }
        if (!room) {
          unmount(key);
          departing.delete(key);
          bays.delete(key);
          layoutChanged = true;
          refsChanged = true;
          continue;
        }
        const prevAgents = bay.room.agents;
        const nextAgents = room.agents;
        let structureChanged = prevAgents.length !== nextAgents.length;
        if (!structureChanged) {
          for (let i = 0; i < nextAgents.length; i++) {
            if (prevAgents[i]?.key !== nextAgents[i]!.key) {
              structureChanged = true;
              break;
            }
          }
        }
        if (structureChanged) {
          unmount(key);
          refsChanged = true;
        } else {
          const model = models.get(key);
          if (model) {
            if (bay.room.projectKey !== room.projectKey) updateIcon(model.ringDom, room);
            for (let i = 0; i < nextAgents.length; i++) {
              if (motionChanged || prevAgents[i]!.state !== nextAgents[i]!.state) {
                model.people[i]!.posed = false;
                model.people[i]!.needsReset ||= next.reduced;
              }
              if (prevAgents[i]!.activity !== nextAgents[i]!.activity) model.dirty = true;
            }
          }
        }
        if (bay.room.title !== room.title) {
          bay.plateHeight = 0;
          layoutChanged = true;
        }
        bay.room = room;
        const nextHeight = spacing(nextAgents.length);
        if (bay.height !== nextHeight) {
          bay.height = nextHeight;
          layoutChanged = true;
        }
      }
      const uses = teams.map(() => 0);
      for (const bay of bays.values()) uses[bay.tint]!++;
      for (const room of next.rooms) {
        if (bays.has(room.key)) continue;
        // Prefer the portrait family, distributing new bays without recoloring existing ones.
        const family = Math.floor(room.avatar / 6);
        let tint = family;
        for (let i = 1; i < teams.length; i++) {
          const candidate = (family + i) % teams.length;
          if (uses[candidate]! < uses[tint]!) tint = candidate;
        }
        uses[tint]!++;
        const index = serial++;
        bays.set(room.key, {
          room,
          tint,
          index,
          x: index % 2 ? 17 : -17,
          y: NaN,
          height: spacing(room.agents.length),
          plateHeight: 0,
          extraGap: 0,
          baseX: index % 2 ? 17 : -17,
          baseY: NaN,
          seenStamp: 0,
        });
        layoutChanged = true;
        refsChanged = true;
      }
      if (layoutChanged) {
        if (layoutBuilt) materializeBeforeRebuild = true;
        layoutDirty = true;
      }
      if (refsChanged) agentRefsDirty = true;
      for (const event of next.conversations) {
        if (seen.get(event.to) === event.at) continue;
        seen.set(event.to, event.at);
        const age = Date.now() - Date.parse(event.at);
        if (!next.reduced && age >= -5000 && age < 30000)
          visits.set(event.from, { target: event.to, start: seconds() });
      }
      requestTick();
    },
    depart(key: string) {
      const bay = bays.get(key);
      if (bay) {
        bay.departure = { start: seconds(), removed: false };
        guidesDirty = true;
        departing.add(key);
      }
      requestTick();
    },
  };
  return api;
}
let scene: ReturnType<typeof makeScene>;
export function start() {
  scene ??= makeScene();
  post({ type: "ready" });
}
export function setSummaries(entries: readonly [string, string][]) {
  scene.setSummaries(entries);
}

export function setIcons(entries: readonly [string, string][]) {
  scene.setIcons(entries);
}
export function update(snapshot: SpaceSnapshot) {
  scene.update(snapshot);
}
export function depart(key: string) {
  scene.depart(key);
}
export function pause() {
  scene.pause();
}
export function focus(key: string | null, layout?: SpaceFocusLayout) {
  scene.focus(key, layout);
}
