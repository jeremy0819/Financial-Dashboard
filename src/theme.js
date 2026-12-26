// ─── theme.js ────────────────────────────────────────────
// 設計系統（v10）：亮色＝「白模」，深色＝「藍曬圖」
// 色彩原則：紅 / 綠只用來表示漲跌（up / down）；狀態好壞用藍 / 赭 / 磚橘（good / warn / bad）
// 所有色票都指向 app.css 的 CSS 變數，切換深色模式只換變數，不需要逐一覆寫 class
// ─────────────────────────────────────────────────────────
(function(){
  const mix=(v,p,base)=>`color-mix(in srgb, var(--${v}) ${p}%, var(--${base||'surface'}))`;
  const scale=v=>({50:mix(v,7),100:mix(v,13),200:mix(v,28),300:mix(v,45),400:mix(v,75),500:`var(--${v})`,600:`var(--${v})`,700:mix(v,85,'ink'),800:mix(v,70,'ink'),900:mix(v,55,'ink')});
  const slate={50:mix('ink',3),100:mix('ink',6),200:'var(--line)',300:mix('ink',28),400:'var(--ink-3)',500:'var(--ink-2)',600:'var(--ink-2)',700:'var(--ink)',800:'var(--ink)',900:'var(--ink)'};
  const accent=scale('accent'), good=scale('good'), warn=scale('warn'), bad=scale('bad'), alt=scale('alt');
  const cfg={
    darkMode:'class',
    theme:{extend:{
      colors:{ slate, blue:accent, indigo:accent, sky:accent, emerald:good, green:good, amber:warn, orange:warn, yellow:warn, red:bad, rose:bad, purple:alt, violet:alt, up:'var(--up)', down:'var(--down)' },
      backgroundColor:{ white:'var(--surface)' },
      textColor:{ white:'var(--on-accent)' },
      borderRadius:{ DEFAULT:'2px', md:'2px', lg:'3px', xl:'3px', '2xl':'4px' },
      fontFamily:{ mono:['Barlow Semi Condensed','Noto Sans TC','sans-serif'] },
      boxShadow:{ sm:'none', DEFAULT:'none' }
    }}
  };
  if(typeof module!=='undefined'&&module.exports) module.exports=cfg;
  else if(window.tailwind) window.tailwind.config=cfg;   // Tailwind 沒載入時不報錯，外殼仍由 app.css 撐住
})();
