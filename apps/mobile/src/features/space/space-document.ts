export interface SpaceAgent {
  readonly key: string;
  readonly title: string;
  readonly state: "working" | "idle" | "attention" | "done";
  readonly activity?: string;
}
export interface SpaceFocusLayout {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface SpaceRoom {
  readonly avatar: number;
  readonly projectKey: string;
  readonly key: string;
  readonly title: string;
  readonly agents: readonly SpaceAgent[];
}
export interface SpaceSnapshot {
  readonly rooms: readonly SpaceRoom[];
  readonly conversations: readonly {
    readonly from: string;
    readonly to: string;
    readonly at: string;
  }[];
  readonly active: boolean;
  readonly reduced: boolean;
  readonly overviewLabel: string;
  readonly closeupLabel: string;
  readonly guideLabels: Readonly<Record<"top" | "bottom" | "left" | "right", string>>;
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
    if (event.type === "open") return { type: event.type, key: event.key } as const;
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
export function spaceDocument(script: string) {
  const safe = script.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
body{margin:0;font-family:-apple-system,system-ui,sans-serif;color:#192437;overflow:hidden;background:#f9f9ff}
body::before{content:"";position:fixed;inset:0;opacity:0;visibility:hidden;pointer-events:none;background:radial-gradient(ellipse at 16% 58%,#fff5ca66,#fff0c2ae 33%,#f5cf95d9 83%),linear-gradient(126deg,#ffeeb5c9,#cca27abb);transition:opacity .24s ease-out,visibility 0s .24s}
#scroll,#zoom,.guides{transition:opacity .24s ease-out}
body.honey::before{opacity:1;visibility:visible;transition-delay:0s}
body.honey>:is(#scroll,#zoom,.guides){opacity:0;visibility:hidden;transition:opacity .24s ease-in,visibility 0s .24s}
body.honey .done,body.honey .done::after{animation-play-state:paused}
body.reduced::before,body.reduced>:is(#scroll,#zoom,.guides){transition:none}
body>canvas{z-index:4}
#scroll{position:absolute;inset:0;overflow:auto;scrollbar-width:none;overscroll-behavior:none;overflow-anchor:none;touch-action:pan-x pan-y}
#floor{position:relative;overflow:clip}
#grid{position:absolute;left:0;pointer-events:none;background:linear-gradient(to top right,transparent calc(50% - 1px),#dfe6f0 50%,transparent calc(50% + 1px)) center top/186px 76px,linear-gradient(to top left,transparent calc(50% - 1px),#dfe6f0 50%,transparent calc(50% + 1px)) center top/122px 74px}
#people{position:absolute;inset:0;pointer-events:none;z-index:2}
canvas{display:block;position:absolute;top:0;left:0;pointer-events:none;z-index:1}
button{border:none;padding:0;position:absolute;cursor:pointer;color:inherit;font:inherit}
#zoom{z-index:3;right:12px;width:44px;height:44px;display:grid;place-items:center;background:transparent;color:#384767}
#zoom[hidden],#zoom.overview .grid,#zoom:not(.overview) .focus{display:none}
#zoom svg{position:relative;width:19px;height:19px}
#zoom::before{content:"";position:absolute;inset:4px;background:#ffffffed;border:1px solid #35446a18;box-shadow:0 2px 8px #1829561f,0 1px 2px #1829560d;border-radius:50%}
#zoom:active::before{background:#e7ecf8}
.guides{position:absolute;left:0;top:0;z-index:3;display:flex;height:60px;overflow:auto hidden;scrollbar-width:none;overscroll-behavior:contain;touch-action:pan-x;scroll-snap-type:x mandatory}
.guides[hidden]{display:none}
.guides.left,.guides.right{--direction:to bottom;width:60px;flex-direction:column;overflow:hidden auto;touch-action:pan-y;scroll-snap-type:y mandatory}
.guides.more-before{--start:transparent}
.guides.more-after{--end:transparent}
.guides.more-before,.guides.more-after{mask-image:linear-gradient(var(--direction,to right),var(--start,black),black 24px,black calc(100% - 24px),var(--end,black))}
.guide{-webkit-appearance:none;appearance:none;position:relative;overflow:visible;flex:0 0 var(--step);display:block;width:60px;height:60px;background:none;scroll-snap-align:start}
.guide span{position:absolute;top:50%;left:50%;margin:-16px;display:block;width:32px;height:32px;background:var(--wash) var(--portraits) no-repeat;background-size:600% 400%;border:1.75px solid var(--color);border-radius:50%;box-shadow:0 0 0 2px white,0 3px 8px #17264338}
.guide svg{display:block;position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:var(--step);height:var(--step);pointer-events:none}
.guide:active span{transform:scale(.91)}
.overview .pad::after{content:"";position:absolute;inset:-39px -10px -19px}
.overview .person{pointer-events:none}
.pad{left:0;top:0;width:342px;background:none;transform-origin:center;contain:layout style}
.pad:not(.cluster),.satellite{border:1.6px solid color-mix(in srgb,var(--color) 72%, transparent);border-radius:50%;background:color-mix(in srgb,var(--wash) 81%, transparent);transform-origin:center}
.satellite{position:absolute;left:0;width:100%}
.pad:not(.cluster)::before,.satellite::before{content:"";position:absolute;inset:6px 9px;border:1px solid color-mix(in srgb,var(--color) 50%, transparent);border-radius:50%}
.plate{position:absolute;display:flex;align-items:center;gap:8px;left:50%;top:calc(100% - 31px);transform:translateX(-50%);transform-origin:top;width:max-content;font-size:17px;line-height:20px;letter-spacing:-.32px;font-weight:700;border:2px solid var(--color,transparent);min-height:38px;border-radius:20px;padding:4px 14px 4px 4px;max-width:292px;background:white;box-shadow:0 2px 0 #203f632c}
.plate span{min-width:0;white-space:normal;overflow-wrap:anywhere;text-wrap:balance;text-align:center}
.plate img{width:26px;height:26px;flex:none;border-radius:5px;object-fit:contain;margin-left:2px}
.plate img[hidden]+span{margin-left:10px}
.pad:active .plate{background:var(--wash)}
.person{left:0;top:0;pointer-events:auto;display:flex;align-items:flex-start;justify-content:center;width:55px;height:77px;transform-origin:50% 100%;background:transparent;contain:layout style}
.person span{pointer-events:none;position:absolute;bottom:65px;padding:7px 11px;white-space:nowrap;max-width:140px;overflow:hidden;text-overflow:ellipsis;background:white;box-shadow:0 2px 9px #202d4824;border-radius:16px;font-size:13px;font-weight:640}
.person.lead span{bottom:84px}
.person.duo span{max-width:96px}
.person span:empty{display:none}
.person .ask{box-shadow:none;background:transparent;font-size:34px;font-weight:900;color:#ffad0c;line-height:1.05;padding:2px;-webkit-text-stroke:4px white;paint-order:stroke fill;filter:drop-shadow(0 2px 3px #98690035)}
.person .done{width:40px;height:40px;overflow:visible;border-radius:50%;padding:0;background:linear-gradient(#40db9f,#00976d);border:3px solid white;box-shadow:0 3px 6px #07584242,0 0 14px #12e694ad;display:grid;place-items:center;font-size:0;animation:arrive .54s cubic-bezier(.2,1.65,.4,1)}
.person .done::before{content:"";width:17px;height:9px;border-left:4px solid white;border-bottom:4px solid white;border-radius:2px;transform:translateY(-2px) rotate(-45deg)}
.person .done::after{content:"";position:absolute;inset:-6px;border:2px solid #13d598;opacity:0;border-radius:50%;animation:shine 2.4s ease-out 3}
@keyframes arrive{from{opacity:0;transform:translateY(11px) scale(.3)}}
@keyframes shine{0%{opacity:.85;transform:scale(.86)}45%,100%{opacity:0;transform:scale(1.5)}}
.reduced .person .done,.reduced .person .done::after{animation:none}
.reduced .person .done::after{display:none}
@keyframes speak{from{opacity:0;transform:translateY(5px) scale(.93)}to{opacity:1;transform:none}}
.person .caption{width:max-content;white-space:normal;overflow:visible;overflow-wrap:anywhere;line-height:15px;font-size:12px;padding:7px 10px;background:#fffdf5;color:#513421;border-radius:15px;transform-origin:bottom center;box-shadow:0 2px 8px #52351b20,inset 0 0 0 1px #fff}
.person .caption::after{content:"";position:absolute;width:9px;height:9px;bottom:-4px;left:calc(50% - 5px);transform:rotate(45deg);border-radius:2px;background:#fffdf5}
.person .caption.working::after{border-radius:50%;height:7px;width:7px;bottom:-8px;box-shadow:2px 6px 0 -1px #fffdf5,0 1px 2px #52351b20}
.person .caption.attention::before,.person .caption.done-summary::before{content:"!";display:grid;place-items:center;border-radius:50%;width:20px;height:20px;border:2px solid white;position:absolute;top:-10px;left:-7px;background:#ea9209;color:white;font-weight:900;font-size:15px;box-shadow:0 2px 6px #90550835}
.person .caption.done-summary::before{content:"✓";background:#08ac7c;box-shadow:0 0 10px #12e69499}
body:not(.reduced) .person .caption{animation:speak .23s ease-out}
.person.compact .caption{max-width:62px;padding:2px 4px;font-size:10px;line-height:11px;border-radius:9px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.person.compact .caption::after{display:none}
.person.compact .caption.attention{color:#9c5400;box-shadow:0 0 0 1.5px #ffbd52,0 2px 5px #59361c30}
.person.compact .caption.attention::before{display:none}
.person .sleep{background:none;box-shadow:none;letter-spacing:2px;font-size:16px;transform:rotate(-19deg);color:#687398}
.person .task{padding:3px 7px;color:var(--color);letter-spacing:1px}
.person.compact{height:54px}
.person.compact span{bottom:46px}
.person.compact .task{font-size:9px;padding:1px 4px;line-height:12px;letter-spacing:.4px}
.person.compact .ask{font-size:24px;-webkit-text-stroke:3px white;transform:translateX(17px) translateY(7px)}
.person.compact .sleep{font-size:13px;transform:translateX(-14px) rotate(-18deg)}
.person .reply{background:var(--color);color:white}
</style></head><body>
<template id="chevron"><svg viewBox="0 0 56 56" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<g><path d="M47 22l5 6-5 6" stroke="white" stroke-width="6"/><path d="M47 22l5 6-5 6" stroke="currentColor" stroke-width="3.25"/></g>
</svg></template>
<button id="zoom" hidden>
<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<g class="grid" fill="currentColor" stroke="none"><rect x="1.5" y="1.5" width="6.5" height="6.5" rx="1.2"/><rect x="12" y="1.5" width="6.5" height="6.5" rx="1.2"/><rect x="1.5" y="12" width="6.5" height="6.5" rx="1.2"/><rect x="12" y="12" width="6.5" height="6.5" rx="1.2"/></g>
<g class="focus"><circle cx="8.5" cy="8.5" r="6.75"/><path d="M13.5 13.5L18 18M5.5 8.5H11.5M8.5 5.5V11.5"/></g>
</svg></button>
<div id="scroll"><div id="floor"><div id="grid" aria-hidden="true"></div><canvas aria-hidden="true"></canvas><div id="people"></div></div></div><script>
function failed(){window.ReactNativeWebView.postMessage('{"type":"error"}')}
window.addEventListener("error",failed);window.addEventListener("unhandledrejection",failed);
${safe}
T3SpaceStream.start();
</script></body></html>`;
}
