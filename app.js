// SyncBeat: synced YouTube listening rooms on Firebase Realtime Database. No build step.
import {firebaseConfig,defaultYouTubeKey} from './config.js';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {getDatabase,ref,get,set,update,push,remove,onValue,onChildAdded,onDisconnect,serverTimestamp,query,limitToLast} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dec=s=>{const t=document.createElement('textarea');t.innerHTML=s;return t.value};
function toast(m){const t=$('toast');t.textContent=m;t.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>t.classList.remove('show'),2800)}

const db=getDatabase(initializeApp(firebaseConfig));
let offset=0; onValue(ref(db,'.info/serverTimeOffset'),s=>offset=s.val()||0);
const now=()=>Date.now()+offset;                       // server-corrected clock
const uid=sessionStorage.uid||(sessionStorage.uid=Math.random().toString(36).slice(2,10));
let nick=sessionStorage.nick||'',room='',player=null,ready=false,lock=false,pb=null,prevVid='',dragging=false,found=[],queueItems={};
const R=p=>ref(db,`rooms/${room}/${p}`);

// ---------- Landing ----------
$('nick').value=nick;
const param=new URLSearchParams(location.search).get('room'); if(param)$('code').value=param.toUpperCase().slice(0,6);
function getNick(){nick=$('nick').value.trim();if(!nick){toast('Enter a nickname first');return false}sessionStorage.nick=nick;return true}
const genCode=()=>{const a='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';return Array.from({length:6},()=>a[Math.random()*a.length|0]).join('')};
$('btnCreate').onclick=async()=>{
  if(!getNick())return;
  try{let c;do{c=genCode()}while((await get(ref(db,`rooms/${c}/host`))).exists());
    await set(ref(db,`rooms/${c}`),{host:nick,createdAt:serverTimestamp()});enter(c)}
  catch(e){toast('Could not create room. Check config.js and database rules.')}
};
$('btnJoin').onclick=async()=>{
  if(!getNick())return;const c=$('code').value.trim().toUpperCase();
  if(c.length!==6)return toast('Room codes have 6 characters');
  try{(await get(ref(db,`rooms/${c}/host`))).exists()?enter(c):toast('Room '+c+' does not exist')}
  catch(e){toast('Could not reach the database. Check config.js and rules.')}
};

// ---------- Room ----------
function enter(c){
  room=c;$('landing').hidden=true;$('room').hidden=false;$('roomCode').textContent=c;
  history.replaceState(null,'',`?room=${c}`);
  const me=R(`members/${uid}`);
  onValue(ref(db,'.info/connected'),s=>{if(s.val()){set(me,nick);onDisconnect(me).remove()}}); // presence
  onValue(R('members'),s=>{$('members').innerHTML=Object.values(s.val()||{}).map(n=>`<span>${esc(n)}</span>`).join('')});
  onValue(R('queue'),s=>{queueItems=s.val()||{};const k=Object.keys(queueItems);
    $('queue').innerHTML=k.length?k.map(id=>{const v=queueItems[id];return `<div class="item"><img src="${esc(v.thumb)}" alt=""><div><b>${esc(v.title)}</b>${esc(v.by||'')}</div><button data-a="qplay" data-k="${id}">Play</button><button data-a="qdel" data-k="${id}" aria-label="Remove">✕</button></div>`}).join(''):'<p class="muted">Queue is empty. Add a song above.</p>'});
  onValue(R('playback'),s=>{pb=s.val();
    if(pb&&pb.updatedBy&&pb.updatedBy!==nick)$('status').textContent=pb.videoId!==prevVid?`${pb.updatedBy} started a new track`:`${pb.updatedBy} ${pb.isPlaying?'resumed':'paused'} the track`;
    if(pb)prevVid=pb.videoId;applyPB()});
  onChildAdded(query(R('messages'),limitToLast(100)),s=>addMsg(s.val()));
  $('overlay').hidden=false;initPlayer();
}
$('btnInvite').onclick=()=>{const u=`${location.origin}${location.pathname}?room=${room}`;navigator.clipboard.writeText(u).then(()=>toast('Invite link copied'),()=>toast(u))};
$('btnUnlock').onclick=()=>{$('overlay').hidden=true;applyPB()}; // user gesture unlocks audio

// ---------- Player + sync ----------
function initPlayer(){
  if(player)return;
  const make=()=>{player=new YT.Player('player',{width:'100%',height:'100%',playerVars:{controls:0,disablekb:1,playsinline:1,rel:0,modestbranding:1},
    events:{onReady:()=>{ready=true;player.setVolume($('vol').value);applyPB()},onStateChange}})};
  if(window.YT&&YT.Player)return make();
  window.onYouTubeIframeAPIReady=make;
  const s=document.createElement('script');s.src='https://www.youtube.com/iframe_api';document.head.append(s);
}
const expected=()=>pb.isPlaying&&typeof pb.updatedAt==='number'?(pb.currentTime||0)+(now()-pb.updatedAt)/1000:(pb.currentTime||0);
function applyPB(){
  if(!pb||!ready)return;
  $('nowTitle').textContent=pb.title||'Nothing playing';$('btnPlay').textContent=pb.isPlaying?'⏸':'▶';
  if(!pb.videoId)return;
  lock=true;setTimeout(()=>lock=false,1000);            // isRemoteUpdate lock: ignore echoes
  const exp=expected(),cur=player.getVideoData&&player.getVideoData().video_id;
  if(cur!==pb.videoId){pb.isPlaying?player.loadVideoById(pb.videoId,exp):player.cueVideoById(pb.videoId,exp);return}
  if(Math.abs(player.getCurrentTime()-exp)>1.5)player.seekTo(exp,true);
  const st=player.getPlayerState();
  if(pb.isPlaying&&st!==1&&st!==3)player.playVideo();
  if(!pb.isPlaying&&st===1)player.pauseVideo();
}
function onStateChange(e){
  if(e.data!==0||lock||!pb)return;                      // ENDED
  const id=pb.videoId;
  setTimeout(async()=>{if((await get(R('playback/videoId'))).val()===id)next(id)},Math.random()*400); // jitter avoids double-skip
}
const pushPB=(o={})=>update(R('playback'),{isPlaying:pb?pb.isPlaying:false,currentTime:ready?(player.getCurrentTime()||0):0,...o,updatedAt:serverTimestamp(),updatedBy:nick});
async function next(endedId){
  const s=await get(R('queue'));let first=null;s.forEach(c=>{if(!first)first=[c.key,c.val()]});
  if(!first){if(endedId)pushPB({isPlaying:false});else toast('Queue is empty');return}
  await remove(R(`queue/${first[0]}`));
  pushPB({videoId:first[1].videoId,title:first[1].title,isPlaying:true,currentTime:0});
}
const playNow=v=>pushPB({videoId:v.videoId,title:v.title,isPlaying:true,currentTime:0});
$('btnPlay').onclick=()=>{if(!pb||!pb.videoId)return toast('Pick a song first');pushPB({isPlaying:!pb.isPlaying})};
$('btnNext').onclick=()=>next();
$('vol').oninput=e=>ready&&player.setVolume(e.target.value);
$('seek').onpointerdown=()=>dragging=true;
$('seek').onchange=e=>{dragging=false;if(!ready||!pb||!pb.videoId)return;pushPB({currentTime:e.target.value/1000*(player.getDuration()||0)})};
setInterval(()=>{if(ready&&!dragging&&player.getDuration&&player.getDuration()>0)$('seek').value=player.getCurrentTime()/player.getDuration()*1000},500);
setInterval(()=>{                                        // drift correction every 3s
  if(!ready||!pb||!pb.isPlaying||player.getPlayerState()!==1)return;
  const exp=expected();if(Math.abs(player.getCurrentTime()-exp)>2){lock=true;setTimeout(()=>lock=false,1000);player.seekTo(exp,true)}
},3000);

// ---------- Search / links / queue ----------
const ID=/(?:youtu\.be\/|[?&]v=)([\w-]{11})/;
$('searchForm').onsubmit=async e=>{
  e.preventDefault();const q=$('q').value.trim();if(!q)return;const m=q.match(ID);
  if(m){const id=m[1];let title='YouTube video '+id;
    try{title=(await(await fetch(`https://noembed.com/embed?url=https://youtu.be/${id}`)).json()).title||title}catch{}
    return show([{videoId:id,title,thumb:`https://i.ytimg.com/vi/${id}/mqdefault.jpg`,by:'Direct link'}])}
  const key=localStorage.ytKey||defaultYouTubeKey;
  if(!key)return toast('Paste a YouTube link, or add an API key in API setup');
  try{const r=await fetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&maxResults=10&q=${encodeURIComponent(q)}&key=${key}`);
    const d=await r.json();if(!r.ok)return toast((d.error&&d.error.message||'Search failed').slice(0,120));
    show(d.items.map(i=>({videoId:i.id.videoId,title:dec(i.snippet.title),thumb:i.snippet.thumbnails.medium.url,by:dec(i.snippet.channelTitle)})))}
  catch{toast('Search failed. Check your connection.')}
};
function show(items){found=items;$('results').innerHTML=items.length?items.map((v,i)=>`<div class="item"><img src="${esc(v.thumb)}" alt=""><div><b>${esc(v.title)}</b>${esc(v.by)}</div><button data-a="play" data-i="${i}">Play now</button><button data-a="add" data-i="${i}">+ Queue</button></div>`).join(''):'<p class="muted">No results.</p>'}
$('results').onclick=e=>{const b=e.target.closest('button');if(!b)return;const v=found[b.dataset.i];
  if(b.dataset.a==='play')playNow(v);else{push(R('queue'),{...v,by:nick});toast('Added to queue')}};
$('queue').onclick=async e=>{const b=e.target.closest('button');if(!b)return;const v=queueItems[b.dataset.k];
  if(b.dataset.a==='qplay'&&v)playNow(v);remove(R(`queue/${b.dataset.k}`))};

// ---------- Chat ----------
function addMsg(m){const d=document.createElement('div');d.className='msg '+(m.uid===uid?'me':'them');
  const t=typeof m.ts==='number'?new Date(m.ts).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):'';
  d.innerHTML=`<small>${esc(m.name)} ${t}</small><div>${esc(m.text)}</div>`;$('msgs').append(d);$('msgs').scrollTop=1e9}
const send=text=>push(R('messages'),{uid,name:nick,text,ts:serverTimestamp()});
$('chatForm').onsubmit=e=>{e.preventDefault();const t=$('msg').value.trim();if(t){send(t);$('msg').value=''}};
document.querySelector('.emojis').onclick=e=>{const b=e.target.closest('button');if(b)send(b.dataset.e)};

// ---------- API key modal ----------
$('btnSettings').onclick=()=>{$('ytKey').value=localStorage.ytKey||'';$('settings').hidden=false};
$('btnCloseKey').onclick=()=>$('settings').hidden=true;
$('btnSaveKey').onclick=()=>{localStorage.ytKey=$('ytKey').value.trim();$('settings').hidden=true;toast('Key saved in this browser')};
