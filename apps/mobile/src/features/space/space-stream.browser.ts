import { makeFrontDesk } from "@t3tools/space/front-desk";
import { depth, go, mix, node, pulse } from "@t3tools/space/geometry";
import { makeLab } from "@t3tools/space/lab";
import { makeScientist } from "@t3tools/space/scientist";
import { makeWorkstation } from "@t3tools/space/workstation";
import { makeStage } from "@t3tools/space/space-stage";
import type {
  SpaceAgent,
  SpaceDesk,
  SpaceFocusLayout,
  SpaceRoom,
  SpaceSnapshot,
} from "./space-document";

import { teams } from "@t3tools/space/teams";
function post(event: object) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- The native WebView bridge takes one string.
  window.ReactNativeWebView.postMessage(JSON.stringify(event));
}

type Group3D = ReturnType<typeof node>;
type Slot = { x: number; y: number; size: number };
type Row = ReturnType<typeof createRow>;
type Pose = Parameters<ReturnType<typeof makeScientist>["pose"]>[1];
type DeskVisitor = {
  id: number;
  pair: ReturnType<typeof createActor>;
  seed: number;
  place: number;
  at: Slot;
  from: Slot;
  to: Slot;
  start: number;
  duration: number;
  glide: boolean;
  leaving: boolean;
  reset: boolean;
};
const seconds = () => performance.now() / 1000;
const entropy = (Math.random() * 0x100000000) >>> 0;

function identity(key: string) {
  let seed = entropy;
  for (let i = 0; i < key.length; i++) seed = Math.imul(seed ^ key.charCodeAt(i), 16777619);
  return seed >>> 0;
}

function element<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  className: string,
) {
  const child = document.createElement(tag);
  child.className = className;
  parent.append(child);
  return child;
}

function symbol(parent: HTMLElement, path: string) {
  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  icon.setAttribute("viewBox", "0 0 20 20");
  icon.setAttribute("aria-hidden", "true");
  const shape = document.createElementNS(ns, "path");
  shape.setAttribute("d", path);
  shape.setAttribute("stroke", "currentColor");
  shape.setAttribute("stroke-width", "1.6");
  shape.setAttribute("stroke-linecap", "round");
  shape.setAttribute("stroke-linejoin", "round");
  shape.setAttribute("fill", "none");
  icon.append(shape);
  parent.append(icon);
  return icon;
}

const bubbleClass: Record<Pose | "sleep", string> = {
  working: "bubble working",
  idle: "bubble idle",
  attention: "bubble attention",
  done: "bubble done",
  walk: "bubble walk",
  run: "bubble run",
  talk: "bubble talk",
  present: "bubble talk",
  ready: "bubble idle",
  pack: "bubble pack",
  listen: "bubble idle",
  nod: "bubble idle",
  shrug: "bubble idle",
  sleep: "bubble sleep",
};

const stateIcons: Partial<Record<SpaceAgent["tone"], string>> = {
  approval: "M10 3v8M10 16h.1",
  input: "M6.6 7.2Q6.8 3.6 10 3.6t3.4 3.2Q13.4 9 10 10.6V12M10 16h.1",
  failed: "M5 5l10 10M15 5L5 15",
  done: "M4 10.6l4 4L16 6",
};
const stateMarks: Partial<Record<SpaceAgent["tone"], string>> = {
  approval: "!",
  input: "?",
  failed: "×",
  done: "✓",
};

let rowTemplate: HTMLDivElement | undefined;
let personTemplate: HTMLButtonElement | undefined;

function buildRowTemplate() {
  if (rowTemplate) return rowTemplate;
  const container = document.createElement("div");
  container.className = "row";
  const open = element(container, "button", "open");
  element(open, "span", "title");
  const meta = element(open, "span", "meta");
  const project = element(meta, "span", "project");
  const icon = element(project, "img", "icon");
  icon.alt = "";
  icon.hidden = true;
  symbol(project, "M2 6V4.8Q2 3 4 3h3l2 2h7q2 0 2 2v8q0 2-2 2H4q-2 0-2-2Z M2 8h16");
  element(project, "b", "");
  const machine = element(meta, "span", "machine");
  symbol(machine, "M3 14V5Q3 3 5 3h10q2 0 2 2v9ZM1 16h18");
  element(machine, "b", "");
  element(meta, "span", "time");
  const caption = element(container, "div", "caption");
  caption.hidden = true;
  element(caption, "span", "");
  const more = element(container, "button", "more");
  symbol(more, "M4 10h.1M10 10h.1M16 10h.1").setAttribute("width", "22");
  element(open, "span", "state").hidden = true;
  const head = document.createElement("div");
  head.className = "head";
  head.hidden = true;
  head.setAttribute("role", "heading");
  head.setAttribute("aria-level", "2");
  element(head, "span", "");
  element(head, "b", "");
  container.prepend(head);
  return (rowTemplate = container);
}

function clonePerson() {
  if (!personTemplate) {
    personTemplate = document.createElement("button");
    personTemplate.className = "person";
    element(personTemplate, "span", "bubble").setAttribute("aria-hidden", "true");
  }
  const button = personTemplate.cloneNode(true) as HTMLButtonElement;
  return { button, bubble: button.firstElementChild as HTMLSpanElement };
}

function agentAria(agent: SpaceAgent) {
  return agent.title
    ? agent.activity
      ? agent.title + ", " + agent.activity
      : agent.title
    : (agent.activity ?? "");
}

function diffMap(prev: ReadonlyMap<string, string>, entries: readonly [string, string][]) {
  if (entries.length === prev.size) {
    let same = true;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!;
      if (prev.get(entry[0]) !== entry[1]) {
        same = false;
        break;
      }
    }
    if (same) return null;
  }
  const next = new Map<string, string>();
  const changed: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    const [k, v] = entries[i]!;
    next.set(k, v);
    if (prev.get(k) !== v) changed.push(k);
  }
  for (const k of prev.keys()) if (!next.has(k)) changed.push(k);
  return { next, changed };
}

function createRow(room: SpaceRoom, index: number, tint: number) {
  const container = buildRowTemplate().cloneNode(true) as HTMLDivElement;
  const team = teams[tint]!;
  container.style.setProperty("--wash", team.wash);
  container.style.setProperty("--ink", team.ink);
  const head = container.firstElementChild as HTMLDivElement;
  const open = head.nextElementSibling as HTMLButtonElement;
  const caption = open.nextElementSibling as HTMLDivElement;
  const more = caption.nextElementSibling as HTMLButtonElement;
  const title = open.firstElementChild as HTMLSpanElement;
  const meta = title.nextElementSibling as HTMLSpanElement;
  const project = meta.firstElementChild as HTMLSpanElement;
  const machine = project.nextElementSibling as HTMLSpanElement;
  const time = machine.nextElementSibling as HTMLSpanElement;
  const state = meta.nextElementSibling as HTMLSpanElement;
  const icon = project.firstElementChild as HTMLImageElement;
  const folder = icon.nextElementSibling as SVGSVGElement;
  const projectName = folder.nextElementSibling as HTMLElement;
  const host = (machine.firstElementChild as Element).nextElementSibling as HTMLElement;
  const summary = caption.firstElementChild as HTMLSpanElement;
  return {
    room,
    container,
    head,
    headName: head.firstElementChild as HTMLSpanElement,
    headCount: head.lastElementChild as HTMLElement,
    headHeight: 0,
    open,
    title,
    state,
    project,
    icon,
    folder,
    projectName,
    machine,
    host,
    time,
    caption,
    summary,
    more,
    index,
    tint,
    top: 0,
    height: 0,
    rig: { x: 0, y: 0, size: 0 },
    slots: [] as Slot[],
    overhead: -1,
    departure: null as { start: number; removed: boolean } | null,
    iconSrc: undefined as string | undefined,
    speaker: undefined as SpaceAgent | undefined,
    speakerIndex: -1,
    capHidden: true,
    capText: "",
    capState: "",
    capLeft: NaN,
    capTip: NaN,
    capBottom: "",
    capStart: 0,
    capEnd: 0,
    capWidth: NaN,
    openMinH: NaN,
    openPadBottom: NaN,
    openPadRight: NaN,
    extraLine: false,
    labHeight: 0,
    start: 0,
    rigWidth: 0,
    pitch: 0,
    lines: 0,
    cols: 0,
    size: 0,
    rigScale: 0,
    /** Index of the agent standing in front of their desk, or -1. */
    front: -1,
    nudge: 0,
    compact: false,
    layoutDirty: true,
    movedMark: 0,
    geomGen: 0,
    syncMark: 0,
    visMark: 0,
  };
}

function updateRowIcon(row: Row, icons: ReadonlyMap<string, string>) {
  const src = icons.get(row.room.projectKey);
  if (src === row.iconSrc) return;
  const had = Boolean(row.iconSrc);
  const has = Boolean(src);
  row.iconSrc = src;
  if (src) row.icon.src = src;
  if (has !== had) {
    row.icon.hidden = !has;
    row.folder.style.display = has ? "none" : "";
  }
}

function updateRow(row: Row, prev: SpaceRoom | undefined, menuLabel: string, menuChanged: boolean) {
  const { room } = row;
  let changed = false;
  const titleChanged = !prev || prev.title !== room.title;
  if (titleChanged) {
    if (prev || room.title) row.title.textContent = room.title;
    changed = true;
  }
  if (!prev || prev.projectTitle !== room.projectTitle) {
    if (prev ? !prev.projectTitle !== !room.projectTitle : !room.projectTitle)
      row.project.hidden = !room.projectTitle;
    if (prev || room.projectTitle) row.projectName.textContent = room.projectTitle;
    changed = true;
  }
  if (!prev || prev.environmentLabel !== room.environmentLabel) {
    if (prev ? !prev.environmentLabel !== !room.environmentLabel : !room.environmentLabel)
      row.machine.hidden = !room.environmentLabel;
    if (prev || room.environmentLabel) row.host.textContent = room.environmentLabel;
    changed = true;
  }
  if (!prev || prev.timeLabel !== room.timeLabel) {
    if (prev ? !prev.timeLabel !== !room.timeLabel : !room.timeLabel)
      row.time.hidden = !room.timeLabel;
    if (prev || room.timeLabel) row.time.textContent = room.timeLabel;
    changed = true;
  }
  if (!prev || prev.tone !== room.tone || prev.stateLabel !== room.stateLabel) {
    row.container.dataset.tone = room.tone;
    const icon = stateIcons[room.tone];
    row.state.hidden = !icon;
    row.state.replaceChildren();
    if (icon) {
      symbol(row.state, icon);
      row.state.append(room.stateLabel);
    }
    changed = true;
  }
  if (!prev || prev.section !== room.section) {
    row.container.dataset.section = room.section;
    changed = true;
  }
  if (titleChanged || menuChanged)
    row.more.setAttribute("aria-label", menuLabel + ", " + room.title);
  return changed;
}

function computeSpeaker(row: Row) {
  const list = row.room.agents;
  let fallback: SpaceAgent | undefined;
  let fallbackIndex = -1;
  for (let i = 0; i < list.length; i++) {
    const a = list[i]!;
    if (a.state === "attention") {
      row.speaker = a;
      row.speakerIndex = i;
      return;
    }
    if (!fallback && a.state !== "idle") {
      fallback = a;
      fallbackIndex = i;
    }
  }
  row.speaker = fallback;
  row.speakerIndex = fallbackIndex;
}

function syncCaption(row: Row, summaries: ReadonlyMap<string, string>) {
  const { speaker } = row;
  const summary = speaker ? summaries.get(speaker.key) : undefined;
  const previous = row.overhead;
  row.overhead = summary ? row.speakerIndex : -1;
  if (row.capHidden !== !summary) row.caption.hidden = row.capHidden = !summary;
  if (summary && speaker) {
    if (row.capText !== summary) row.summary.textContent = row.capText = summary;
    if (row.capState !== speaker.state) row.caption.dataset.state = row.capState = speaker.state;
    const tailX =
      row.start + row.rigWidth + ((row.overhead % row.cols) + 0.56) * row.pitch + row.nudge;
    const left = Math.max(
      row.capStart,
      Math.min(row.capEnd - row.capWidth, tailX - row.capWidth / 2),
    );
    const tip = Math.max(14, Math.min(row.capWidth - 14, tailX - left));
    const cs = row.caption.style;
    if (row.capLeft !== left) cs.left = (row.capLeft = left) + "px";
    if (row.capTip !== tip) cs.setProperty("--tip", (row.capTip = tip) + "px");
  }
  return previous !== row.overhead;
}

const benchSpacing = 78;
const personHeight = (index: number, size: number) => size * (index ? 61 : 78);

function agentSize(row: Row, index: number) {
  const { size, lines, front } = row;
  const seated = index === 0 ? size : Math.min(size, lines > 1 ? 0.64 : 0.77);
  return index === front ? seated * (row.room.agents.length > 1 ? 1.4 : 1.32) : seated;
}

// Group the scientists horizontally. A second bench keeps large teams individually tappable.
function arrange(
  row: Row,
  right: number,
  available: number,
  wide: boolean,
  summaries: ReadonlyMap<string, string>,
) {
  const { section } = row.room;
  const count = row.room.agents.length;
  const compact = section === "idle" && count === 1;
  const ahead = section === "attention" || section === "done";
  const inset = count === 1 ? 35 : 18;
  const minLab = 44 * count + 36 + inset;
  const extraLine = !wide && (count > 3 || minLab + 142 > available);
  const space = extraLine
    ? available
    : wide
      ? Math.min(available * 0.56, available - 282)
      : Math.max(minLab, Math.min(210, available * 0.45 + (count > 1 ? 16 : 0)));
  const maxColumns = Math.max(1, Math.floor((space - 36 - inset) / 44));
  const lines = Math.ceil(count / maxColumns);
  const cols = Math.ceil(count / lines);
  const pitch = Math.min(wide ? 75 : 61, Math.max(44, (space - inset) / (cols + 1.25)));
  const rigWidth = Math.max(36, Math.min(wide ? 106 : 78, space - pitch * cols - inset));
  const rigScale = Math.min(0.47, rigWidth / 203);
  const size = compact
    ? 0.4
    : Math.min(section === "working" ? 0.56 : wide ? 0.76 : 0.69, pitch / 74);
  const labWidth = pitch * cols + rigWidth + inset;
  const start = right - labWidth;
  const benchHeight = section === "working" ? 112 : wide ? 124 : 116;
  const labHeight = compact
    ? 58
    : benchHeight +
      (count > 1 ? 16 : 0) +
      (lines - 1) * benchSpacing +
      (ahead ? (count > 1 ? 30 : 48) : 0);
  const os = row.open.style;
  if (row.openMinH !== labHeight) os.minHeight = (row.openMinH = labHeight) + "px";
  const padBottom = compact ? 0 : extraLine ? labHeight + 12 : 14;
  if (row.openPadBottom !== padBottom) os.paddingBottom = (row.openPadBottom = padBottom) + "px";
  const padRight = compact ? 104 : 22 + (extraLine ? 36 : labWidth + 8);
  if (row.openPadRight !== padRight) os.paddingRight = (row.openPadRight = padRight) + "px";
  row.extraLine = extraLine;
  row.labHeight = labHeight;
  row.start = start;
  row.rigWidth = rigWidth;
  row.pitch = pitch;
  row.lines = lines;
  row.cols = cols;
  row.size = size;
  row.rigScale = rigScale;
  row.front = ahead ? row.speakerIndex : -1;
  // Bring a lone scientist's robot and shadow in from the card's edge.
  row.nudge = compact ? 12 : ahead && count === 1 ? -12 : 0;
  if (row.compact !== compact) row.container.classList.toggle("compact", (row.compact = compact));
  row.layoutDirty = false;

  // Captions share the bench bounds, so changing the speaker never moves a tap target.
  row.capEnd = right - (extraLine ? 0 : 36);
  row.capStart = start - (ahead ? 12 : 0);
  const capWidth = Math.min(wide ? 214 : 180, row.capEnd - row.capStart);
  const capY =
    row.front >= 0 && lines === 1
      ? 30 + personHeight(row.front, agentSize(row, row.front))
      : labHeight - (section === "working" ? 38 : wide ? 32 : 29);
  const capBottom = extraLine
    ? capY + "px"
    : "calc(50% + " + (capY - (labHeight + row.headHeight) / 2) + "px)";
  if (row.capWidth !== capWidth) row.caption.style.width = (row.capWidth = capWidth) + "px";
  if (row.capBottom !== capBottom) row.caption.style.bottom = row.capBottom = capBottom;
  syncCaption(row, summaries);
}

function updateRowGeometry(row: Row) {
  const { extraLine, labHeight, start, rigWidth, rigScale, pitch, lines, cols, compact, nudge } =
    row;
  const spare = extraLine ? 0 : (row.height - row.headHeight - labHeight) / 2;
  const floorY = row.height - (compact ? 16 : 25) - spare;
  row.rig.x = start + rigWidth * 0.5 + 96 * rigScale;
  row.rig.y = floorY - 10 - ((lines - 1) * benchSpacing) / 2;
  row.rig.size = row.front >= 0 ? rigScale * 0.78 : rigScale;
  const count = row.room.agents.length;
  const slots = row.slots;
  if (slots.length !== count) slots.length = count;
  for (let i = 0; i < count; i++) {
    const line = Math.floor(i / cols);
    const col = i % cols;
    const x = start + rigWidth + (col + 0.56) * pitch + nudge;
    const y = floorY - (lines - 1 - line) * benchSpacing - (lines > 1 && i > 0 ? 4 : 0);
    const s = agentSize(row, i);
    const slot = slots[i];
    if (slot) {
      slot.x = x;
      slot.y = y;
      slot.size = s;
    } else {
      slots[i] = { x, y, size: s };
    }
  }
  row.geomGen++;
}

function createActor(root: Group3D, tint: number, face: number, lead: boolean) {
  const actor = makeScientist(root, teams[tint]!, face, lead);
  const desk = makeWorkstation(root, teams[tint]!, face);
  desk.rotation.y = -0.45;
  return { actor, desk };
}

function makeScene() {
  const canvas = document.querySelector("canvas")!;
  const scroll = document.getElementById("scroll")!;
  const people = document.getElementById("people")!;
  const floor = document.getElementById("floor")!;
  const honey = document.getElementById("honey")!;
  const empty = document.getElementById("empty")!;
  const path = document.getElementById("path")!;
  const stage = makeStage(canvas);
  const labs = node(stage.world);
  let snapshot: SpaceSnapshot;
  let summaries = new Map<string, string>();
  let icons = new Map<string, string>();
  const rows = new Map<string, Row>();
  const departing = new Set<Row>();
  const agents = new Map<string, { row: Row; index: number }>();
  const visits = new Map<string, { target: string; start: number }>();
  const seen = new Map<string, string>();
  const mounted = new Map<Row, ReturnType<typeof mount>>();
  const actors = new Map<number, ReturnType<typeof createActor>[]>();
  const rigs = new Map<number, { equipment: Group3D; lab: ReturnType<typeof makeLab> }[]>();
  const rowByEl = new WeakMap<Element, Row>();
  const personKey = new WeakMap<Element, string>();
  let ordered: Row[] = [];
  let scratchOrdered: Row[] = [];
  const dirtyLayoutRows: Row[] = [];
  const dirtyAriaRows: Row[] = [];
  let serial = 0,
    markSeq = 0,
    renderTop = NaN,
    lastCanvasTop = NaN,
    width = 0,
    height = 0,
    pad = 0,
    layoutRight = 0,
    layoutAvailable = 0,
    layoutWide = false;
  let appliedTop = NaN,
    appliedLeft = NaN,
    appliedRight = NaN,
    appliedBottom = NaN,
    appliedFloorMinH = NaN,
    appliedReduced: boolean | null = null,
    appliedWide: boolean | null = null,
    appliedEmpty = "",
    appliedMenu = "",
    appliedEmptyHidden: boolean | null = null;
  let bufferWidth = 0,
    bufferHeight = 0,
    bufferScale = 0;
  let active = false,
    dirty = false,
    canvasDirty = true,
    frame = 0,
    last = -1,
    time = 0,
    publishedTop = NaN;
  let lastVisibleKeys: string[] = [];
  const nextVisibleKeys: string[] = [];
  let dialogue: ReturnType<typeof enter> | null = null;
  let desk: ReturnType<typeof openDesk> | null = null;
  let earlyDesk: SpaceDesk | null = null;
  let deskExit: { key: string; at: number; box: SpaceFocusLayout } | null = null;
  let counter: ReturnType<typeof makeFrontDesk> | undefined;
  let fading = 0;
  let settled = 0;
  const duration = 0.96;
  const presentation = 2.6;
  const popIn = 0.46;
  const walkOff = 0.62;
  const stepBack = 0.34;

  function openMenu(row: Row) {
    const bounds = row.more.getBoundingClientRect();
    post({
      type: "menu",
      key: row.room.key,
      x: bounds.left + bounds.width / 2,
      y: bounds.top + bounds.height / 2,
      tint: row.tint,
    });
  }

  floor.addEventListener("click", (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const more = target.closest(".more");
    if (more) {
      const row = more.parentElement ? rowByEl.get(more.parentElement) : undefined;
      if (row) openMenu(row);
      return;
    }
    const open = target.closest(".open");
    if (open) {
      const row = open.parentElement ? rowByEl.get(open.parentElement) : undefined;
      if (row) post({ type: "open", key: row.room.key });
    }
  });
  floor.addEventListener("contextmenu", (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const el = target.closest(".row");
    const row = el ? rowByEl.get(el) : undefined;
    if (row) {
      e.preventDefault();
      openMenu(row);
    }
  });
  people.addEventListener("click", (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const el = target.closest(".person");
    const key = el ? personKey.get(el) : undefined;
    if (key) post({ type: "open", key });
  });

  function mount(row: Row, target: ParentNode = people) {
    const root = node(labs);
    const variant = row.index % 4;
    const rigId = 4 * row.tint + variant;
    const rig = rigs.get(rigId)?.pop();
    const equipment = rig?.equipment ?? node(root);
    if (rig) root.add(equipment);
    const lab = rig?.lab ?? makeLab(equipment, teams[row.tint]!, variant, -1);
    const list = row.room.agents;
    const team = new Array<{
      pair: ReturnType<typeof createActor>;
      button: HTMLButtonElement;
      bubble: HTMLSpanElement;
      id: number;
      seed: number;
      reset: boolean;
      label: string;
      style: string;
      moved: boolean;
    }>(list.length);
    for (let i = 0; i < list.length; i++) {
      const agent = list[i]!;
      const tint = i === 0 ? Math.floor(row.room.avatar / 6) : row.tint;
      const face = (row.room.avatar + i) % 6;
      const id = (6 * tint + face) * 2 + Number(i === 0);
      const cached = actors.get(id)?.pop();
      const pair = cached ?? createActor(root, tint, face, i === 0);
      if (cached) root.add(pair.actor.site, pair.desk);
      const { button, bubble } = clonePerson();
      if (i === 0) button.classList.add("lead");
      personKey.set(button, agent.key);
      button.style.setProperty("--ink", teams[tint]!.ink);
      target.append(button);
      team[i] = {
        pair,
        button,
        bubble,
        id,
        seed: identity(agent.key),
        reset: true,
        label: "",
        style: "",
        moved: false,
      };
    }
    const model = {
      root,
      rigId,
      equipment,
      lab,
      team,
      packed: false,
      placedGen: -1,
      placedTop: NaN,
      // Only this team keeps moving while the floor is frozen in the conversation backdrop.
      dialogueTime: 0,
    };
    mounted.set(row, model);
    place(row, model);
    return model;
  }

  function place(row: Row, model: ReturnType<typeof mount>) {
    const geomChanged = model.placedGen !== row.geomGen;
    if (!geomChanged && model.placedTop === row.top) return;
    const team = model.team;
    const slots = row.slots;
    if (geomChanged) {
      const { rig } = row;
      model.equipment.position.set(rig.x, 0, rig.y / depth);
      model.equipment.scale.setScalar(rig.size);
      model.equipment.visible = !row.compact;
      const list = row.room.agents;
      for (let i = 0; i < team.length; i++) {
        const { button } = team[i]!;
        const { x, y, size } = slots[i]!;
        const h = Math.round(personHeight(i, size));
        button.setAttribute("aria-label", agentAria(list[i]!));
        button.style.left = x - 22 + "px";
        button.style.top = row.top + y - h + "px";
        button.style.height = Math.max(44, h + 8) + "px";
      }
      model.placedGen = row.geomGen;
    } else {
      for (let i = 0; i < team.length; i++) {
        const { y, size } = slots[i]!;
        team[i]!.button.style.top = row.top + y - Math.round(personHeight(i, size)) + "px";
      }
    }
    model.placedTop = row.top;
  }

  function unmount(row: Row) {
    const model = mounted.get(row);
    if (!model) return;
    mounted.delete(row);
    canvasDirty = true;
    const { root, team, rigId, lab, equipment } = model;
    root.removeFromParent();
    root.clear();
    if (!model.packed) {
      const pool = rigs.get(rigId) ?? [];
      if (!pool.length) {
        pool.push({ lab, equipment });
        rigs.set(rigId, pool);
      }
    }
    for (let i = 0; i < team.length; i++) {
      const { button, id, pair } = team[i]!;
      button.remove();
      const bucket = actors.get(id) ?? [];
      if (bucket.length < 2) {
        bucket.push(pair);
        actors.set(id, bucket);
      }
    }
  }

  function remove(row: Row) {
    unmount(row);
    departing.delete(row);
    rows.delete(row.room.key);
    for (let i = 0; i < row.room.agents.length; i++) {
      const key = row.room.agents[i]!.key;
      if (agents.get(key)?.row === row) agents.delete(key);
    }
    row.container.remove();
  }

  function applyNonSizingViewport() {
    if (appliedBottom !== snapshot.bottom) {
      appliedBottom = snapshot.bottom;
      floor.style.paddingBottom = snapshot.bottom + 10 + "px";
      scroll.style.scrollPaddingBottom = snapshot.bottom + "px";
      publishedTop = NaN;
    }
    if (appliedReduced !== snapshot.reduced) {
      appliedReduced = snapshot.reduced;
      floor.classList.toggle("reduced", snapshot.reduced);
    }
    if (appliedEmpty !== snapshot.emptyLabel) {
      appliedEmpty = snapshot.emptyLabel;
      empty.textContent = snapshot.emptyLabel;
    }
    const emptyHidden = ordered.length > 0;
    if (appliedEmptyHidden !== emptyHidden) {
      appliedEmptyHidden = emptyHidden;
      empty.hidden = emptyHidden;
    }
  }

  /** Names each section on its first row. Rows walking out never start a section of their own. */
  function syncHeadings() {
    const counts = { attention: 0, done: 0, working: 0, idle: 0 };
    for (const { room, departure } of ordered) if (!departure?.removed) counts[room.section]++;
    const named = new Set<SpaceRoom["section"]>();
    for (let i = 0; i < ordered.length; i++) {
      const row = ordered[i]!;
      const { section } = row.room;
      const leads = !named.has(section) && (!row.departure?.removed || row.headHeight > 0);
      const headHeight = !leads ? 0 : i === 0 ? 34 : 46;
      if (leads) {
        named.add(section);
        const name = snapshot.sections[section];
        const count = String(counts[section] || 1);
        if (row.headName.textContent !== name) row.headName.textContent = name;
        if (row.headCount.textContent !== count) row.headCount.textContent = count;
      }
      if (row.headHeight === headHeight) continue;
      row.headHeight = headHeight;
      row.head.hidden = !leads;
      row.container.style.setProperty("--head", headHeight + "px");
      if (!row.layoutDirty) {
        row.layoutDirty = true;
        dirtyLayoutRows.push(row);
      }
    }
  }

  function findAnchor(top: number, sorted: boolean) {
    if (dialogue?.row) return dialogue.row;
    if (top <= 0) return undefined;
    if (sorted) {
      const i = firstVisible(top);
      const r = ordered[i];
      return r && r.height > 0 && r.top <= top ? r : undefined;
    }
    let nearest: Row | undefined;
    for (let i = 0; i < ordered.length; i++) {
      const r = ordered[i]!;
      // Following a chat to its new section would carry the reader away from their place.
      if (r.height === 0 || r.top + r.height <= top || r.movedMark === markSeq) continue;
      if (!nearest || r.top < nearest.top) nearest = r;
    }
    return nearest;
  }

  function layout() {
    const top = scroll.scrollTop;
    const anchor = findAnchor(top, false);
    const before = anchor?.top;
    publishedTop = NaN;
    const nextTop = Math.max(0, snapshot.top);
    if (appliedTop !== nextTop) {
      appliedTop = nextTop;
      scroll.style.top = nextTop + "px";
    }
    width = scroll.clientWidth;
    height = scroll.clientHeight;
    pad = Math.max(72, Math.min(235, Math.floor((1790000 / Math.max(1, width) - height) / 2)));
    renderTop = NaN;
    const nextLeft = snapshot.left ?? 0;
    const nextRight = snapshot.right ?? 0;
    const left = nextLeft + 22;
    const right = width - nextRight - 22;
    const available = right - left;
    const wide = available >= 550;
    layoutRight = right;
    layoutAvailable = available;
    layoutWide = wide;
    if (appliedWide !== wide) {
      appliedWide = wide;
      floor.classList.toggle("wide", wide);
      floor.classList.toggle("narrow", !wide);
    }
    if (appliedLeft !== nextLeft) {
      appliedLeft = nextLeft;
      floor.style.setProperty("--start", nextLeft + "px");
    }
    if (appliedRight !== nextRight) {
      appliedRight = nextRight;
      floor.style.setProperty("--end", nextRight + "px");
    }
    if (appliedFloorMinH !== height) {
      appliedFloorMinH = height;
      floor.style.minHeight = height + "px";
    }
    applyNonSizingViewport();
    for (let i = 0; i < ordered.length; i++) {
      arrange(ordered[i]!, right, available, wide, summaries);
    }
    for (let i = 0; i < ordered.length; i++) {
      const row = ordered[i]!;
      row.height = row.container.offsetHeight;
      row.top = row.container.offsetTop;
      updateRowGeometry(row);
    }
    if (anchor && before !== undefined && anchor.top !== before)
      scroll.scrollTop = top + anchor.top - before;
    dirty = true;
  }

  function layoutPartial(targets: Row[], orderChanged: boolean, unmountedAny: boolean) {
    const top = scroll.scrollTop;
    const anchor = findAnchor(top, !orderChanged);
    const before = anchor?.top;
    let anyDirtyMounted = false;
    for (let i = 0; i < targets.length; i++) {
      const row = targets[i]!;
      if (!row.layoutDirty || !rows.has(row.room.key)) continue;
      arrange(row, layoutRight, layoutAvailable, layoutWide, summaries);
      if (mounted.has(row)) anyDirtyMounted = true;
    }
    let anyHeightChanged = false;
    for (let i = 0; i < targets.length; i++) {
      const row = targets[i]!;
      if (!rows.has(row.room.key)) continue;
      const nextH = row.container.offsetHeight;
      if (nextH !== row.height) {
        row.height = nextH;
        anyHeightChanged = true;
      }
      updateRowGeometry(row);
      const model = mounted.get(row);
      if (model) {
        model.equipment.position.set(row.rig.x, 0, row.rig.y / depth);
        model.equipment.scale.setScalar(row.rig.size);
        model.equipment.visible = !row.compact;
      }
    }
    if (anyHeightChanged || orderChanged) {
      for (let i = 0; i < ordered.length; i++) ordered[i]!.top = ordered[i]!.container.offsetTop;
      if (anchor && before !== undefined && anchor.top !== before)
        scroll.scrollTop = top + anchor.top - before;
      renderTop = NaN;
      publishedTop = NaN;
      dirty = true;
    } else if (unmountedAny) {
      renderTop = NaN;
      dirty = true;
    } else if (anyDirtyMounted) {
      dirty = true;
    }
  }

  function sync() {
    const previous = ordered;
    ordered = scratchOrdered;
    ordered.length = 0;
    scratchOrdered = previous;
    dirtyLayoutRows.length = 0;
    dirtyAriaRows.length = 0;
    const syncMark = ++markSeq;
    let visitedCount = 0;
    let orderChanged = false;
    let agentsChanged = false;
    let speakerChanged = false;
    let unmountedAny = false;
    let dirtyVisual = false;
    const srcRooms = snapshot.rooms;
    const menuLabel = snapshot.menuLabel;
    const menuChanged = menuLabel !== appliedMenu;
    appliedMenu = menuLabel;
    const hasSummaries = summaries.size > 0;
    for (let r = 0; r < srcRooms.length; r++) {
      const room = srcRooms[r]!;
      if (!room.agents.length) continue;
      const slot = previous[ordered.length];
      let row = slot && slot.room.key === room.key ? slot : rows.get(room.key);
      if (!row) {
        row = createRow(room, serial, serial % teams.length);
        serial++;
        rows.set(room.key, row);
        rowByEl.set(row.container, row);
        row.syncMark = syncMark;
        visitedCount++;
        computeSpeaker(row);
        updateRow(row, undefined, menuLabel, true);
        updateRowIcon(row, icons);
        orderChanged = agentsChanged = speakerChanged = true;
        dirtyLayoutRows.push(row);
        ordered.push(row);
        continue;
      }
      if (row.syncMark !== syncMark) {
        row.syncMark = syncMark;
        visitedCount++;
      }
      const isMounted = mounted.has(row);
      if (row.departure?.removed) {
        if (isMounted) unmountedAny = true;
        unmount(row);
        departing.delete(row);
        row.departure = null;
        orderChanged = true;
      }
      const prevRoom = row.room;
      if (prevRoom !== room) {
        const prevAgents = prevRoom.agents;
        const nextAgents = room.agents;
        let keysSame = prevAgents.length === nextAgents.length;
        let visualChanged = !keysSame;
        let ariaChanged = false;
        if (keysSame && prevAgents !== nextAgents) {
          for (let i = 0; i < nextAgents.length; i++) {
            const pa = prevAgents[i]!;
            const na = nextAgents[i]!;
            if (pa === na) continue;
            if (pa.key !== na.key) {
              keysSame = false;
              visualChanged = true;
              break;
            }
            if (pa.state !== na.state || pa.tone !== na.tone || pa.activity !== na.activity)
              visualChanged = true;
            if (pa.title !== na.title || pa.activity !== na.activity) ariaChanged = true;
          }
        }
        if (!keysSame) {
          if (isMounted) unmountedAny = true;
          unmount(row);
          agentsChanged = true;
          if (prevAgents.length !== nextAgents.length) row.layoutDirty = true;
        } else if (ariaChanged && isMounted) {
          dirtyAriaRows.push(row);
        }
        if (visualChanged && isMounted) dirtyVisual = true;
        row.room = room;
        if (!keysSame || visualChanged) {
          const prevSpeakerKey = row.speaker?.key;
          const prevSpeakerIndex = row.speakerIndex;
          computeSpeaker(row);
          if (row.speaker?.key !== prevSpeakerKey) speakerChanged = true;
          if (row.speakerIndex !== prevSpeakerIndex) row.layoutDirty = true;
        }
        if (updateRow(row, prevRoom, menuLabel, menuChanged)) row.layoutDirty = true;
        if (prevRoom.section !== room.section) row.movedMark = syncMark;
        if (prevRoom.projectKey !== room.projectKey) updateRowIcon(row, icons);
      } else if (menuChanged) {
        row.more.setAttribute("aria-label", menuLabel + ", " + room.title);
      }
      if (row.layoutDirty) dirtyLayoutRows.push(row);
      else if ((hasSummaries || !row.capHidden) && syncCaption(row, summaries) && isMounted) {
        dirtyVisual = true;
      }
      if (slot !== row) orderChanged = true;
      ordered.push(row);
    }
    if (visitedCount !== rows.size) {
      for (const row of rows.values()) {
        if (row.syncMark === syncMark) continue;
        if (row.departure) row.departure.removed = true;
        else {
          remove(row);
          orderChanged = agentsChanged = speakerChanged = true;
        }
      }
    }
    if (departing.size > 0) {
      for (const row of departing) {
        if (row.departure?.removed) {
          ordered.splice(previous.indexOf(row), 0, row);
          orderChanged = true;
        }
      }
    }
    if (ordered.length !== previous.length) orderChanged = true;
    syncHeadings();
    if (orderChanged) {
      let cursor = people.nextSibling;
      for (let i = 0; i < ordered.length;) {
        const row = ordered[i]!;
        if (row.container === cursor) {
          cursor = row.container.nextSibling;
          i++;
          continue;
        }
        if (!row.container.parentNode) {
          let j = i + 1;
          while (j < ordered.length && !ordered[j]!.container.parentNode) j++;
          if (j - i > 1) {
            const frag = document.createDocumentFragment();
            for (let k = i; k < j; k++) frag.append(ordered[k]!.container);
            floor.insertBefore(frag, cursor);
            cursor = ordered[j - 1]!.container.nextSibling;
            i = j;
            continue;
          }
        }
        floor.insertBefore(row.container, cursor);
        cursor = row.container.nextSibling;
        i++;
      }
    }
    if (agentsChanged) {
      agents.clear();
      for (let r = 0; r < ordered.length; r++) {
        const row = ordered[r]!;
        const list = row.room.agents;
        for (let index = 0; index < list.length; index++) {
          agents.set(list[index]!.key, { row, index });
        }
      }
      if (seen.size > 0) {
        for (const key of seen.keys()) if (!agents.has(key)) seen.delete(key);
      }
    }
    if (snapshot.conversations.length > 0) {
      const now = Date.now();
      for (let i = 0; i < snapshot.conversations.length; i++) {
        const event = snapshot.conversations[i]!;
        if (seen.get(event.to) === event.at) continue;
        seen.set(event.to, event.at);
        const age = now - Date.parse(event.at);
        if (!snapshot.reduced && age >= -5000 && age < 30000) {
          visits.set(event.from, { target: event.to, start: seconds() });
          dirtyVisual = true;
        }
      }
    }
    if (speakerChanged || orderChanged) publishedTop = NaN;
    for (let i = 0; i < dirtyAriaRows.length; i++) {
      const row = dirtyAriaRows[i]!;
      const model = mounted.get(row);
      if (model) {
        for (let j = 0; j < model.team.length; j++) {
          model.team[j]!.button.setAttribute("aria-label", agentAria(row.room.agents[j]!));
        }
      }
    }
    const nextTop = Math.max(0, snapshot.top);
    const nextLeft = snapshot.left ?? 0;
    const nextRight = snapshot.right ?? 0;
    if (
      width === 0 ||
      nextTop !== appliedTop ||
      nextLeft !== appliedLeft ||
      nextRight !== appliedRight ||
      (dialogue && (scroll.clientWidth !== width || scroll.clientHeight !== height))
    ) {
      layout();
    } else {
      applyNonSizingViewport();
      if (dirtyLayoutRows.length > 0 || orderChanged) {
        layoutPartial(dirtyLayoutRows, orderChanged, unmountedAny);
      } else if (unmountedAny) {
        renderTop = NaN;
        dirty = true;
      }
      if (dirtyVisual) dirty = true;
    }
  }

  function sizeCanvas(w: number, h: number, scale: number) {
    if (w === bufferWidth && h === bufferHeight && scale === bufferScale) return;
    bufferWidth = w;
    bufferHeight = h;
    bufferScale = scale;
    lastCanvasTop = NaN;
    canvasDirty = true;
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    const distance = h / (2 * scale * depth) + 500;
    stage.camera.position.setLength(distance);
    stage.camera.far = 2 * distance;
    stage.resize(w, h, scale);
  }

  function firstVisible(top: number) {
    let lo = 0,
      hi = ordered.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const row = ordered[mid]!;
      if (row.top + row.height <= top) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function publishVisible(top: number) {
    if (top === publishedTop) return;
    publishedTop = top;
    const bottom = top + height - snapshot.bottom;
    nextVisibleKeys.length = 0;
    for (let i = firstVisible(top); i < ordered.length && ordered[i]!.top < bottom; i++) {
      const speaker = ordered[i]!.speaker;
      if (speaker) nextVisibleKeys.push(speaker.key);
      if (nextVisibleKeys.length === 16) break;
    }
    let same = nextVisibleKeys.length === lastVisibleKeys.length;
    if (same) {
      for (let i = 0; i < nextVisibleKeys.length; i++) {
        if (nextVisibleKeys[i] !== lastVisibleKeys[i]) {
          same = false;
          break;
        }
      }
    }
    if (same) return;
    lastVisibleKeys = nextVisibleKeys.slice();
    post({ type: "visible", keys: lastVisibleKeys });
  }

  function drawRow(row: Row, model: ReturnType<typeof mount>, t: number) {
    const { root, team, lab } = model;
    root.position.set(-width / 2, 0, (row.top - renderTop - bufferHeight / 2) / depth);
    const clock = time + model.dialogueTime;
    lab.update(time);
    const exit = row.departure ? t - row.departure.start : -1;
    if (exit >= 0) {
      model.packed = true;
      lab.pack(exit, ((width - row.rig.x + 80) * go(exit, 1.85, 2.62)) / row.rig.size, 12);
    }
    // A shared distance preserves the spacing between runners as the team clears the row.
    const travel = width - row.slots[0]!.x + 46;
    const hasVisits = visits.size > 0;
    const list = row.room.agents;
    const slots = row.slots;
    for (let i = 0; i < team.length; i++) {
      const person = team[i]!;
      const { actor, desk } = person.pair;
      const agent = list[i]!;
      const slot = slots[i]!;
      let { x, y } = slot;
      let pose: Pose = agent.state;
      const look = pose === "attention" || pose === "done";
      let facing = look ? 0 : -0.45;
      let work = pose === "idle" || i === row.front ? 0 : 1;
      let label =
        pose === "working"
          ? i || (team.length > 1 && slot.size < 0.68)
            ? "•••"
            : (agent.activity ?? "•••")
          : (stateMarks[agent.tone] ?? "");
      let style: Pose | "sleep" = pose;
      const visit = hasVisits ? visits.get(agent.key) : undefined;
      const target = visit && agents.get(visit.target);
      const delay = Math.min(5, team.length - 1 - i) * 0.007;
      if (exit >= 0) {
        x += go(exit, 1.8 + delay, 2.55 + delay) * travel;
        work *= 1 - go(exit, 0.08, 0.68);
        facing = 1.33;
        pose = exit < 1.8 ? "pack" : "run";
        label = "";
      } else if (visit && target && !snapshot.reduced) {
        const age = t - visit.start;
        const dest = target.row.slots[target.index]!;
        const step = go(age, 0, 0.88) * go(age, 3.4, 2.52);
        const side = dest.x < x ? -1 : 1;
        x = mix(x, dest.x - side * 44, step);
        y = mix(y, target.row.top - row.top + dest.y, step);
        const talking = age > 0.88 && age < 2.52;
        pose = talking ? "talk" : "walk";
        facing = side * (age > 2.52 ? -1.23 : 1.12);
        label = talking ? "•••" : "";
      }
      desk.visible = work > 0;
      if (desk.visible) {
        desk.position.set(slot.x, 0, slot.y / depth);
        desk.scale.setScalar(actor.size * slot.size * work);
        if (desk.rotation.y !== -0.45) desk.rotation.y = -0.45;
      }
      actor.site.position.set(x, 0, y / depth);
      actor.site.scale.setScalar(slot.size);
      const sleep = actor.pose(clock, pose, facing, person.seed, person.reset);
      person.reset = false;
      if (sleep > 0.75 && pose === "idle") {
        label = "zZ";
        style = "sleep";
      }
      if (i === row.overhead && !visit) label = "";
      if (person.label !== label) {
        person.label = label;
        person.bubble.textContent = label;
        person.bubble.dataset.tone = agent.tone;
      }
      if (person.style !== style) {
        person.style = style;
        person.bubble.className = bubbleClass[style];
      }
      if (visit) {
        person.moved = true;
        person.button.style.transform = "translate(" + (x - slot.x) + "px," + (y - slot.y) + "px)";
      } else if (person.moved) {
        person.moved = false;
        person.button.style.transform = "";
      }
    }
  }

  // A link can arrive before the list loads, or target a settled or filtered thread.
  // Give it a scientist without inserting a row into the user's list.
  function detachedRow(key: string, avatar: number) {
    const row = createRow(
      {
        key,
        avatar,
        title: "",
        projectKey: "",
        projectTitle: "",
        environmentLabel: "",
        timeLabel: "",
        section: "idle",
        tone: "idle",
        stateLabel: "",
        agents: [{ key, title: "", state: "idle", tone: "idle" }],
      },
      0,
      Math.floor(avatar / 6),
    );
    row.slots.push({ x: width, y: 0, size: 1 });
    return row;
  }

  function freezeFloor(top: number) {
    const hidden: Group3D[] = [];
    if (visits.size === 0) {
      const minY = top - 120;
      const maxY = top + height + 120;
      for (const [r, m] of mounted) {
        if (!m.root.visible) continue;
        if (r.top + r.height < minY || r.top > maxY) {
          m.root.visible = false;
          hidden.push(m.root);
        } else if (r.top < top + 120 || r.top + r.height > top + height - 120) {
          const ey = r.top + r.rig.y;
          if (m.equipment.visible && (ey < minY || ey > maxY)) {
            m.equipment.visible = false;
            hidden.push(m.equipment);
          }
          const tTeam = m.team;
          const rSlots = r.slots;
          for (let i = 0; i < tTeam.length; i++) {
            const ay = r.top + rSlots[i]!.y;
            if (ay < top - 50 || ay > maxY) {
              const { actor, desk } = tTeam[i]!.pair;
              if (actor.site.visible) {
                actor.site.visible = false;
                hidden.push(actor.site);
              }
              if (desk.visible) {
                desk.visible = false;
                hidden.push(desk);
              }
            }
          }
        }
      }
    }
    stage.draw();
    for (let i = 0; i < hidden.length; i++) hidden[i]!.visible = true;
    const still = document.createElement("canvas");
    // Match the WebGL backing store so the frozen scenery stays as sharp as the live floor.
    const dprX = bufferWidth > 0 ? canvas.width / bufferWidth : 1;
    const dprY = bufferHeight > 0 ? canvas.height / bufferHeight : 1;
    still.width = Math.round(width * dprX);
    still.height = Math.round(height * dprY);
    still.style.width = width + "px";
    still.style.height = height + "px";
    still.style.transform = "translate3d(0," + top + "px,0)";
    const ctx = still.getContext("2d");
    if (ctx && bufferWidth > 0 && bufferHeight > 0) {
      const sy = Math.max(0, top - renderTop);
      const sh = Math.min(bufferHeight, top + height - renderTop) - sy;
      const sw = Math.min(width, bufferWidth);
      if (sh > 0 && sw > 0) {
        ctx.scale(dprX, dprY);
        ctx.drawImage(canvas, 0, sy * dprY, sw * dprX, sh * dprY, 0, sy + renderTop - top, sw, sh);
      }
    }
    floor.insertBefore(still, people);
    return still;
  }

  function enter(
    row: Row,
    index: number,
    key: string,
    box: SpaceFocusLayout,
    returning = false,
    // Someone who was just hired has not been at a desk yet.
    hired = false,
    // Where they already stand, for someone walking on from the front desk.
    from: SpaceFocusLayout | null = null,
  ) {
    clearFade();
    const top = scroll.scrollTop;
    const detached = !rows.has(row.room.key);
    const model =
      mounted.get(row) ?? mount(row, detached ? document.createDocumentFragment() : people);
    scroll.inert = true;
    const source = row.slots[index]!;
    const feet = row.top + source.y - top;
    scroll.style.transformOrigin = source.x + "px " + feet + "px";
    path.style.transformOrigin = source.x + "px 50%";
    row.container.classList.add("following");
    for (const {
      pair: { actor, desk },
      button,
    } of model.team) {
      stage.world.add(actor.site, desk);
      actor.site.visible = desk.visible = false;
      // Fade the bubbles like the caption; the actors leave the row with them.
      if (!snapshot.reduced) button.style.transition = "opacity .13s";
      button.style.opacity = "0";
    }

    // Freeze only the scenery. The same actors run from the row all the way into Honey.
    let still: HTMLCanvasElement | undefined;
    // Measure in the scroll box, which starts below the header. Any visible part of the actor runs.
    const reach = personHeight(index, source.size);
    const fromRow =
      !from && !detached && Number.isFinite(renderTop) && feet > 0 && feet - reach < height;
    if (!snapshot.reduced && (fromRow || (box.hold && Number.isFinite(renderTop)))) {
      still = freezeFloor(top);
    }
    labs.visible = false;
    document.body.append(canvas);
    const view = {
      row,
      index,
      key,
      model,
      layout: box,
      walk: from && {
        from: from.x + from.width * 0.5,
        focal: focalOf(from),
        start: seconds(),
        duration: 0.54,
      },
      feetX: (from ?? box).x + (from ?? box).width * 0.5,
      focal: focalOf(from ?? box),
      present: box.present ? NaN : null,
      // Coming in to present, they sit down once that is over.
      deskSince: box.present && !returning && !snapshot.reduced ? Infinity : 0,
      lift: from && { from: from.y + from.height * 0.76, start: seconds(), duration: 0.54 },
      pop: box.hold && detached && !snapshot.reduced ? seconds() : null,
      back: null as { from: number; start: number } | null,
      exit: null as { start: number; side: number } | null,
      hired,
      feetY: (from ?? box).y + (from ?? box).height * 0.76,
      originY: (appliedTop || 0) + feet - source.y,
      state: row.room.agents[index]!.state,
      detached,
      fromRow,
      progress: fromRow && !returning ? 0 : duration,
      arrived: false,
      returning,
      last: seconds(),
      still,
      snapshot,
      summaries,
      canvasTx: "",
      scrollOp: "",
      scrollHidden: false,
      honeyOp: "",
      honeyHidden: false,
      pathOp: "",
      pathHidden: false,
      boundsBox: null as SpaceFocusLayout | null,
      boundsW: 0,
      boundsH: 0,
      transitW: 0,
      transitH: 0,
    };
    // Draw the hero in the same task that moves the canvas, so no stale frame reaches the screen.
    lastCanvasTop = NaN;
    drawDialogue(view);
    return view;
  }

  function ramp(t: number) {
    return t <= 0 ? 0 : t < 0.105 ? (t * t) / 0.21 : t - 0.0525;
  }

  function focalOf(box: SpaceFocusLayout) {
    return Math.max(0.01, Math.min(box.width / 131, box.height / 125));
  }

  function drawDialogue(view: ReturnType<typeof enter>) {
    const { row, index, layout: box, originY, progress: p } = view;
    const source = row.slots[index]!;
    const y0 = originY + source.y;
    const now = seconds();
    const { hold } = box;
    const walk = view.walk;
    const step = walk && !snapshot.reduced ? go(now - walk.start, 0, walk.duration) : 1;
    if (step === 1) view.walk = null;
    const destination = box.x + box.width * 0.5;
    const from = walk?.from ?? destination;
    const back = view.back && !snapshot.reduced ? go(now - view.back.start, 0, stepBack) : 1;
    const backing = view.back && back < 0.9 ? Math.sign(destination - view.back.from) : 0;
    const restX = hold
      ? mix(view.back?.from ?? 0, destination, back)
      : mix(from, destination, step);
    if (back === 1) view.back = null;
    view.feetX = restX;
    const popAge = view.pop === null ? popIn : now - view.pop;
    if (popAge >= popIn) view.pop = null;
    const grown = popAge >= popIn ? 1 : 1 - Math.exp(-12 * popAge) * Math.cos(14 * popAge);
    const exit = view.exit;
    const gone = exit ? go(now - exit.start, 0.02, walkOff) : 0;
    const targetX = exit
      ? restX + gone * exit.side * ((exit.side < 0 ? restX : innerWidth - restX) + box.width)
      : restX;
    const lift = view.lift;
    const raised = lift && !snapshot.reduced ? go(seconds() - lift.start, 0, lift.duration) : 1;
    if (raised === 1) view.lift = null;
    const targetY = mix(lift?.from ?? view.feetY, box.y + box.height * 0.76, raised);
    view.feetY = targetY;
    const focal = mix(walk?.focal ?? view.focal, focalOf(box), step);
    view.focal = focal;
    const compact = p === duration;
    const widest = Math.max(walk?.focal ?? 0, focalOf(box));
    // A pop overshoots, so it needs a little more canvas.
    const compactW = Math.ceil(widest * (hold ? 196 : 158));
    const compactH = Math.ceil(widest * (hold ? 148 : 130));

    // Run and camera share one floor distance. Reversing the clock retraces the same path.
    const distance = 199 * (ramp(p - 0.075) - ramp(p - 0.655));
    const reframe = go(p, 0.425, 0.785);
    const lensAmp = innerWidth > 600 ? 0.47 : 0.3;
    const lens = 1 + lensAmp * go(p, 0.07, 0.49);
    const zoom = go(p, 0.485, 0.84);
    const camera = distance * lens - (targetX - source.x) * reframe;
    const baseX = source.x + (targetX - source.x) * reframe;
    const dy = (targetY - y0) * reframe;
    const spread = lens + zoom;
    const otherFade = go(p, 0.705, 0.485);
    const team = view.model.team;
    const slots = row.slots;
    let w = compactW;
    let h = compactH;
    let left = targetX - w / 2;
    let up = targetY - h * 0.76;
    if (!compact) {
      const vw = innerWidth;
      const vh = innerHeight;
      // Size once for the widest visible team snapshot so transit avoids full-screen MSAA and mid-run resizes.
      if (view.boundsBox !== box || view.boundsW !== vw || view.boundsH !== vh) {
        let maxSpanW = 0;
        let maxSpanH = 0;
        for (let s = 0; s <= 24; s++) {
          const sp = (s / 24) * duration;
          const sReframe = go(sp, 0.425, 0.785);
          const sLens = 1 + lensAmp * go(sp, 0.07, 0.49);
          const sZoom = go(sp, 0.485, 0.84);
          const sBaseX = source.x + (targetX - source.x) * sReframe;
          const sDy = (targetY - y0) * sReframe;
          const sSpread = sLens + sZoom;
          const sOther = go(sp, 0.705, 0.485);
          const sDesk = sp < 0.155 ? 199 * (ramp(sp - 0.075) - ramp(sp - 0.655)) * sLens : 0;
          let minX = vw;
          let maxX = 0;
          let minY = vh;
          let maxY = 0;
          for (let i = 0; i < team.length; i++) {
            const slot = slots[i]!;
            const actorSize = team[i]!.pair.actor.size;
            const sz =
              i === index
                ? mix(slot.size * sLens, (focal * 0.915) / actorSize, sZoom)
                : slot.size * sLens * sOther;
            if (sz <= 0.001) continue;
            const x = sBaseX + (slot.x - source.x) * sSpread;
            const y = y0 + (slot.y - source.y) * sLens + sDy;
            const unit = sz * actorSize;
            const buddy = i === 0 ? sz : 0;
            const padL = Math.max(78 * unit, 84 * buddy) + sDesk;
            const padR = Math.max(96 * unit, 106 * buddy);
            const padT = Math.max(115 * unit, 118 * buddy);
            const padB = Math.max(42 * unit, 42 * buddy);
            if (x - padL < minX) minX = x - padL;
            if (x + padR > maxX) maxX = x + padR;
            if (y - padT < minY) minY = y - padT;
            if (y + padB > maxY) maxY = y + padB;
          }
          if (minX < 0) minX = 0;
          if (maxX > vw) maxX = vw;
          if (minY < 0) minY = 0;
          if (maxY > vh) maxY = vh;
          if (maxX - minX > maxSpanW) maxSpanW = maxX - minX;
          if (maxY - minY > maxSpanH) maxSpanH = maxY - minY;
        }
        view.transitW = Math.max(1, Math.min(vw, Math.max(compactW, Math.ceil(maxSpanW + 4))));
        view.transitH = Math.max(1, Math.min(vh, Math.max(compactH, Math.ceil(maxSpanH + 4))));
        view.boundsBox = box;
        view.boundsW = vw;
        view.boundsH = vh;
      }
      const deskShift = p < 0.155 ? distance * lens : 0;
      let minX = vw;
      let maxX = 0;
      let minY = vh;
      let maxY = 0;
      for (let i = 0; i < team.length; i++) {
        if (i !== index && otherFade <= 0.001) continue;
        const slot = slots[i]!;
        const actorSize = team[i]!.pair.actor.size;
        const sz =
          i === index
            ? mix(slot.size * lens, (focal * 0.915) / actorSize, zoom)
            : slot.size * lens * otherFade;
        if (sz <= 0.001) continue;
        const x = baseX + (slot.x - source.x) * spread;
        const y = y0 + (slot.y - source.y) * lens + dy;
        const unit = sz * actorSize;
        const buddy = i === 0 ? sz : 0;
        const padL = Math.max(78 * unit, 84 * buddy) + deskShift;
        const padR = Math.max(96 * unit, 106 * buddy);
        const padT = Math.max(115 * unit, 118 * buddy);
        const padB = Math.max(42 * unit, 42 * buddy);
        if (x - padL < minX) minX = x - padL;
        if (x + padR > maxX) maxX = x + padR;
        if (y - padT < minY) minY = y - padT;
        if (y + padB > maxY) maxY = y + padB;
      }
      if (minX < 0) minX = 0;
      if (maxX > vw) maxX = vw;
      if (minY < 0) minY = 0;
      if (maxY > vh) maxY = vh;
      w = view.transitW;
      h = view.transitH;
      if (maxX - minX > w) view.transitW = w = Math.min(vw, Math.ceil(maxX - minX + 4));
      if (maxY - minY > h) view.transitH = h = Math.min(vh, Math.ceil(maxY - minY + 4));
      left = maxX > minX ? Math.max(0, Math.min(vw - w, Math.floor((minX + maxX - w) * 0.5))) : 0;
      up = maxY > minY ? Math.max(0, Math.min(vh - h, Math.floor((minY + maxY - h) * 0.5))) : 0;
    }
    sizeCanvas(w, h, 1);
    const transform = "translate3d(" + left + "px," + up + "px,0)";
    if (view.canvasTx !== transform) {
      view.canvasTx = transform;
      canvas.style.transform = transform;
    }

    if (!compact || !view.arrived || view.exit) {
      const veil = view.exit ? 1 - go(now - view.exit.start, 0.16, 0.54) : go(popAge, 0, 0.2);
      const scrollAlpha = compact ? 1 - veil : 1 - go(p, 0.38, 0.735);
      const scrollHidden = scrollAlpha === 0;
      if (scrollHidden !== view.scrollHidden) {
        view.scrollHidden = scrollHidden;
        scroll.style.visibility = scrollHidden ? "hidden" : "";
      }
      const scrollOp = String(scrollAlpha);
      if (scrollOp !== view.scrollOp) {
        view.scrollOp = scrollOp;
        scroll.style.opacity = scrollOp;
      }
      if (!scrollHidden) {
        // They pop up in front of the list, which stays where it is.
        scroll.style.transform = hold
          ? "none"
          : "translate3d(" + -camera + "px," + dy + "px,0) scale(" + lens + ")";
      }
      const honeyAlpha = compact ? veil : go(p, 0.29, 0.76);
      const honeyHidden = honeyAlpha === 0;
      if (honeyHidden !== view.honeyHidden) {
        view.honeyHidden = honeyHidden;
        honey.style.visibility = honeyHidden ? "hidden" : "";
      }
      const honeyOp = String(honeyAlpha);
      if (honeyOp !== view.honeyOp) {
        view.honeyOp = honeyOp;
        honey.style.opacity = honeyOp;
      }
      const pathAlpha = go(p, 0.09, 0.3) * go(p, 0.8, 0.53);
      const pathHidden = pathAlpha === 0;
      if (pathHidden !== view.pathHidden) {
        view.pathHidden = pathHidden;
        path.style.visibility = pathHidden ? "hidden" : "";
      }
      const pathOp = String(pathAlpha);
      if (pathOp !== view.pathOp) {
        view.pathOp = pathOp;
        path.style.opacity = pathOp;
      }
      if (!pathHidden) {
        path.style.transform =
          "translate3d(" + -camera + "px," + (y0 + dy - 27) + "px,0) scale(" + lens + ")";
      }
      if (compact && !view.returning && !view.walk && !view.exit && view.pop === null) {
        view.arrived = true;
        post({ type: "arrived", key: view.key });
      }
    }
    const running = (p > 0.02 && p < 0.765) || (walk && step < 0.94);
    const direction = (walk ? destination > from : !view.returning) ? 1 : -1;
    // Something new is on the page: turn to it once standing still, then go back to work.
    if (view.present !== null && !(view.present > 0) && compact && !running && !view.returning)
      view.present = seconds();
    if (view.present !== null && seconds() - view.present > presentation) view.present = null;
    // Coming in to present, they leave the desk until the presentation is over.
    if (view.deskSince === Infinity && view.present === null) view.deskSince = seconds();
    const presenting = view.present !== null && view.present > 0 && !snapshot.reduced;
    const halfW = w * 0.5;
    const halfH = h * 0.5;
    const baseDesk = go(p, 0.155, 0.01);
    const arriveDesk = view.hired || hold ? 0 : go(p, 0.745, 0.9);
    const deskShift = p < 0.155 ? distance * lens : 0;
    for (let i = 0; i < team.length; i++) {
      const person = team[i]!;
      const { actor, desk } = person.pair;
      const selected = i === index;
      if (!selected && otherFade === 0 && !actor.site.visible) continue;
      const slot = slots[i]!;
      const state = selected ? view.state : row.room.agents[i]!.state;
      const size = selected
        ? mix(slot.size * lens, (focal * 0.915) / actor.size, zoom) * Math.max(0.02, grown)
        : slot.size * lens * otherFade;
      actor.site.visible = size > 0.001;
      if (!actor.site.visible) {
        desk.visible = false;
        continue;
      }
      const x = baseX + (slot.x - source.x) * spread;
      const y = y0 + (slot.y - source.y) * lens + dy;
      actor.site.position.set(x - left - halfW, 0, (y - up - halfH) / depth);
      actor.site.scale.setScalar(size);
      const facing = state === "attention" || state === "done" ? 0 : -0.45;
      const mood: Pose | undefined = view.exit
        ? "run"
        : hold && (backing ? "walk" : hold.mood === "wait" ? "ready" : hold.mood);
      actor.pose(
        time + view.model.dialogueTime,
        running
          ? "run"
          : (mood ??
              (box.hiring
                ? "talk"
                : selected && presenting
                  ? "present"
                  : view.hired && p > 0.7
                    ? "ready"
                    : state)),
        running
          ? direction * 1.43
          : view.exit
            ? view.exit.side * 1.43
            : hold
              ? hold.side * (hold.mood === "shrug" ? 0.2 : hold.mood === "nod" ? 0.3 : 0.38)
              : box.hiring
                ? 0.12
                : selected && presenting
                  ? 0.62
                  : facing,
        person.seed,
        person.reset || snapshot.reduced,
        walk
          ? (targetX - from) / (size * actor.size)
          : view.exit
            ? (targetX - restX) / (size * actor.size)
            : (direction * distance) / (slot.size * actor.size),
      );
      person.reset = false;
      const deskScale =
        (i === row.front ? 0 : baseDesk) +
        (selected ? arriveDesk * go(step, 0.86, 1) * go(seconds() - view.deskSince, 0, 0.24) : 0);
      desk.visible = state !== "idle" && deskScale > 0.001;
      if (desk.visible) {
        desk.position.copy(actor.site.position);
        if (deskShift) desk.position.x -= deskShift;
        desk.rotation.y = -0.45;
        desk.scale.setScalar(size * actor.size * deskScale);
      }
    }
    stage.draw();
  }

  function takeActor(id: number) {
    return (
      actors.get(id)?.pop() ??
      createActor(labs, Math.floor(id / 12), Math.floor(id / 2) % 6, id % 2 === 1)
    );
  }

  function releaseActor(id: number, pair: ReturnType<typeof createActor>) {
    pair.actor.site.removeFromParent();
    pair.desk.removeFromParent();
    pair.actor.site.visible = true;
    const bucket = actors.get(id) ?? [];
    if (bucket.length < 2) actors.set(id, [...bucket, pair]);
  }

  function clearFade() {
    clearTimeout(fading);
    scroll.style.transition = honey.style.transition = "";
  }

  // Both views share one canvas, so the outgoing one fades as a copy or as frozen scenery.
  function crossfade(open: boolean) {
    const ease = snapshot.reduced ? "" : "opacity .28s ease-in-out";
    if (ease) void scroll.offsetWidth;
    scroll.style.transition = honey.style.transition = ease;
    scroll.style.opacity = open ? "0" : "1";
    honey.style.opacity = open ? "1" : "0";
    fading = window.setTimeout(
      () => {
        clearFade();
        if (open) scroll.style.visibility = "hidden";
        else scroll.style.opacity = honey.style.opacity = "";
      },
      ease ? 300 : 0,
    );
  }

  /** The line trails off behind the counter, away from the edge people leave by. */
  function deskSlot({ x, y, scale }: SpaceDesk, place: number): Slot {
    if (place === 0) return { x, y, size: scale };
    const size = scale * [0.76, 0.64, 0.55][place - 1]!;
    return { x: x - scale * (66 + 21 * place), y: y - scale * (6 + 21 * place), size };
  }

  function walkTo(visitor: DeskVisitor, to: Slot, start: number, glide = false) {
    const { at } = visitor;
    const units = Math.hypot(to.x - at.x, to.y - at.y) / Math.max(at.size, to.size);
    visitor.from = { ...at };
    visitor.to = to;
    visitor.start = start;
    visitor.glide = glide;
    visitor.duration = snapshot.reduced
      ? 0
      : glide
        ? 0.28
        : Math.min(0.96, Math.max(0.4, units / 205));
    settled = Math.max(settled, start + visitor.duration + 0.1);
  }

  function openDesk(next: SpaceDesk) {
    clearFade();
    const top = scroll.scrollTop;
    const visible = Number.isFinite(renderTop) && !snapshot.reduced;
    const now = seconds();
    const view = {
      layout: next,
      visitors: new Map<string, DeskVisitor>(),
      // When the person in front reached the counter, and when they last changed their tune.
      arrived: null as { key: string; at: number } | null,
      moodAt: now,
      start: now,
      gathered: 0,
      edge: false,
    };
    settled = 0;
    const leaving: Group3D[] = [];
    for (const [place, { key }] of next.people.slice(0, 4).entries()) {
      const ref = agents.get(key);
      const slot = ref?.row.slots[ref.index];
      const seat = ref && mounted.get(ref.row)?.team[ref.index];
      const y = ref && slot ? ref.row.top + slot.y - top : -1;
      if (visible && seat && slot && y > 30 && y < height + 40) {
        view.visitors.set(
          key,
          visit(next, place, { x: slot.x, y: appliedTop + y, size: slot.size }),
        );
        leaving.push(seat.pair.actor.site);
      } else view.visitors.set(key, visit(next, place));
    }
    if (leaving.length > 0) view.gathered = settled;
    for (const { pair } of view.visitors.values()) leaving.push(pair.actor.site);
    // Those in view get up from their own lab, so they must not also be left sitting in it.
    for (const site of leaving) site.visible = false;
    const still = visible ? freezeFloor(top) : null;
    for (const site of leaving) site.visible = true;
    scroll.inert = true;
    labs.visible = false;
    counter ??= makeFrontDesk(stage.world);
    counter.desk.visible = true;
    document.body.append(canvas);
    crossfade(true);
    if (still) {
      window.setTimeout(() => {
        still.width = still.height = 0;
        still.remove();
      }, 320);
    }
    return view;
  }

  function visit(layout: SpaceDesk, place: number, from?: Slot): DeskVisitor {
    const { key, avatar } = layout.people[place]!;
    const ref = agents.get(key);
    const lead = !ref || ref.index === 0;
    const tint = lead ? Math.floor(avatar / 6) : ref.row.tint;
    const face = lead ? avatar % 6 : (ref.row.room.avatar + ref.index) % 6;
    const id = (6 * tint + face) * 2 + Number(lead);
    const pair = takeActor(id);
    stage.world.add(pair.actor.site);
    pair.desk.visible = false;
    const to = deskSlot(layout, place);
    const at = snapshot.reduced
      ? to
      : (from ?? { x: layout.stage.left - 60 * to.size, y: to.y, size: to.size });
    const visitor: DeskVisitor = {
      id,
      pair,
      seed: identity(key),
      place,
      at,
      from: at,
      to,
      start: 0,
      duration: 0,
      glide: false,
      leaving: false,
      reset: true,
    };
    walkTo(visitor, to, seconds() + 0.09 * place);
    return visitor;
  }

  function arrangeDesk(view: ReturnType<typeof openDesk>, next: SpaceDesk) {
    const { layout, visitors } = view;
    const now = seconds();
    const moved =
      layout.x !== next.x ||
      layout.y !== next.y ||
      layout.scale !== next.scale ||
      layout.stage.right !== next.stage.right;
    if (layout.mood !== next.mood) {
      view.moodAt = now;
      // The same person has another question.
      if (next.mood === "ask" && view.arrived) view.arrived.at = now;
      settled = Math.max(settled, now + 0.8);
    }
    view.layout = next;
    const people = next.people.slice(0, 4);
    const front = layout.people[0]?.key;
    const changed = front !== people[0]?.key;
    if (changed) view.arrived = null;
    for (const [key, visitor] of visitors) {
      if (visitor.leaving || people.some((person) => person.key === key)) continue;
      visitor.leaving = true;
      const { right, left } = next.stage;
      const size = visitor.at.size;
      // Answered people carry on to the right. Anyone the line has no room for backs out of it.
      const answered = visitor.place === 0 && layout.mood !== "ask";
      const x = answered ? right + 70 * size : left - 70 * size;
      walkTo(visitor, { x, y: visitor.at.y, size }, now);
    }
    for (const [place, { key }] of people.entries()) {
      const visitor = visitors.get(key);
      if (!visitor || visitor.leaving) {
        // Someone who just left can be back with another request before they are out of sight.
        if (visitor) releaseVisitor(view, key, visitor);
        visitors.set(key, visit(next, place));
        continue;
      }
      if (visitor.place === place && !moved) continue;
      // Give the last person room to clear the counter before the next one steps up.
      walkTo(
        visitor,
        deskSlot(next, place),
        now + (changed && !moved ? 0.16 + 0.07 * place : 0),
        moved && visitor.place === place,
      );
      visitor.place = place;
    }
  }

  function releaseVisitor(
    view: ReturnType<typeof openDesk>,
    key: string,
    { id, pair }: DeskVisitor,
  ) {
    view.visitors.delete(key);
    releaseActor(id, pair);
  }

  function drawDesk(view: ReturnType<typeof openDesk>, t: number) {
    const { layout, visitors } = view;
    // People run over from their labs, which can be anywhere on the screen.
    const { left, top, right, bottom, edge } =
      t < view.gathered
        ? { left: 0, top: 0, right: innerWidth, bottom: innerHeight, edge: false }
        : layout.stage;
    const w = Math.ceil(right - left);
    const h = Math.ceil(bottom - top);
    sizeCanvas(w, h, 1);
    canvas.style.transform = "translate3d(" + left + "px," + top + "px,0)";
    if (edge !== view.edge) {
      view.edge = edge;
      canvas.style.maskImage = edge
        ? "linear-gradient(90deg,black calc(100% - 38px),transparent)"
        : "";
    }
    const set = (group: Group3D, { x, y, size }: Slot) => {
      group.position.set(x - left - w / 2, 0, (y - top - h / 2) / depth);
      group.scale.setScalar(size);
    };
    const front = layout.people[0]?.key;
    for (const [key, visitor] of visitors) {
      const { pair, from, to, place, start, duration: length } = visitor;
      const p = length === 0 ? 1 : go(t, start, start + length);
      if (p === 1 && visitor.leaving) {
        releaseVisitor(view, key, visitor);
        continue;
      }
      // Joining the back of the line means going around behind everyone else.
      const around = place > 0 && to.x < from.x ? 26 * from.size * Math.sin(Math.PI * p) : 0;
      visitor.at = {
        x: mix(from.x, to.x, p),
        y: mix(from.y, to.y, p) - around,
        size: mix(from.size, to.size, p),
      };
      const { actor } = pair;
      const size = (visitor.at.size * 0.915) / actor.size;
      set(actor.site, { ...visitor.at, size });
      const side = to.x < from.x ? -1 : 1;
      const distance = Math.abs(visitor.at.x - from.x) / visitor.at.size;
      const running = Math.abs(to.x - from.x) / visitor.at.size > 105;
      let pose: Pose = "ready";
      let facing = place === 0 ? 0 : 0.34;
      if (p > 0.015 && p < 0.93 && !visitor.glide) {
        pose = running ? "run" : "walk";
        facing = side * (running ? 1.43 : 1.05);
      } else if (visitor.leaving) {
        facing = side * 1.05;
      } else if (key === front) {
        if (view.arrived?.key !== key && p > 0.9) {
          view.arrived = { key, at: t };
          settled = t + 1;
          post({ type: "desk", key });
        }
        const age = view.arrived ? t - view.arrived.at : 0;
        if (layout.mood === "yes") pose = "done";
        else if (layout.mood === "no") pose = t - view.moodAt < 0.8 ? "talk" : "ready";
        else if (age < 0.7) pose = "attention";
        else if (age < 1.7) pose = "talk";
      }
      actor.pose(
        time,
        pose,
        facing,
        visitor.seed,
        visitor.reset || snapshot.reduced,
        pose === "run" ? side * distance : undefined,
      );
      visitor.reset = false;
    }
    if (counter) {
      const raised = snapshot.reduced ? 1 : go(t, view.start, view.start + 0.34);
      set(counter.desk, { x: layout.x, y: layout.y, size: layout.scale * raised });
      const ring = view.arrived && !snapshot.reduced ? t - view.arrived.at : 9;
      counter.bell.scale.y = 1 - 0.34 * pulse(ring, 0.05, 0.3, 0.1);
      counter.bell.position.y = 37.5 + 4 * pulse(ring, 0.2, 0.52, 0.15);
    }
    stage.draw();
  }

  /** Puts the floor back. `follow` walks on into their conversation instead of fading here. */
  function closeDesk(view: ReturnType<typeof openDesk>, follow: string | null) {
    clearFade();
    const { visitors } = view;
    const hero = follow ? visitors.get(follow) : undefined;
    if (hero) {
      hero.pair.actor.site.visible = false;
      const { x, y, size } = hero.at;
      deskExit = {
        key: follow!,
        at: seconds(),
        box: { x: x - 65.5 * size, y: y - 95 * size, width: 131 * size, height: 125 * size },
      };
    }
    if (!snapshot.reduced) {
      stage.draw();
      const ghost = document.createElement("canvas");
      ghost.width = canvas.width;
      ghost.height = canvas.height;
      ghost.style.cssText = canvas.style.cssText;
      ghost.getContext("2d")?.drawImage(canvas, 0, 0);
      document.body.append(ghost);
      ghost.animate({ opacity: [1, 0] }, { duration: 240, fill: "forwards" }).onfinish = () => {
        ghost.width = ghost.height = 0;
        ghost.remove();
      };
    }
    for (const [key, visitor] of visitors) releaseVisitor(view, key, visitor);
    if (counter) counter.desk.visible = false;
    canvas.style.maskImage = "";
    labs.visible = true;
    floor.insertBefore(canvas, people);
    scroll.inert = false;
    scroll.style.visibility = "";
    desk = null;
    renderTop = NaN;
    // The floor sat out any fold or turn while the desk was open.
    if (scroll.clientWidth !== width || scroll.clientHeight !== height) width = 0;
    sync();
    drawFloor();
    crossfade(false);
  }

  function showDesk(next: SpaceDesk | null, follow: string | null) {
    if (!snapshot) {
      // A replaced WebView hears about the desk before its first floor.
      earlyDesk = next;
      return;
    }
    if (next) {
      if (desk) arrangeDesk(desk, next);
      else {
        hideHero();
        desk = openDesk(next);
      }
    } else if (desk) closeDesk(desk, follow);
    refresh();
  }

  function hideHero() {
    if (!dialogue) return;
    const view = dialogue;
    const { row, model, still } = view;
    for (const {
      pair: { actor, desk },
      button,
    } of model.team) {
      model.root.add(actor.site, desk);
      actor.site.visible = true;
      button.style.opacity = "";
    }
    row.container.classList.remove("following");
    if (view.detached) unmount(row);
    if (still) {
      still.width = still.height = 0;
      still.remove();
    }
    labs.visible = true;
    floor.insertBefore(canvas, people);
    scroll.inert = false;
    scroll.style.opacity =
      scroll.style.transform =
      scroll.style.visibility =
      honey.style.opacity =
      honey.style.visibility =
      path.style.opacity =
      path.style.visibility =
        "";
    if (snapshot !== view.snapshot) {
      sync();
    } else if (scroll.clientWidth !== width || scroll.clientHeight !== height) {
      layout();
    } else {
      if (summaries !== view.summaries) {
        for (const current of ordered) syncCaption(current, summaries);
      }
      dirty = true;
    }
    dialogue = null;
    renderTop = NaN;
  }

  function tick(ms: number) {
    frame = 0;
    if (!active || document.hidden || !snapshot) return;
    const t = ms / 1000;
    const moving = desk
      ? t < settled
      : dialogue &&
        (dialogue.progress < duration ||
          dialogue.returning ||
          dialogue.walk ||
          dialogue.lift ||
          dialogue.layout.hold);
    let top = scroll.scrollTop;
    const recenter =
      !dialogue &&
      !desk &&
      (!Number.isFinite(renderTop) || Math.abs(renderTop + pad - top) > pad * 0.43);
    if (!dirty && !moving && !recenter && last >= 0 && t - last < 1 / 30 - 0.002) {
      requestTick();
      return;
    }
    const step = snapshot.reduced ? 0 : Math.min(0.1, Math.max(0, t - last));
    dirty = false;
    last = t;
    if (desk) {
      time += step;
      lastCanvasTop = NaN;
      drawDesk(desk, t);
      if (!snapshot.reduced) requestTick();
      return;
    }
    if (dialogue) {
      const delta = Math.max(0, t - dialogue.last);
      dialogue.last = t;
      dialogue.progress =
        snapshot.reduced || !dialogue.fromRow
          ? dialogue.returning
            ? 0
            : duration
          : Math.min(
              duration,
              Math.max(0, dialogue.progress + delta * (dialogue.returning ? -1 : 1)),
            );
      if (
        (dialogue.returning && dialogue.progress === 0) ||
        (dialogue.exit && seconds() - dialogue.exit.start >= walkOff)
      ) {
        hideHero();
        top = scroll.scrollTop;
      }
    }
    if (dialogue) {
      dialogue.model.dialogueTime += step;
      lastCanvasTop = NaN;
      drawDialogue(dialogue);
    } else {
      time += step;
      if (departing.size > 0) {
        let removed = false;
        for (const row of departing) {
          if (row.departure && (t - row.departure.start > 2.65 || snapshot.reduced)) {
            if (row.departure.removed) {
              remove(row);
              removed = true;
            } else {
              unmount(row);
              departing.delete(row);
              row.departure = null;
              renderTop = NaN;
            }
          }
        }
        if (removed) {
          ordered = ordered.filter((row) => rows.has(row.room.key));
          applyNonSizingViewport();
          dirtyLayoutRows.length = 0;
          syncHeadings();
          layoutPartial(dirtyLayoutRows, true, false);
        }
      }
      if (visits.size > 0) {
        for (const [key, visit] of visits) if (t - visit.start > 3.4) visits.delete(key);
      }
      let frag: DocumentFragment | null = null;
      if (recenter || !Number.isFinite(renderTop)) {
        // Scroll the WebGL surface in the same compositor layer as the text, even between animation frames.
        renderTop = top - pad;
        sizeCanvas(width, height + 2 * pad, 1);
        if (renderTop !== lastCanvasTop) {
          lastCanvasTop = renderTop;
          canvas.style.transform = "translate3d(0," + renderTop + "px,0)";
        }
        const visMark = ++markSeq;
        const bottom = renderTop + bufferHeight;
        const lo = firstVisible(renderTop);
        let hi = lo;
        for (; hi < ordered.length && ordered[hi]!.top < bottom; hi++) {
          ordered[hi]!.visMark = visMark;
        }
        for (const row of mounted.keys()) {
          if (row.visMark !== visMark) unmount(row);
        }
        for (let i = lo; i < hi; i++) {
          const row = ordered[i]!;
          if (!mounted.has(row)) {
            frag ??= document.createDocumentFragment();
            mount(row, frag);
          }
        }
      }
      publishVisible(top);
      for (const [row, model] of mounted) {
        place(row, model);
        drawRow(row, model, t);
      }
      if (frag) people.append(frag);
      if (mounted.size > 0 || canvasDirty) {
        stage.draw();
        canvasDirty = mounted.size > 0;
      }
    }
    if (!snapshot.reduced) requestTick();
  }

  function requestTick() {
    if (active && !frame && !document.hidden) frame = requestAnimationFrame(tick);
  }
  function refresh() {
    dirty = true;
    requestTick();
  }
  function drawFloor() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    dirty = true;
    tick(performance.now());
  }
  scroll.addEventListener("scroll", requestTick, { passive: true });
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("resize", () => {
    if (dialogue || desk) {
      refresh();
      return;
    }
    if (!snapshot || (width === scroll.clientWidth && height === scroll.clientHeight)) return;
    layout();
    refresh();
  });
  return {
    update(next: SpaceSnapshot) {
      const wasActive = active;
      const wasReduced = snapshot?.reduced;
      const wasDirty = dirty;
      dirty = false;
      snapshot = next;
      active = next.active;
      if (dialogue) {
        const focused = dialogue;
        // A cold link can turn out to be a member of a different scientist's lab.
        if (
          focused.detached &&
          !focused.returning &&
          next.rooms.some(
            (room) => room.key !== focused.key && room.agents.some((a) => a.key === focused.key),
          )
        ) {
          hideHero();
          const ref = agents.get(focused.key);
          if (ref) dialogue = enter(ref.row, ref.index, focused.key, focused.layout);
          refresh();
          return;
        }
        const agent = next.rooms
          .find((r) => r.key === (focused.detached ? focused.key : focused.row.room.key))
          ?.agents.find((a) => a.key === focused.key);
        if (agent && focused.state !== agent.state) {
          focused.state = agent.state;
          dirty = true;
        }
      } else sync();
      if (wasDirty || dirty || (!wasActive && active) || wasReduced !== next.reduced) {
        refresh();
      } else if (Number.isNaN(publishedTop)) {
        requestTick();
      }
      if (earlyDesk) {
        showDesk(earlyDesk, null);
        earlyDesk = null;
      }
    },
    pause() {
      active = false;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    },
    setIcons(entries: readonly [string, string][]) {
      const diff = diffMap(icons, entries);
      if (!diff) return;
      icons = diff.next;
      if (!snapshot || diff.changed.length === 0) return;
      const changed = new Set(diff.changed);
      for (let i = 0; i < ordered.length; i++) {
        const row = ordered[i]!;
        if (changed.has(row.room.projectKey)) updateRowIcon(row, icons);
      }
    },
    setSummaries(entries: readonly [string, string][]) {
      const diff = diffMap(summaries, entries);
      if (!diff) return;
      summaries = diff.next;
      if (!snapshot || dialogue || diff.changed.length === 0) return;
      let redraw = false;
      for (let i = 0; i < diff.changed.length; i++) {
        const ref = agents.get(diff.changed[i]!);
        if (!ref || ref.index !== ref.row.speakerIndex) continue;
        if (syncCaption(ref.row, summaries) && mounted.has(ref.row)) redraw = true;
      }
      if (redraw) refresh();
    },
    desk: showDesk,
    focus(key: string | null, box?: SpaceFocusLayout, avatar = 0) {
      if (key && desk) closeDesk(desk, key);
      if (!key || !box) {
        const view = dialogue;
        if (!view || view.returning || view.exit) return;
        const { hold, hiring: _hiring, ...lane } = view.layout;
        // Honey hides the whole floor, so rebuild it unseen and run back to the list as it is now.
        if (
          view.arrived &&
          !snapshot.reduced &&
          snapshot.rooms.some((room) => room.agents.some((a) => a.key === view.key))
        ) {
          hideHero();
          const ref = agents.get(view.key);
          if (hold && ref) {
            const { top, height: tall } = ref.row;
            const from = scroll.scrollTop;
            if (top < from || top + tall > from + height - snapshot.bottom)
              scroll.scrollTop = Math.max(0, top - 8);
          }
          drawFloor();
          if (ref) dialogue = enter(ref.row, ref.index, view.key, lane, true, hold !== undefined);
        } else if (hold && !snapshot.reduced) {
          view.exit = { start: seconds(), side: -hold.side };
        } else {
          view.returning = true;
          view.arrived = false;
          view.last = seconds();
        }
      } else if (
        dialogue &&
        box.hold &&
        dialogue.layout.hiring === box.hiring &&
        dialogue.key !== key &&
        !dialogue.exit
      ) {
        // The job is taken: the same scientist now goes by the new thread's key.
        dialogue.key = key;
        dialogue.layout = box;
      } else if (
        dialogue?.layout.hiring &&
        !dialogue.exit &&
        (box.hiring
          ? // A held request that opens in the composer brings its scientist along.
            dialogue.layout.hold && !box.hold
          : key.endsWith(":" + dialogue.layout.hiring))
      ) {
        // Submission promotes the existing draft. Keep its scientist and walk into the reading lane.
        dialogue.walk = {
          from: dialogue.feetX,
          focal: dialogue.focal,
          start: seconds(),
          duration: 0.54,
        };
        dialogue.lift = { from: dialogue.feetY, start: dialogue.walk.start, duration: 0.54 };
        dialogue.layout = box;
        dialogue.key = key;
        dialogue.state =
          snapshot.rooms.find((room) => room.key === key)?.agents[0]?.state ?? "idle";
        dialogue.arrived = false;
        dialogue.returning = false;
      } else if (dialogue?.key === key) {
        // The keyboard reports its final height in one update, sometimes halfway through hiring.
        const settled = dialogue.progress === duration && !snapshot.reduced;
        const stride = Math.abs(box.x + box.width * 0.5 - dialogue.feetX);
        if (settled && stride > 40 && (box.present || dialogue.layout.present)) {
          // A page opened or closed beside the chat and moved the lane. Cross to it on foot.
          const pace = Math.min(0.92, 0.42 + stride / 760);
          dialogue.walk = {
            from: dialogue.feetX,
            focal: dialogue.focal,
            start: seconds(),
            duration: pace,
          };
          if (box.present) dialogue.deskSince = Infinity;
          // Turning the phone moves the lane far up or down. They run in at the new height instead
          // of climbing through the bubble.
          const height = box.y + box.height * 0.76;
          if (Math.abs(height - dialogue.feetY) > 160) dialogue.feetY = height;
          dialogue.lift = { from: dialogue.feetY, start: dialogue.walk.start, duration: pace };
        } else if (settled && dialogue.layout.height !== box.height) {
          dialogue.lift = { from: dialogue.feetY, start: seconds(), duration: 0.28 };
        }
        if (box.hold && box.x !== dialogue.layout.x)
          dialogue.back = { from: dialogue.feetX, start: seconds() };
        if (box.present !== dialogue.layout.present) dialogue.present = box.present ? NaN : null;
        dialogue.layout = box;
        dialogue.returning = false;
      } else {
        const switching = dialogue !== null;
        hideHero();
        // An update in this task can leave its layout undrawn. Draw it so the actor can leave its row.
        if (!switching && !Number.isFinite(renderTop)) drawFloor();
        const ref = agents.get(key);
        const from =
          !snapshot.reduced && deskExit?.key === key && seconds() - deskExit.at < 0.5
            ? deskExit.box
            : null;
        dialogue = enter(
          ref?.row ?? detachedRow(key, avatar),
          ref?.index ?? 0,
          key,
          box,
          false,
          false,
          from,
        );
      }
      refresh();
    },
    depart(key: string) {
      const row = rows.get(key);
      if (row) {
        row.departure = { start: seconds(), removed: false };
        departing.add(row);
      }
      refresh();
    },
  };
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
export function desk(next: SpaceDesk | null, follow: string | null = null) {
  scene.desk(next, follow);
}
export function focus(key: string | null, layout?: SpaceFocusLayout, avatar?: number) {
  scene.focus(key, layout, avatar);
}
