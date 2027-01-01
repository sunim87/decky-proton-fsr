import { gamepadSliderClasses } from "@decky/ui";

// Steam ships both semantic and generated track classes, depending on the client.
const track = gamepadSliderClasses?.SliderTrack?.split(/\s+/).find(Boolean);
const colorTrack = ':is(.SliderTrack,[class*="gamepadslider_SliderTrack_"]' +
  (track ? ',[class~="' + CSS.escape(track) + '"]' : '') + ')';

export const css = `
.dfsr{color:#f1f6fc;font:normal 14px/1.4 "Motiva Sans","Noto Sans CJK KR","Malgun Gothic",sans-serif;letter-spacing:-.12px;text-align:left;padding:0 10px 22px;--mint:#61e4d5;--dim:#b7cbd9;--border:#ffffff19;--base:#101d29;--blue:#7fd9f7;--alert:#ffcf8d;--error:#ffbdc2}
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
.dfsr .b.primary.comboRemove,.dfsr .b.line.restoreCombo{background:#572836!important;color:var(--error)!important}
.dfsr .b.primary.download,.dfsr .eclipse-qam .b.download{background:#185583!important;color:#eefaff!important;border-color:#508abd!important}
.dfsr .b.tab,.dfsr .b.flat{background:transparent!important;color:var(--dim)!important}
.dfsr .b.tab{height:39px;padding:0 3px!important;flex:1}
.dfsr .tabs{background:#0c1620;border-radius:9px;padding:3px;gap:3px;margin-bottom:10px}
.dfsr .tabs .tab{font-size:13px!important;white-space:nowrap;padding:0!important;min-width:0!important}
.dfsr>.tabs .tab:nth-child(n+3){flex:1.35}
.dfsr .b.active{background:#1a4050!important;color:#92f4eb!important;border-color:#67dfec33!important}
.dfsr .b:not(:disabled):is(:hover,:focus,:focus-visible,.gpfocus,.gpfocuswithin){background:#d0fafb!important;color:#062532!important;border-color:#d0fafb!important;outline:none!important;box-shadow:0 0 0 2px #5ddbe766!important;position:relative;z-index:1}
.dfsr :is(.tabs,.seg,.hudGrid,.eclipse-qam) .b.active{box-shadow:inset 0 -3px var(--mint)!important}
.dfsr .b:not(:disabled):is(:focus-visible,.gpfocus,.gpfocuswithin){outline:2px solid #ddfaff!important;outline-offset:1px}
.dfsr .b.active:not(:disabled):is(:hover,:focus,:focus-visible,.gpfocus,.gpfocuswithin){box-shadow:inset 0 -3px #076967!important}
.dfsr>.tabs .tab:has(.transferCount){position:relative;gap:3px;flex-grow:1.8}
.dfsr .transferCount{display:inline-grid;place-items:center;flex:none;border-radius:12px;min-width:15px;height:15px;background:#81e9df;color:#07352f;font-size:11px;line-height:1;font-variant-numeric:tabular-nums}
.dfsr .b:is(:hover,:focus,.gpfocus,.gpfocuswithin) :is(.muted,.detail,.tag,.key,.hint,.pos,.badge){color:#103949!important}
.dfsr .b:is(:hover,:focus,.gpfocus,.gpfocuswithin) .tag{background:#0d68621a}
.dfsr .card{background:var(--base);border:1px solid var(--border);border-radius:10px;padding:7px 9px;min-width:0}
.dfsr .b.guide{height:auto!important;scroll-margin-block:10px;padding:7px 9px!important;background:var(--base)!important;border-color:var(--border)!important;border-radius:10px!important}
.dfsr .guide .hint{display:block}
.dfsr .card.main{background:radial-gradient(ellipse at 100% 0%,#114256a1,transparent 76%),linear-gradient(115deg,#10293a,#10212f);border-color:#558e9f54}
.dfsr .optiLinks{margin:6px 0 2px;gap:7px}
.dfsr .optiLinks .b{flex:1;gap:6px;white-space:nowrap!important;padding:0 4px!important}
.dfsr .optiStrip .b{min-height:33px;font-size:12px!important;padding:0 3px!important;white-space:nowrap!important}
.dfsr .optiCompact .optiTools button{font-size:12px!important;min-height:33px}
.dfsr .optiCompact .optiTools svg{margin-right:4px!important}
.dfsr .b.optiGame{background:#1b2c3c!important;text-align:left;gap:6px;height:auto!important;padding:8px!important;margin:5px 0!important}
.dfsr .optiGame .detail{overflow-wrap:anywhere}
.dfsr.optiPage{background:#192735;box-sizing:border-box;font-size:15px}
.dfsr.optiPage .optiWide{padding:8px 12px 14px}
.dfsr.optiPage .optiWide .optiStrip{margin:6px 14px 10px}
.dfsr.optiPage .optiWide [data-game-path] button{border-radius:9px!important;border:1px solid #ffffff15}
.dfsr.optiPage .optiWide [data-game-path] button:not(:focus,.gpfocus,:hover){background:#101d29!important}
.dfsr.optiPage .optiInstall{background:linear-gradient(110deg,#10293a,#10212f);border:1px solid #558e9f54;border-radius:12px;margin:8px 14px 14px;padding:6px}
.dfsr.optiPage .b.optiSubmit{font-size:15px!important;min-height:44px;margin-top:6px!important}
.dfsr.optiPage button:has(.optiRepair):not(:disabled,:focus,.gpfocus,:hover){background:#0c706c!important;color:#fff!important}
.dfsr :is(.optiTools,.optiQuick) button:not(.b),.dfsr.optiPage button:not(.b){border-radius:7px!important;box-shadow:none!important}
.dfsr .optiTools button:not(.b),.dfsr.optiPage [data-back],.dfsr .optiQuick button:not(.b){background:#273b4b!important;color:#edf6ff!important}
.dfsr.optiPage button:not(.b,:disabled):is(:focus,.gpfocus,:hover),.dfsr .optiQuick button:not(.b,:disabled):is(:focus,.gpfocus,:hover){background:#d0fafb!important;color:#062532!important;outline:2px solid #5ddbe766}
.dfsr .b.game{background:#1b2c3c!important;padding:8px 10px!important;min-height:48px;height:auto!important;gap:8px;border-color:#ffffff14!important}
.dfsr .b.game .tag{max-width:42%;text-align:center;white-space:normal;overflow-wrap:anywhere}
.dfsr .gname{white-space:normal;overflow-wrap:anywhere;min-width:0;font-size:14px;display:block;font-weight:600}
.dfsr .grow{flex:1;min-width:0;text-align:left}
.dfsr .detail,.dfsr .muted,.dfsr .hint{font-size:12.5px;color:var(--dim);line-height:1.5;font-weight:400}
.dfsr .detail{display:block}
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
.dfsr .warn{font-size:12px;line-height:1.5;color:#ffcf8d;background:#55371963;padding:8px 9px;border-radius:7px;overflow-wrap:anywhere}
.dfsr .h.actions .b{min-height:40px;flex:1.3}
.dfsr .h.actions .b:first-child{flex:1}
.dfsr .card.fsrSettings{padding-block:5px}
.dfsr .fsrSettings .line.title{padding-block:4px!important;height:auto!important}
.dfsr .fsrSettings .line.title:has(.detail){min-height:44px}
.dfsr .fsrSettings .line.title:is(:hover,:focus,.gpfocus,.gpfocuswithin) .pos{color:inherit}
.dfsr .fsrSettings .line:not(.title,.thin){min-height:35px}
.dfsr .fsrSettings .rule{margin-block:2px}
.dfsr .launchCard{padding:5px 8px}
.dfsr .launchPreview{scroll-margin-top:16px}
.dfsr .launchPreview .heading{margin:3px 4px}
.dfsr .copyScope .b{min-height:34px;height:auto!important;padding:4px!important}
.dfsr .copyScope .b.active{border-color:#61e4d575!important;color:var(--mint)!important}
.dfsr .copyScope .b.active:is(:hover,:focus,.gpfocus){color:#062532!important}
.dfsr .launchPreview .code{max-height:196px;padding-block:0;border-block:8px solid #08131e;line-height:18px;overflow-y:auto;overscroll-behavior:contain;scroll-margin-block:12px 80px}
@media(max-height:630px){.dfsr .launchPreview .code{max-height:124px}}
.dfsr .launchPreview .code:is(:focus,.gpfocus){outline:2px solid var(--mint);outline-offset:1px}
.dfsr .launchPreview .scrollHint{color:var(--mint);margin-block:2px}
.dfsr .appliedHeading{gap:5px;padding-inline:0}
.dfsr .appliedFilters{margin:0;align-items:stretch}
.dfsr .appliedFilters .b{height:auto!important;overflow-wrap:anywhere}
.dfsr .appliedFilters .b:first-child{flex:.65}
.dfsr .appliedHeading .b.mini{gap:4px;padding:0 4px!important}
.dfsr[lang=en] .appliedHeading .grow{font-size:12px}
.dfsr .b.launchToggle{font-weight:600!important;font-size:13px!important;padding:5px 4px!important;min-height:43px}
.dfsr .launchToggle .detail{font-size:12px;line-height:1.5;margin-bottom:2px;color:#9ad8de;overflow-wrap:anywhere}
.dfsr .launchCard .code[hidden]{display:none!important}
.dfsr .launchCard .warn{margin-block:4px}
.dfsr .launchCard .rule{margin-block:4px 2px}
.dfsr .frameChecking .heading{gap:5px}
.dfsr .frameChecking .tag{color:var(--mint);font-weight:600}
.dfsr .frameChecking .hint{margin:6px 3px 2px}
.dfsr .frameChecking .seg .b{opacity:.65;cursor:default}
.dfsr .frameManaged .hint{margin:2px 3px 3px}
.dfsr .frameManaged .heading{gap:5px;flex-wrap:wrap}
.dfsr .frameManaged .heading .grow{flex:1 0 max-content;max-width:calc(100% - 24px)}
.dfsr .frameManaged .tag.buildFlag{color:#ffcf8d}
.dfsr[lang] .frameManaged .heading .tag{white-space:normal;max-width:100%;text-align:center;overflow-wrap:anywhere;text-wrap:balance}
.dfsr .launchChanges{display:grid;gap:4px;background:#0a1722;padding:8px 10px;margin:5px 0 9px;border-radius:8px;font-size:12.5px;line-height:1.45}
.dfsr .launchChanges>div{display:flex;gap:8px;justify-content:space-between;align-items:baseline}
.dfsr .launchChanges strong{color:var(--dim);flex:none}
.dfsr .launchChanges span{min-width:0;text-align:right;text-wrap:balance;word-break:keep-all;overflow-wrap:anywhere}
.dfsr[lang=ko] :is(.hint,.dockReason,.commandNotes,.frameManaged .tag){word-break:keep-all;overflow-wrap:anywhere;text-wrap:pretty}
.dfsr .launchChanges .added strong{color:var(--mint)}
.dfsr .launchChanges .modified strong{color:var(--alert)}
.dfsr .launchChanges .removed strong{color:var(--error)}
.dfsr .launchDock:has(.dockReason){flex-wrap:wrap;row-gap:5px}
.dfsr .dockReason{flex:0 0 100%;font-size:12.5px;overflow-wrap:anywhere;line-height:1.4}
.dfsr .dockReason.muted{color:#c0d5df}
.dfsr .launchDock .dockReason+.launchCopy{flex:1}
.dfsr .launchDock{position:sticky;bottom:0;z-index:3;isolation:isolate;gap:8px;
  background:#101e2a;border-top:1px solid #9ed7ec33;padding:8px 10px;margin:0 -10px;
  box-shadow:0 -5px 12px #08131e42}
.dfsr[lang]:not([lang=ko]) .launchDock .b{font-size:12px!important;gap:4px;padding-inline:4px!important}
.dfsr[lang]:not([lang=ko]) .launchDock .launchCopy{flex:1.22}
.dfsr[lang=ja] .launchDock .launchCopy{flex:1.6}
.dfsr .launchDock:not(:has(.b:enabled)){position:static}
.dfsr .launchDock .b{padding:5px 6px!important;line-height:1.34!important;min-height:40px;height:auto!important}
.dfsr:has(.launchDock){padding-bottom:0}
.dfsr:has(.launchDock) .hiddenFocus{scroll-margin-bottom:80px}
.dfsr:has(.dockReason) .hiddenFocus{scroll-margin-bottom:140px}
.dfsr .launchDock .hiddenFocus{scroll-margin-block:6px}
.dfsr .hudEditor .card.main.stack{gap:5px}
.dfsr .hudEditor .hudHeader{padding:4px 8px}
.dfsr .hudHeader .line{font-weight:650!important;min-height:36px}
.dfsr .hudHeader .line .tag{font-weight:550}
.dfsr .hudEditor .hudLabel{margin:0 0 5px}
.dfsr .hudEditor .hudTrack{margin:6px 1px 0}
.dfsr .hudEditor .hudGrid .b.active{border-color:#61e4d595!important}
.dfsr .hudEditor .hudGrid .b{padding:5px 4px!important;min-height:35px}
.dfsr .hudEditor .hudFields{padding-top:1px}
.dfsr .mono{font-family:monospace;overflow-wrap:anywhere;color:#b3cdda;font-size:12px;user-select:text}
.dfsr .tile{background:#2a6c7c55;border-radius:7px;height:32px;width:32px;display:flex;align-items:center;justify-content:center;flex:none}
.dfsr .info{font-size:12px;color:var(--dim);display:flex;gap:9px;line-height:1.6;align-items:center;padding:5px 2px}
.dfsr .small{font-size:11px;font-weight:500}
.dfsr .buildFlag{flex:none;padding:3px 6px;font-size:11px;color:#ffcf8d;background:#55371985;border-radius:5px}
.dfsr .card.liveCard{padding:2px 5px}
.dfsr .b.liveToggle{min-height:33px;padding:4px 5px!important;color:var(--mint)!important;gap:4px;height:auto!important}
.dfsr .liveToggle .grow{word-break:keep-all;text-wrap:balance;overflow-wrap:anywhere}
.dfsr .liveToggle:not(:hover,:focus,:focus-visible,.gpfocus,.gpfocuswithin) .grow{color:#f1f6fc}
.dfsr .liveToggle .pos{font-size:11px}
.dfsr .liveLabel{font-weight:600;margin:7px 0 2px}
.dfsr .liveLabel:not(.pos){color:var(--blue)}
.dfsr .liveNote,.dfsr .launchIssues>div+div{border-top:1px solid var(--border);padding-top:6px;margin-top:6px}
.dfsr .launchIssues{margin:6px 0}
.dfsr .warntext{color:#ffcf8d}
.dfsr .b.mini{width:auto;min-height:30px;padding:0 8px!important;flex:none;font-size:12px!important}
.dfsr .hiddenFocus{scroll-margin-block:50px}
.dfsr .b.line.hudOption{height:auto!important;padding:8px 4px!important;min-height:40px;overflow-wrap:anywhere}
.dfsr .b.hudExpand{min-height:30px;font-size:12px!important;background:#203746!important;color:var(--blue)!important}
.dfsr .hudOption .detail{margin-top:3px;white-space:normal}
.dfsr .hudLevels{margin:0}
.dfsr .hudLevels + .line .detail{white-space:normal;overflow-wrap:anywhere}
.dfsr .hudLabel{font-size:12px;color:var(--dim);font-weight:600;margin:2px 0 7px;font-variant-numeric:tabular-nums}
.dfsr .hudPager{scroll-margin-block:28px}
.dfsr .b.hudKey{width:42px;flex:none;min-height:31px;border-radius:11px 11px 5px 5px!important;border-bottom:3px solid #496479!important}
.dfsr .b.hudTitle{flex:1;font-size:15px!important}
.dfsr .b.hudTitle:disabled{opacity:1}
.dfsr .hudTrack{display:flex;gap:3px;margin:9px 1px 1px}
.dfsr .hudTrack i{height:3px;flex:1;background:#304757;border-radius:4px}
.dfsr .hudTrack .current{background:var(--mint)}
.dfsr .hudGrid{gap:5px}
.dfsr .hudGrid .b{min-height:33px}
.dfsr .hudFields{border-top:1px solid var(--border);padding-top:4px;min-width:0}
/* Steam reserves 270px on a parent of each slider, even in a narrower card. */
.dfsr .hudFields div:has([role="slider"]){min-width:0!important}
.dfsr .hudColor{margin:8px 0 3px;min-width:0}
.dfsr .hudColorPreview{display:flex;align-items:center;gap:7px;background:#0a1621;border:1px solid var(--border);border-radius:7px;padding:7px 8px}
.dfsr .hudSwatch{display:block;flex:none;width:20px;height:20px;border-radius:5px;border:1px solid #d6e9f4;box-shadow:inset 0 0 0 1px #121c2680}
.dfsr .hudHex{color:#f1f6fc;font:600 13px/1.3 "Cascadia Code",monospace;letter-spacing:.1px}
.dfsr .hudColorHint{margin-left:auto;color:var(--dim);font-size:12px;line-height:1.35;word-break:keep-all}
.dfsr .hudColorLabel{display:flex;flex:1;align-items:center;justify-content:space-between;gap:8px;font-size:13px;font-weight:500;line-height:18px}
.dfsr .hudColorLabel>span{font-size:12px;font-weight:600;font-variant-numeric:tabular-nums}
.dfsr .hudColor [data-hud-channel="hue"]{--hud-ramp:linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)}
.dfsr .hudColor [data-hud-channel="saturation"]{--hud-ramp:linear-gradient(to right,hsl(var(--hud-hue),0%,var(--hud-guide)),hsl(var(--hud-hue),100%,var(--hud-guide)))}
.dfsr .hudColor [data-hud-channel="lightness"]{--hud-ramp:linear-gradient(to right,#000,hsl(var(--hud-hue),var(--hud-sat),50%),#fff)}
.dfsr .hudColor [data-hud-channel] ${colorTrack}{
  background:var(--hud-ramp)!important;--left-track-color:transparent!important;--colored-toggles-main-color:transparent!important;
  box-shadow:0 0 0 1px #b6cee485; border-radius:5px
}
.dfsr[lang=ja]{font-family:"Motiva Sans","Noto Sans CJK JP","Yu Gothic UI","Meiryo",sans-serif}
.dfsr[lang=zh-cn]{font-family:"Motiva Sans","Noto Sans CJK SC","Microsoft YaHei UI",sans-serif}
.dfsr[lang=zh-tw]{font-family:"Motiva Sans","Noto Sans CJK TC","Microsoft JhengHei UI",sans-serif}
.dfsr .langPicker{padding:4px 8px}
.dfsr .langPicker .key{white-space:normal;text-align:right;max-width:66%}
.dfsr[lang]:not([lang=ko]) :is(.b,.detail,.muted,.heading,.hint,.warn,.grow){overflow-wrap:anywhere;min-width:0}
.dfsr[lang]:not([lang=ko]) :is(.optiLinks,.optiStrip) .b{white-space:normal!important}
.dfsr[lang]:not([lang=ko]) .tag{white-space:normal;text-align:center;max-width:53%;line-height:1.35;padding-block:3px}
.dfsr[lang]:not([lang=ko]) .key{white-space:normal;text-align:right;max-width:57%}
.dfsr[lang]:not([lang=ko]) .tabs .tab{font-size:12px!important;flex:1 1 auto;white-space:normal!important;height:auto;min-height:39px}
/* Let longer tab names use the space left by Opti and Eclipse. */
.dfsr:is([lang=ja],[lang=zh-tw]) > .tabs > .b.tab{width:auto;white-space:nowrap!important}
/* Keep all seven settings tabs between Steam's L1 and R1 legends. */
@media (max-width:960px){
  .dfsr.optiPage[lang=en] .optiAdvancedTabs [role=tab]{
    min-width:0!important;padding-inline:8px!important;text-transform:none!important
  }
  .dfsr.optiPage[lang=en] .optiAdvancedTabs [role=tab] > span{
    padding-inline:0!important;letter-spacing:normal;text-transform:none!important
  }
}
.dfsr[lang]:not([lang=ko]) .b{height:auto;line-height:1.32!important}
.dfsr[lang]:not([lang=ko]) .hudLevels + .line .detail{white-space:normal}
`;
