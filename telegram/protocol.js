/* Shared, dependency-free, non-trickle WebRTC signaling protocol. */
(() => {
  'use strict';
  const MAX_PART = 3000, MAX_PARTS = 16, MAX_SDP = 100000;
  const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', {fatal:true});
  const b64 = bytes => { let s=''; for(let i=0;i<bytes.length;i+=8192) s+=String.fromCharCode(...bytes.subarray(i,i+8192)); return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''); };
  const unb64 = s => Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)), c=>c.charCodeAt(0));
  const makeId = () => b64(crypto.getRandomValues(new Uint8Array(16)));
  async function transform(bytes, stream, limit) {
    const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
    const chunks=[]; let length=0;
    try { while(true) { const {value,done}=await reader.read(); if(done) break; length+=value.length; if(length>limit){await reader.cancel(); throw new Error('حجم بيانات الاتصال كبير جدًا');} chunks.push(value); } }
    finally { reader.releaseLock(); }
    const out=new Uint8Array(length); let offset=0; for(const c of chunks){out.set(c,offset);offset+=c.length;} return out;
  }
  async function pack(kind,id,sdp) {
    if(!['O','A'].includes(kind)||!/^[-_A-Za-z0-9]{22}$/.test(id)||typeof sdp!=='string'||!sdp.startsWith('v=0')) throw new Error('بيانات اتصال غير صالحة');
    let bytes=encoder.encode(sdp), mode='r';
    if(bytes.length>MAX_SDP) throw new Error('حجم SDP كبير');
    if(typeof CompressionStream==='function') {const zipped=await transform(bytes,new CompressionStream('gzip'),MAX_SDP+1024); if(zipped.length<bytes.length){bytes=zipped;mode='g';}}
    const data=mode+b64(bytes), n=Math.ceil(data.length/MAX_PART);
    if(n>MAX_PARTS) throw new Error('بيانات الاتصال طويلة جدًا');
    return Array.from({length:n},(_,i)=>`LS1.${kind}.${id}.${i+1}.${n}.${data.slice(i*MAX_PART,(i+1)*MAX_PART)}`);
  }
  function parse(text) {
    const m=String(text).trim().match(/^LS1\.([OA])\.([-_A-Za-z0-9]{22})\.(\d{1,2})\.(\d{1,2})\.([-_A-Za-z0-9]{1,3000})$/);
    if(!m) throw new Error('انسخ رسالة LS1 كاملة فقط');
    const [,kind,id,i,n,data]=m, index=Number(i), total=Number(n);
    if(index<1||total<1||index>total||total>MAX_PARTS) throw new Error('رقم جزء غير صالح');
    return {kind,id,index,total,data};
  }
  function collect(map,part) {
    if(!map.id){map.id=part.id;map.kind=part.kind;map.total=part.total;map.parts=new Map();}
    if(map.id!==part.id||map.kind!==part.kind||map.total!==part.total) throw new Error('الأجزاء لا تنتمي إلى نفس الجلسة');
    if(map.parts.has(part.index)&&map.parts.get(part.index)!==part.data) throw new Error('جزء متعارض');
    map.parts.set(part.index,part.data); return map.parts.size===map.total;
  }
  async function unpack(map) {
    if(!map.parts||map.parts.size!==map.total) throw new Error('بيانات الاتصال غير مكتملة');
    let s=''; for(let i=1;i<=map.total;i++) s+=map.parts.get(i);
    const mode=s[0]; let bytes=unb64(s.slice(1));
    if(mode==='g') {if(typeof DecompressionStream!=='function') throw new Error('حدّث Telegram أو متصفحك لدعم فك الضغط'); bytes=await transform(bytes,new DecompressionStream('gzip'),MAX_SDP);}
    else if(mode!=='r') throw new Error('صيغة غير مدعومة');
    if(bytes.length>MAX_SDP) throw new Error('حجم SDP كبير');
    const sdp=decoder.decode(bytes); if(!sdp.startsWith('v=0')) throw new Error('SDP غير صالح');
    return {type:map.kind==='O'?'offer':'answer',sdp};
  }
  function gather(pc,timeout=12000) {
    if(pc.iceGatheringState==='complete') return Promise.resolve(true);
    return new Promise(resolve=>{let timer; const finish=ok=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',check);resolve(ok);}; const check=()=>{if(pc.iceGatheringState==='complete')finish(true);};timer=setTimeout(()=>finish(false),timeout);pc.addEventListener('icegatheringstatechange',check);check();});
  }
  const iceServers=()=>[{urls:'stun:stun.l.google.com:19302'}];
  globalThis.LiveProtocol={makeId,pack,parse,collect,unpack,gather,iceServers};
})();
