export const editorStyle = `
.dfsr .hudScope{display:flex;flex-wrap:wrap;justify-content:space-between;gap:3px 8px;color:var(--dim);font-size:12px}
.dfsr .hudScope span{overflow-wrap:anywhere}
.dfsr .hudRestriction .b{margin-top:5px!important;scroll-margin-top:104px}
.dfsr .hudCard .hudPager{
  position:sticky;top:0;z-index:3;isolation:isolate;
  margin:-4px -7px;padding:4px 7px;background:var(--base);
  border-radius:7px;scroll-margin-block:8px 54px
}
.dfsr .hudPager .b.hudTitle{
  height:auto!important;padding:4px!important;gap:4px;
  font-size:14px!important;overflow-wrap:anywhere
}
.dfsr .hudPager .b.hudKey{width:36px;padding-inline:3px!important}
.dfsr .hudCard .hudGrid .b{flex:1;height:auto!important;overflow-wrap:anywhere;justify-content:space-between;gap:4px}
.dfsr .hudCard .hudGrid .b>span:first-child{min-width:0;flex:1}
.dfsr .hudCard .hudCount{color:var(--mint);font-size:12px;font-variant-numeric:tabular-nums}
.dfsr .hudCard .hudGrid .hudCount{flex:none;padding:2px 4px;min-width:20px;border-radius:5px;background:#61e4d51a}
.dfsr .hudCard .hudGrid .b:is(:focus,:hover,.gpfocus,.gpfocuswithin) .hudCount{color:inherit;background:#0d68621a}
.dfsr .hudCard :is(.hudFields,.hudGrid) :is(button,input,select,[tabindex],[role=slider],:focus){
  scroll-margin-top:104px
}
.dfsr .hudCard .hudFields select{max-width:100%}
.dfsr .hudTextPreview{
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;
  max-width:min(190px,100%);max-height:2.7em;overflow:hidden;
  white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.35
}
.dfsr .hudTextCount{display:block;font-size:12px;line-height:1.5;font-variant-numeric:tabular-nums}
`;
