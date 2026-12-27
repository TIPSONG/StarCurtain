const paths={
 mood_neutral:'M6 9v2m12-2v2M9 16h6',
 mood_happy:'M3.5 11q2.5-5 5 0m7 0q2.5-5 5 0M8 15q4 6 8 0',
 mood_angry:'M3.5 6.5l5 2m12-2-5 2M6 11v1m12-1v1M9 18q3-4 6 0',
 mood_sad:'M3.5 9l5-2m12 2-5-2M6 11v1m12-1v1M8 18q4-4 8 0',
 mood_surprised:'M3.5 6q2.5-2 5 0m7 0q2.5-2 5 0M6 9v2m12-2v2M14 17a2 2.5 0 1 1-4 0 2 2.5 0 1 1 4 0Z',
 mood_shy:'M4 9q2 3 4 0m8 0q2 3 4 0M3 15l1-2m2 2 1-2m10 2 1-2m2 2 1-2M10 16q2 2 4 0',
 mood_thinking:'M4 6h5m7 2 4-2M6 10v2m10-2v2M9 16h4m1 5 2-4h3',
 search:'M20.5 20.5 15.3 15.3M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Z',
 folder:'M2 7V5a1 1 0 0 1 1-1h6l3 3h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z M2 10h20',
 down:'M6 9l6 6 6-6',undo:'M4 9h11a6 6 0 0 1 0 12h-4M9 4 4 9l5 5',redo:'M20 9H9a6 6 0 0 0 0 12h4M15 4l5 5-5 5',
 spark:'M10 4q0 8 8 9-8 1-8 9-1-8-8-9 7-1 8-9ZM19 2v6M16 5h6',wand:'M3 17 16 4l4 4L7 21zM12 8l4 4M6 3v5M3.5 5.5h5M19 15v6M16 18h6',
 export:'M12 15V2m-5 5 5-5 5 5M4 13v7h16v-7',text:'M5 2h10l4 4v16H5ZM8 8h4M8 12h8m-8 4h8',
 users:'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 21v-2q0-4 5-4h6q5 0 5 4v2M17 5q6 3 0 6M20 15q3 1 2 6',
 screen:'M2 4h20v14H2ZM8 22h8m-4-4v4',photo:'M3 3h18v18H3ZM3 16l5-5 5 5 3-3 5 5M17 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Z',
 prev:'M6 5v14M18 5v14L8 12Z',next:'M18 5v14M6 5v14l10-7Z',play:'M6 4v16l14-8Z',pause:'M7 5h3v14H7ZM14 5h3v14h-3Z',
 volume:'M3 9h4l5-4v14l-5-4H3ZM16 8q4 4 0 8M19 5q7 7 0 14',mute:'M3 9h4l5-4v14l-5-4H3ZM16 9l6 6m-6 0 6-6',
 cc:'M2 5h20v14H2ZM10 10q-4-2-4 2t4 2M18 10q-4-2-4 2t4 2',
 full:'M3 9V3h6M15 3h6v6M3 15v6h6m6 0h6v-6',layers:'M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
 minus:'M5 12h14',plus:'M5 12h14M12 5v14',sliders:'M2 6h4m4 0h12M2 12h12m4 0h4M2 18h4m4 0h12M10 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm8 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-8 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
 lock:'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',unlock:'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0M12 14v3',
 x:'M6 6l12 12M6 18 18 6',check:'M4 12l5 5L20 6',trash:'M3 6h18M9 3h6M6 6l1 15h10l1-15M10 10v7m4-7v7',
 audio:'M2 10v4M6 6v12M10 3v18M14 8v8M18 5v14M22 10v4',edit:'M4 16 17 3l4 4L8 20l-5 1ZM14 6l4 4',up:'M6 15l6-6 6 6',
 plusbox:'M3 3h18v18H3zM8 12h8M12 8v8',copy:'M9 9h12v12H9ZM15 6V3H3v12h3',film:'M3 7h18v14H3ZM3 7V3h18v4M7 7l3-4m3 4 3-4'
}
export function icon(name){
  const fill=['play','pause','prev','next'].includes(name)?'currentColor':'none'
  return '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" fill="'+fill+'" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75"><path d="'+paths[name]+'"/></svg>'
}
document.querySelectorAll('[data-icon]').forEach(el=>el.outerHTML=icon(el.dataset.icon))
