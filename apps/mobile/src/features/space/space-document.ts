import type { SpaceTone } from "./space-threads";

export interface SpaceAgent {
  readonly key: string;
  readonly title: string;
  readonly state: "working" | "idle" | "attention" | "done";
  readonly tone: SpaceTone;
  readonly activity?: string;
}
export interface SpaceHold {
  readonly mood: "listen" | "wait" | "nod" | "shrug";
  /** Which side of the scientist the speaker's thumb is on. */
  readonly side: 1 | -1;
}
export interface SpaceFocusLayout {
  readonly hiring?: string;
  /** Names what is on the page to the scientist's right. They present it each time it changes. */
  readonly present?: string;
  /** A hire spoken while holding New chat: they pop in beside the thumb instead of walking on. */
  readonly hold?: SpaceHold;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
/** Who stands at the front desk, first in line first, and where the stage puts them. */
export interface SpaceDesk {
  readonly people: readonly { readonly key: string; readonly avatar: number }[];
  readonly mood: "ask" | "yes" | "no";
  readonly stage: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    /** Leaving scientists dissolve here instead of running across the fold. */
    readonly edge: boolean;
  };
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}
export interface SpaceRoom {
  readonly avatar: number;
  readonly projectKey: string;
  readonly projectTitle: string;
  readonly environmentLabel: string;
  readonly timeLabel: string;
  readonly key: string;
  readonly title: string;
  readonly section: SpaceAgent["state"];
  readonly tone: SpaceTone;
  readonly stateLabel: string;
  readonly agents: readonly SpaceAgent[];
}
export interface SpaceSnapshot {
  /** Ordered by section. */
  readonly rooms: readonly SpaceRoom[];
  readonly sections: Readonly<Record<SpaceRoom["section"], string>>;
  readonly conversations: readonly {
    readonly from: string;
    readonly to: string;
    readonly at: string;
  }[];
  readonly active: boolean;
  readonly reduced: boolean;
  readonly menuLabel: string;
  readonly emptyLabel: string;
  readonly top: number;
  readonly left?: number;
  readonly right?: number;
  readonly bottom: number;
}
export function parseSpaceEvent(data: string) {
  try {
    const event: unknown = JSON.parse(data);
    if (!event || typeof event !== "object" || !("type" in event)) return null;
    if (event.type === "ready" || event.type === "error") return { type: event.type } as const;
    if (
      event.type === "visible" &&
      "keys" in event &&
      Array.isArray(event.keys) &&
      event.keys.length <= 16 &&
      event.keys.every((key): key is string => typeof key === "string")
    ) {
      return { type: event.type, keys: event.keys } as const;
    }
    if (!("key" in event) || typeof event.key !== "string") return null;
    if (event.type === "arrived" || event.type === "open" || event.type === "desk")
      return { type: event.type, key: event.key } as const;
    if (
      event.type === "menu" &&
      "x" in event &&
      "y" in event &&
      typeof event.x === "number" &&
      typeof event.y === "number" &&
      Number.isFinite(event.x) &&
      Number.isFinite(event.y)
    ) {
      const tint =
        "tint" in event && typeof event.tint === "number" && Number.isInteger(event.tint)
          ? event.tint
          : 0;
      return { type: event.type, key: event.key, tint, x: event.x, y: event.y } as const;
    }
  } catch {
    return null;
  }
  return null;
}
export function spaceDocument(script: string, dark = false) {
  const safe = script.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html class="${dark ? "dark" : ""}"><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
body{margin:0;font-family:-apple-system,system-ui,sans-serif;color:#1b2334;overflow:hidden;background:#f2f5f9}
#honey{position:fixed;inset:0;opacity:0;background:radial-gradient(ellipse at 16% 58%,#fff5ca66,#fff0c2ae 33%,#f5cf95d9 83%),linear-gradient(126deg,#ffeeb5c9,#cca27abb)}
#scroll{position:absolute;inset:0;overflow:auto;overscroll-behavior:none;overflow-anchor:none;touch-action:pan-y}
#floor{position:relative;padding-top:8px;overflow:clip;isolation:isolate}
#empty{position:absolute;inset:0 var(--end) 0 var(--start);align-content:center;text-align:center;color:#647185;padding:32px}
canvas{position:absolute;top:0;left:0;pointer-events:none;z-index:1;transform-origin:0 0}
button{color:inherit;padding:0;border:none;background:transparent;font:inherit;text-align:left;cursor:pointer;touch-action:pan-y}
[hidden]{display:none!important}
[data-tone]{--tone:#8a94a6;--toneink:#5a6577;--tonebg:#eef1f5;--ontone:#fff}
[data-tone=approval]{--tone:#f0940f;--toneink:#9a5200;--tonebg:#ffe9c7;--ontone:#2b1a00}
[data-tone=input]{--tone:#7f5bf0;--toneink:#6036c8;--tonebg:#e8e0ff}
[data-tone=failed]{--tone:#d93a4d;--toneink:#b3273b;--tonebg:#ffdfe1}
[data-tone=done]{--tone:#0a8763;--toneink:#00705a;--tonebg:#cff5e6}
.dark [data-tone]{--toneink:#b6c2d5;--tonebg:#262e3f}
.dark [data-tone=approval]{--tone:#ffb43d;--toneink:#ffcd66;--tonebg:#5a3b0c;--ontone:#2b1a00}
.dark [data-tone=input]{--tone:#a78bff;--toneink:#cbb5ff;--tonebg:#43308a;--ontone:#170a40}
.dark [data-tone=failed]{--tone:#ff7580;--toneink:#ffaaa4;--tonebg:#642430;--ontone:#35060b}
.dark [data-tone=done]{--tone:#35d3a4;--toneink:#71e4ca;--tonebg:#0c5344;--ontone:#00251b}
.row{--card:#fff;--head:0px;position:relative;contain:style;pointer-events:none;display:flex;flex-direction:column}
.dark .row{--card:#1c2230}
.row::before{content:"";position:absolute;inset:calc(4px + var(--head)) calc(var(--end) + 9px) 4px calc(var(--start) + 9px);background:var(--card);border-radius:22px;box-shadow:0 1px 3px #34465113}
.row:is([data-section=attention],[data-section=done])::before{background:radial-gradient(ellipse 118px 74px at calc(100% - 92px) calc(100% - 26px),color-mix(in srgb,var(--tone) 62%,var(--card)),transparent 100%),radial-gradient(ellipse 210px 190px at calc(100% - 70px) 60%,var(--tonebg),transparent),var(--card)}
.head{display:flex;align-items:flex-end;gap:8px;height:var(--head);padding:0 calc(var(--end) + 22px) 7px calc(var(--start) + 22px);font-size:20px;line-height:24px;font-weight:730;letter-spacing:-.5px}
.head b{font-size:13px;line-height:20px;min-width:20px;padding:0 6px;margin-bottom:1px;text-align:center;border-radius:12px;letter-spacing:0;font-variant-numeric:tabular-nums;background:#8a94a633}
[data-section=attention] .head b{background:#f0940f;color:#2b1a00}
[data-section=done] .head b{background:var(--tone);color:var(--ontone)}
.state{display:flex;align-items:center;gap:5px;font-size:13px;line-height:16px;font-weight:700;letter-spacing:-.15px;color:var(--toneink)}
.state svg{width:16px;height:16px;flex:none}
.state path{stroke-width:2.3}
.wide .state{font-size:15px;line-height:19px}
.open{display:flex;pointer-events:auto;flex-direction:column;justify-content:center;align-items:flex-start;position:relative;padding-top:14px;margin-left:var(--start);width:calc(100% - var(--start) - var(--end));padding-left:22px;contain:layout style;gap:7px}
.open:active{background:#6577960c}
.title{max-width:100%;font-size:17px;line-height:20px;font-weight:640;letter-spacing:-.36px;overflow-wrap:anywhere;white-space:pre-line;text-wrap:pretty}
.meta,.project,.machine,.time{display:flex;align-items:center;min-width:0}
.meta{width:100%;gap:4px 9px;flex-wrap:wrap;color:#677384;font-size:12px;font-weight:460;line-height:15px;letter-spacing:-.12px}
.meta span{max-width:100%;gap:5px}
.machine{flex:1 1 auto}
.meta b{white-space:nowrap;text-overflow:ellipsis;overflow:hidden;font-weight:inherit}
.meta img,.meta svg{width:14px;height:14px;flex:none;object-fit:contain;border-radius:3px}
.time{color:#788598;font-variant-numeric:tabular-nums}
.wide .title{font-size:19px;line-height:23px}
.wide .meta{font-size:14px;line-height:18px;gap:12px}
.wide .meta span{gap:6px}
.wide .project,.wide .machine{max-width:45%}
.wide .meta img,.wide .meta svg{width:16px;height:16px}
.wide .machine{flex:0 1 auto}
.wide .open{gap:9px}
.wide .time::before{content:"";height:3px;width:3px;border-radius:50%;background:#a3adbb;margin-right:4px}
.more{pointer-events:auto;position:absolute;right:calc(var(--end) + 9px);top:calc(4px + var(--head));z-index:3;height:44px;width:44px;color:#637082;display:grid;place-content:center;border-radius:50%}
.more path{stroke-width:3.3}
.narrow .project{flex-basis:100%}
.narrow .machine{flex:0 1 auto;max-width:calc(100% - 38px)}
.narrow .time::before{content:"";height:3px;width:3px;border-radius:50%;background:#a3adbb;margin-right:2px}
.more:active{background:#e9ecf2}
.compact::before{background:color-mix(in srgb,var(--card) 55%,transparent);box-shadow:none}
.compact :is(.project,.machine),#floor .compact .time::before{display:none}
.compact .open{flex-direction:row;align-items:center;justify-content:flex-start;padding-top:0;gap:10px}
.compact .title{font-size:15px;font-weight:520;opacity:.72;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.compact .meta{width:auto;flex:none}
#people{position:absolute;inset:0;pointer-events:none;z-index:2;contain:layout style}
.person{position:absolute;width:44px;pointer-events:auto;display:flex;justify-content:center;align-items:flex-start}
.bubble{pointer-events:none;position:absolute;bottom:100%;display:block;max-width:95px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-radius:16px;background:#fff;color:var(--ink);box-shadow:0 1px 5px #31486822;padding:2px 6px;font-size:10px;line-height:13px;font-weight:650}
.lead .bubble.working{right:0;max-width:87px}
.bubble:empty{display:none}
.bubble.attention,.bubble.done{padding:0;width:21px;line-height:21px;color:var(--ontone);text-align:center;font-weight:800;font-size:15px;background:var(--tone);box-shadow:0 0 0 2px white,0 1px 7px color-mix(in srgb,var(--tone) 43%,transparent)}
@keyframes arrive{0%{transform:translateY(6px) scale(.6);opacity:0}70%{transform:translateY(-2px) scale(1.14)}}
#floor:not(.reduced) .bubble:is(.done,.attention){animation:arrive .32s ease-out}
.bubble.sleep{color:#707e98;background:none;box-shadow:none;transform:rotate(-14deg);font-size:12px}
.caption{position:absolute;z-index:2;pointer-events:none;padding:3px 7px;background:white;box-shadow:0 2px 7px #28445e19,0 0 0 1px var(--wash);color:#2b3744;border-radius:17px;text-align:center;font-size:11.5px;line-height:14px;font-weight:540}
.wide .caption{font-size:13px;line-height:16px}
.caption::after{content:"";position:absolute;left:calc(var(--tip) - 5px);bottom:-4px;width:7px;height:7px;background:white;box-shadow:0 2px 2px #213c4620,7px 6px 0 -1px white,7px 7px 2px -1px #213c4630;border-radius:50%}
.caption span{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;text-wrap:pretty}
#floor:not(.reduced) .caption{transition:opacity .13s}
.following .caption{opacity:0}
#path{pointer-events:none;position:absolute;inset:0 auto auto 0;width:300%;height:54px;opacity:0;mask-image:linear-gradient(transparent,black 50%, transparent);background:repeating-linear-gradient(90deg,transparent 0 39px,#9f753b2a 39px 41px,transparent 41px 46px)}
.dark{color-scheme:dark}
.dark body{background:#10141d;color:#f1f4fa}
.dark #honey{background:radial-gradient(ellipse at 16% 58%,#63412b,#39291f 58%,#241b17)}
.dark #path{background:repeating-linear-gradient(90deg,transparent 0 39px,#ffd29933 39px 41px,transparent 41px 46px)}
.dark .meta,.dark .more,.dark #empty,.dark .bubble.sleep{color:#b6c2d5}
.dark .time{color:#a5b2c7}
.dark .more:active,.dark .open:active{background:#ffffff12}
.dark .bubble:not(.sleep,.attention,.done){background:#354055;color:color-mix(in srgb,var(--ink) 28%,white)}
.dark .bubble:is(.attention,.done){box-shadow:0 0 0 2px #1c2230,0 0 9px #0005}
.dark .caption{background:#354055;color:#f5f8ff;box-shadow:0 2px 7px #0004,0 0 0 1px #ffffff1f}
.dark .caption::after{background:#354055;box-shadow:0 2px 2px #0002,7px 6px 0 -1px #354055,7px 7px 2px -1px #0003}
#floor .caption:is([data-state=attention],[data-state=done]){background:var(--tone);color:var(--ontone);font-size:13px;line-height:16px;font-weight:680;padding:7px 11px;border-radius:15px;box-shadow:0 3px 12px color-mix(in srgb,var(--tone) 38%,transparent)}
#floor .caption:is([data-state=attention],[data-state=done])::after{background:var(--tone);width:10px;height:10px;border-radius:2px;transform:rotate(45deg);box-shadow:none}
.caption:is([data-state=attention],[data-state=done]) span{-webkit-line-clamp:3;text-wrap:balance}
</style></head><body>
<div id="honey"></div><div id="path"></div>
<div id="scroll"><div id="floor"><div id="empty"></div><canvas aria-hidden="true"></canvas><div id="people"></div></div></div><script>
function failed(){window.ReactNativeWebView.postMessage('{"type":"error"}')}
window.addEventListener("error",failed);window.addEventListener("unhandledrejection",failed);
${safe}
T3SpaceStream.start();
</script></body></html>`;
}
