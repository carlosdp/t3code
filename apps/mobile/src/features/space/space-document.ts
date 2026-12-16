export interface SpaceAgent {
  readonly key: string;
  readonly title: string;
  readonly state: "working" | "idle" | "attention";
  readonly activity?: string;
}
export interface SpaceRoom {
  readonly avatar: number;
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
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
body{margin:0;font-family:-apple-system,system-ui,sans-serif;color:#192437;overflow:hidden;background:#f9f9ff}
#scroll{position:absolute;inset:0;overflow:auto;scrollbar-width:none;overscroll-behavior:none;overflow-anchor:none;touch-action:pan-x pan-y}
#floor{position:relative;overflow:clip;background-image:repeating-linear-gradient(22deg,#dfe6f0 0 .75px,transparent 1px 70px),repeating-linear-gradient(-31deg,#dfe6f0 0 .75px,transparent 1px 63px)}
#people{position:absolute;inset:0;pointer-events:none;z-index:2}
canvas{display:block;position:absolute;top:0;left:0;pointer-events:none;z-index:1}
button{border:none;padding:0;position:absolute;cursor:pointer;color:inherit;font:inherit}
#zoom{z-index:3;right:12px;width:44px;height:44px;display:grid;place-items:center;background:transparent;color:#384767}
#zoom[hidden],#zoom.overview .grid,#zoom:not(.overview) .focus{display:none}
#zoom svg{position:relative;width:19px;height:19px}
#zoom::before{content:"";position:absolute;inset:4px;background:#ffffffed;border:1px solid #35446a18;box-shadow:0 2px 8px #1829561f,0 1px 2px #1829560d;border-radius:50%}
#zoom:active::before{background:#e7ecf8}
.overview .pad::after{content:"";position:absolute;inset:-39px -10px -19px}
.overview .person{pointer-events:none}
.pad{left:0;top:0;width:342px;background:none;transform-origin:center;contain:layout style}
.pad:not(.cluster),.satellite{border:1.6px solid color-mix(in srgb,var(--color) 72%, transparent);border-radius:50%;background:color-mix(in srgb,var(--wash) 81%, transparent);transform-origin:center}
.satellite{position:absolute;left:0;width:100%}
.pad:not(.cluster)::before,.satellite::before{content:"";position:absolute;inset:6px 9px;border:1px solid color-mix(in srgb,var(--color) 50%, transparent);border-radius:50%}
.plate{position:absolute;display:flex;align-items:center;gap:8px;left:50%;bottom:-7px;transform:translateX(-50%);transform-origin:bottom;width:max-content;font-size:17px;letter-spacing:-.32px;font-weight:700;border:2px solid var(--color);height:38px;border-radius:20px;padding:3px 14px 3px 4px;max-width:292px;background:white;box-shadow:0 2px 0 #203f632c}
.plate span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.plate svg{width:27px;height:27px;flex:none;background:var(--color);border-radius:50%;padding:4px}
.pad:active .plate{background:var(--wash)}
.person{left:0;top:0;pointer-events:auto;display:flex;align-items:flex-start;justify-content:center;width:55px;height:77px;transform-origin:50% 100%;background:transparent;contain:layout style}
.person span{pointer-events:none;position:absolute;bottom:65px;padding:7px 11px;white-space:nowrap;max-width:140px;overflow:hidden;text-overflow:ellipsis;background:white;box-shadow:0 2px 9px #202d4824;border-radius:16px;font-size:13px;font-weight:640}
.person.lead span{bottom:84px}
.person.duo span{max-width:96px}
.person span:empty{display:none}
.person .ask{box-shadow:none;background:transparent;font-size:34px;font-weight:900;color:#ffad0c;line-height:1.05;padding:2px;-webkit-text-stroke:4px white;paint-order:stroke fill;filter:drop-shadow(0 2px 3px #98690035)}
.person .sleep{background:none;box-shadow:none;letter-spacing:2px;font-size:16px;transform:rotate(-19deg);color:#687398}
.person .task{padding:3px 7px;color:var(--color);letter-spacing:1px}
.person.compact{height:54px}
.person.compact span{bottom:46px}
.person.compact .task{font-size:9px;padding:1px 4px;line-height:12px;letter-spacing:.4px}
.person.compact .ask{font-size:24px;-webkit-text-stroke:3px white;transform:translateX(17px) translateY(7px)}
.person.compact .sleep{font-size:13px;transform:translateX(-14px) rotate(-18deg)}
.person .reply{background:var(--color);color:white}
</style></head><body>
<button id="zoom" hidden>
<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<g class="grid" fill="currentColor" stroke="none"><rect x="1.5" y="1.5" width="6.5" height="6.5" rx="1.2"/><rect x="12" y="1.5" width="6.5" height="6.5" rx="1.2"/><rect x="1.5" y="12" width="6.5" height="6.5" rx="1.2"/><rect x="12" y="12" width="6.5" height="6.5" rx="1.2"/></g>
<g class="focus"><circle cx="8.5" cy="8.5" r="6.75"/><path d="M13.5 13.5L18 18M5.5 8.5H11.5M8.5 5.5V11.5"/></g>
</svg></button>
<div id="scroll"><div id="floor"><canvas aria-hidden="true"></canvas><div id="people"></div></div></div><script>
function failed(){window.ReactNativeWebView.postMessage('{"type":"error"}')}
window.addEventListener("error",failed);window.addEventListener("unhandledrejection",failed);
${safe}
T3SpaceStream.start();
</script></body></html>`;
}
