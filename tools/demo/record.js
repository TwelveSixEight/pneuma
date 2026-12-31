// Records what the console does while it hears a sermon, for the landing page's demo (public/demo.html).
//
// 1. Put the clip at public/sermon.mp3 of a throwaway copy of the console, open it, clear the last session, and open
//    the Bible in the dock.
// 2. Paste this in the page's console, then press Start: the clip plays as if it were the microphone.
// 3. When it's over, save JSON.stringify(R) to a file and run: python3 tools/demo/build.py <file> <clip> <end, s>
(async()=>{
 const $=(i)=>document.getElementById(i), R=window.R={ev:[],show:[],t0:0,err:[],st:[]};
 const now=()=>R.t0?+((performance.now()-R.t0)/1000).toFixed(3):0;
 addEventListener('error',e=>R.err.push(e.message)); addEventListener('unhandledrejection',e=>R.err.push(String(e.reason)));
 new BroadcastChannel('pneuma-display').onmessage=e=>{ if(e.data?.kind==='show') R.show.push([now(),e.data.payload]); };
 const kids=(el)=>[...el.children].map(c=>c.outerHTML);
 for (const [r,id] of [['tr','transcript'],['q','queue'],['pt','aheadPoint'],['bb','biblePane'],['ba','bibleAside']]) {
  const el=$(id); let was=[];
  const snap=()=>{ const is=(r==='pt'||r==='ba')?[el.innerHTML]:kids(el); let a=0; while(a<was.length&&a<is.length&&was[a]===is[a])a++; let b=0; while(b<was.length-a&&b<is.length-a&&was[was.length-1-b]===is[is.length-1-b])b++;
   if(a===was.length&&a===is.length)return; const e=[now(),r,a,was.length-a-b,is.slice(a,is.length-b)]; R.ev.push(e); was=is; };
  snap(); new MutationObserver(snap).observe(el,{subtree:true,childList:true,characterData:true,attributes:true});
 }
 let last='';setInterval(()=>{const s=$('status').textContent;if(s!==last){last=s;R.st.push([now(),s])}},100);
 const buf=await (await fetch('/app/sermon.mp3')).arrayBuffer();
 navigator.mediaDevices.getUserMedia=async()=>{const c=new AudioContext();const b=await c.decodeAudioData(buf.slice(0));const n=c.createBufferSource();n.buffer=b;const d=c.createMediaStreamDestination();n.connect(d);await c.resume();setTimeout(()=>{n.start();R.t0=performance.now()},2500);return d.stream};
 return 'set';
})()
