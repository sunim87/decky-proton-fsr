export const editorStyle = `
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
.dfsr .hudCard .hudGrid .b{flex:1;height:auto!important;overflow-wrap:anywhere}
.dfsr .hudCard :is(.hudFields,.hudGrid) :is(button,input,select,[tabindex],[role=slider],:focus){
  scroll-margin-top:104px
}
.dfsr .hudCard .hudFields select{max-width:100%}
`;
