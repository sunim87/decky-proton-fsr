export const css = `
.dfsr{color:#f1f6fc;font:normal 14px/1.4 "Motiva Sans","Malgun Gothic",sans-serif;letter-spacing:-.12px;text-align:left;padding:0 10px 22px;--mint:#61e4d5;--dim:#a4b9c9;--border:#ffffff15;--base:#101d29;--blue:#7fd9f7}
.dfsr *{box-sizing:border-box}
.dfsr .h,.dfsr .b{display:flex;align-items:center;gap:7px}
.dfsr .h>*{min-width:0}
.dfsr .stack{display:flex;flex-direction:column;gap:9px;min-width:0}
.dfsr .b{justify-content:center;background:#273b4b!important;color:inherit!important;margin:0!important;padding:0 10px!important;min-height:38px;min-width:0!important;width:100%;line-height:1.3!important;border:1px solid transparent!important;box-shadow:none!important;font-size:13px!important;font-weight:600!important;font-family:inherit!important;white-space:normal!important;cursor:pointer;border-radius:7px!important;transition:background-color .14s,color .14s}
.dfsr .b::before,.dfsr .b::after{display:none!important}
.dfsr .b:disabled,.dfsr .b.disabled{opacity:.44;cursor:default}
.dfsr .b>svg,.dfsr .h>svg{flex-shrink:0}
.dfsr .b.primary{background:linear-gradient(105deg,#0b776e,#0e647e)!important;border-color:#70f7e03d!important;color:white!important}
.dfsr .b.red{background:#572836!important;color:#ffbdc2!important}
.dfsr .b.tab,.dfsr .b.flat{background:transparent!important;color:var(--dim)!important}
.dfsr .b.tab{height:39px;padding:0 3px!important;flex:1}
.dfsr .tabs{background:#0c1620;border-radius:9px;padding:3px;gap:3px;margin-bottom:10px}
.dfsr .b.active{background:#1a4050!important;color:#92f4eb!important;border-color:#67dfec33!important}
.dfsr .b:not(:disabled):is(:hover,:focus,:focus-visible,.gpfocus,.gpfocuswithin){background:#d0fafb!important;color:#062532!important;border-color:#d0fafb!important;outline:none!important;box-shadow:0 0 0 2px #5ddbe766!important;position:relative;z-index:1}
.dfsr .b:is(:hover,:focus,.gpfocus,.gpfocuswithin) :is(.muted,.detail,.tag,.key,.hint,.pos,.badge){color:#103949!important}
.dfsr .b:is(:hover,:focus,.gpfocus,.gpfocuswithin) .tag{background:#0d68621a}
.dfsr .card{background:var(--base);border:1px solid var(--border);border-radius:10px;padding:7px 9px;min-width:0}
.dfsr .b.guide{height:auto!important;scroll-margin-block:10px;padding:7px 9px!important;background:var(--base)!important;border-color:var(--border)!important;border-radius:10px!important}
.dfsr .guide .hint{display:block}
.dfsr .card.main{background:radial-gradient(ellipse at 100% 0%,#114256a1,transparent 76%),linear-gradient(115deg,#10293a,#10212f);border-color:#558e9f54}
.dfsr .b.game{background:#1b2c3c!important;padding:8px 10px!important;min-height:48px;gap:10px;border-color:#ffffff0d!important}
.dfsr .gname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;display:block;font-weight:600}
.dfsr .grow{flex:1;min-width:0;text-align:left}
.dfsr .detail,.dfsr .muted,.dfsr .hint{font-size:12px;color:var(--dim);line-height:1.48;font-weight:400}
.dfsr .detail{display:block;font-size:11.5px}
.dfsr .buildVersion{overflow-wrap:anywhere;color:#abc9dc;font-variant-numeric:tabular-nums}
.dfsr .modelChoice{display:grid;grid-template-columns:7.2em minmax(0,1fr);align-items:center;gap:8px;padding:6px 0;word-break:keep-all}
.dfsr .modelChoice .detail{font-size:12.5px;line-height:1.4;color:#c0d5df}
.dfsr .pos{color:var(--mint)}
.dfsr .tag{color:var(--mint);font-size:11px;font-weight:600;line-height:19px;padding:0 6px;background:#41d3c61c;border-radius:4px;white-space:nowrap}
.dfsr .key{color:#88e6ed;font-size:13px;white-space:nowrap}
.dfsr .heading{font-size:14px;font-weight:650;min-height:29px;padding:2px 3px}
.dfsr .b.line{padding:0 4px!important;min-height:38px;background:transparent!important;font-weight:500!important;text-align:left!important;gap:6px}
.dfsr .b.line.title{font-size:15px!important;font-weight:650!important;min-height:37px}
.dfsr .b.line.thin{min-height:32px;font-size:12px!important}
.dfsr .rule{border-top:1px solid var(--border);margin:3px 1px}
.dfsr .sw{width:32px;height:18px;border-radius:12px;padding:3px;background:#607080;flex:none;display:flex;align-items:center}
.dfsr .sw:after{content:"";height:12px;width:12px;border-radius:100%;background:white}
.dfsr .sw.on{background:#3bd3c2;justify-content:flex-end}
.dfsr .sw.on:after{background:#063237}
.dfsr .seg{background:#0b151e;border-radius:7px;gap:2px;padding:3px;margin:5px 0 2px}
.dfsr .seg .b{padding:2px!important;font-size:12px!important;min-height:32px;flex:1}
.dfsr .hint{margin:5px 4px;overflow-wrap:anywhere}
.dfsr .code{color:#bcdfed;background:#08131e;line-height:1.5;font-size:12px;font-family:"Cascadia Code",ui-monospace,monospace;padding:9px;border-radius:6px;overflow-wrap:anywhere;white-space:pre-wrap;margin:5px 0 8px;user-select:text}
.dfsr .warn{font-size:12px;line-height:1.55;color:#ffcf8d;background:#55371963;padding:8px 9px;border-radius:7px;overflow-wrap:anywhere}
.dfsr .h.actions .b{min-height:40px;flex:1.3}
.dfsr .h.actions .b:first-child{flex:1}
.dfsr .mono{font-family:monospace;overflow-wrap:anywhere;color:#b3cdda;font-size:12px;user-select:text}
.dfsr .tile{background:#2a6c7c55;border-radius:7px;height:32px;width:32px;display:flex;align-items:center;justify-content:center;flex:none}
.dfsr .info{font-size:12px;color:var(--dim);display:flex;gap:9px;line-height:1.6;align-items:center;padding:5px 2px}
.dfsr .small{font-size:11px;font-weight:500}
.dfsr .warntext{color:#ffcf8d}
.dfsr .b.mini{width:auto;min-height:30px;padding:0 8px!important;flex:none;font-size:12px!important}
.dfsr .hiddenFocus{scroll-margin-block:50px}
`;
