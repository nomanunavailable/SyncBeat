// SyncBeat v2: synced YouTube listening rooms, host-only playback control, ad-aware sync. No build step.
import {firebaseConfig,defaultYouTubeKey} from './config.js';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {getAuth,signInAnonymously} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {getDatabase,ref,get,update,push,remove,onValue,onChildAdded,onDisconnect,serverTimestamp,query,limitToLast,set} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dec=s=>{const t=document.createElement('textarea');t.innerHTML=s;return t.value};
function toast(m){const t=$('toast');t.textContent=m;t.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>t.classList.remove('show'),3000)}

const app=initializeApp(firebaseConfig),db=getDatabase(app);
let offset=0; onValue(ref(db,'.info/serverTimeOffset'),s=>offset=s.val()||0);
const now=()=>Date.now()+offset;                       // server-corrected clock
let uid='',nick=sessionStorage.nick||'',room='',player=null,ready=false,lock=false,pb=null,prevVid='',prevAt=0,dragging=false,found=[],queueItems={},hostId='',members={};
// Anonymous sign-in gives each browser a stable uid, which the database rules use to enforce host-only control.
const authReady=signInAnonymously(getAuth(app)).then(c=>{uid=c.user.uid}).catch(()=>{});
async function needAuth(){await authReady;if(!uid)toast('Turn on Anonymous sign-in in Firebase Authentication');return !!uid}
const isHost=()=>!!uid&&hostId===uid;
const R=p=>ref(db,`rooms/${room}/${p}`);

// ---------- Landing ----------
$('nick').value=nick;
const param=new URLSearchParams(location.search).get('room'); if(param)$('code').value=param.toUpperCase().slice(0,6);
function getNick(){nick=$('nick').value.trim();if(!nick){toast('Enter a nickname first');return false}sessionStorage.nick=nick;return true}
const genCode=()=>{const a='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';return Array.from({length:6},()=>a[Math.random()*a.length|0]).join('')};
$('btnCreate').onclick=async()=>{
  if(!getNick()||!await needAuth())return;
  try{let c;do{c=genCode()}while((await get(ref(db,`rooms/${c}/host`))).exists());
    await update(ref(db),{[`rooms/${c}/hostId`]:uid,[`rooms/${c}/host`]:nick,[`rooms/${c}/createdAt`]:serverTimestamp()});enter(c)}
  catch(e){toast('Create failed: '+(e.code||e.message))}
};
$('btnJoin').onclick=async()=>{
  if(!getNick()||!await needAuth())return;const c=$('code').value.trim().toUpperCase();
  if(c.length!==6)return toast('Room codes have 6 characters');
  try{(await get(ref(db,`rooms/${c}/host`))).exists()?enter(c):toast('Room '+c+' does not exist')}
  catch(e){toast('Join failed: '+(e.code||e.message))}
};

// ---------- Room ----------
function enter(c){
  room=c;$('landing').hidden=true;$('room').hidden=false;$('roomCode').textContent=c;
  history.replaceState(null,'',`?room=${c}`);
  const me=R(`members/${uid}`);
  onValue(ref(db,'.info/connected'),s=>{if(s.val()){set(me,nick);onDisconnect(me).remove()}}); // presence
  onValue(R('members'),s=>{members=s.val()||{};renderMembers()});
  onValue(R('hostId'),s=>{hostId=s.val()||'';renderMembers();renderQueue();show(found);updateControls()});
  onValue(R('queue'),s=>{queueItems=s.val()||{};renderQueue()});
  onValue(R('playback'),s=>{pb=s.val();
    if(pb&&pb.updatedBy&&pb.updatedBy!==nick&&pb.updatedAt!==prevAt)$('status').textContent=pb.videoId!==prevVid?`${pb.updatedBy} started a new track`:`${pb.updatedBy} ${pb.isPlaying?'resumed':'paused'} the track`;
    if(pb){prevVid=pb.videoId;prevAt=pb.updatedAt}applyPB()});
  onChildAdded(query(R('messages'),limitToLast(100)),s=>addMsg(s.val()));
  $('overlay').hidden=false;initPlayer();
}
function renderMembers(){
  $('members').innerHTML=Object.entries(members).map(([id,n])=>`<span data-u="${id}" class="${id===hostId?'host':''}">${id===hostId?'★ ':''}${esc(n)}</span>`).join('')}
$('members').onclick=e=>{const s=e.target.closest('[data-u]');if(!s||!isHost()||s.dataset.u===uid)return;
  const name=members[s.dataset.u];if(confirm(`Make ${name} the host?`))update(ref(db),{[`rooms/${room}/hostId`]:s.dataset.u,[`rooms/${room}/host`]:name})};
function updateControls(){
  ['btnPlay','btnNext','seek'].forEach(i=>$(i).disabled=!isHost());
  $('hostLabel').textContent=isHost()?'You are the host. Tap a member to hand over control.':'Only the host controls playback. You can add songs and chat.'}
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
// Ad detection: the host records the real track length; if our player reports a different length, an ad is playing here.
const inAd=()=>!!(pb&&ready&&pb.duration&&pb.durationFor===pb.videoId&&player.getDuration&&player.getDuration()>0&&Math.abs(player.getDuration()-pb.duration)>1.5);
function applyPB(){
  if(!pb||!ready)return;
  $('nowTitle').textContent=pb.title||'Nothing playing';$('btnPlay').textContent=pb.isPlaying?'⏸':'▶';
  if(!pb.videoId)return;
  lock=true;setTimeout(()=>lock=false,1000);
  const exp=expected(),cur=player.getVideoData&&player.getVideoData().video_id;
  if(cur!==pb.videoId){pb.isPlaying?player.loadVideoById(pb.videoId,exp):player.cueVideoById(pb.videoId,exp);return}
  if(inAd())return;                                    // never seek during an ad
  if(Math.abs(player.getCurrentTime()-exp)>1.5)player.seekTo(exp,true);
  const st=player.getPlayerState();
  if(pb.isPlaying&&st!==1&&st!==3)player.playVideo();
  if(!pb.isPlaying&&st===1)player.pauseVideo();
}
function onStateChange(e){
  if(!pb||!pb.videoId)return;
  if(e.data===1&&isHost()){                            // host publishes the true track length
    const d=player.getDuration();
    if(d>0&&(pb.durationFor!==pb.videoId||d>pb.duration+1.5))update(R('playback'),{duration:d,durationFor:pb.videoId})}
  if(e.data===0&&!lock&&isHost()&&!inAd())next(pb.videoId);   // only the host advances the queue
}
function pushPB(o={}){
  if(!isHost())return toast('Only the host can control playback');
  const t=ready?(inAd()?expected():(player.getCurrentTime()||0)):0;
  return update(R('playback'),{isPlaying:pb?pb.isPlaying:false,currentTime:t,...o,updatedAt:serverTimestamp(),updatedBy:nick})}
async function next(endedId){
  if(!isHost())return toast('Only the host can skip');
  const s=await get(R('queue'));let first=null;s.forEach(c=>{if(!first)first=[c.key,c.val()]});
  if(!first){if(endedId)pushPB({isPlaying:false});else toast('Queue is empty');return}
  await remove(R(`queue/${first[0]}`));
  pushPB({videoId:first[1].videoId,title:first[1].title,isPlaying:true,currentTime:0});
}
const playNow=v=>pushPB({videoId:v.videoId,title:v.title,isPlaying:true,currentTime:0});
$('btnPlay').onclick=()=>{if(!pb||!pb.videoId)return toast('Pick a song first');pushPB({isPlaying:!pb.isPlaying})};
$('btnNext').onclick=()=>next();
$('btnSync').onclick=()=>{ // manual resync, also acts as a tap that unlocks audio
  if(!pb||!pb.videoId||!ready)return;
  if(player.getVideoData().video_id!==pb.videoId)return applyPB();
  player.seekTo(expected(),true);pb.isPlaying?player.playVideo():player.pauseVideo();toast('Resynced')};
$('vol').oninput=e=>ready&&player.setVolume(e.target.value);
$('seek').onpointerdown=()=>dragging=true;
$('seek').onchange=e=>{dragging=false;if(!ready||!pb||!pb.videoId)return;pushPB({currentTime:e.target.value/1000*(pb.duration||player.getDuration()||0)})};
document.addEventListener('visibilitychange',()=>{if(!document.hidden)applyPB()}); // re-sync when the tab or screen wakes
setInterval(()=>{if(ready&&!dragging&&!inAd()&&player.getDuration&&player.getDuration()>0)$('seek').value=player.getCurrentTime()/player.getDuration()*1000},500);
setInterval(()=>{                                        // drift correction every 2s
  if(!ready||!pb||!pb.videoId)return;
  const ad=inAd();$('adNote').textContent=ad?'Ad playing on your device. Tap the video to use YouTube’s Skip ad button when it appears. Sync resumes after the ad.':'';
  if(ad)return;
  const st=player.getPlayerState();
  if(!pb.isPlaying){if(st===1)player.pauseVideo();return}
  if(st===2){player.playVideo();return}                  // undo a local pause so the room stays in sync
  if(st!==1)return;                                      // skip while buffering
  const exp=expected();if(Math.abs(player.getCurrentTime()-exp)>1.5){lock=true;setTimeout(()=>lock=false,1000);player.seekTo(exp,true)}
},2000);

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
function show(items){found=items;$('results').innerHTML=items.length?items.map((v,i)=>`<div class="item"><img src="${esc(v.thumb)}" alt=""><div><b>${esc(v.title)}</b>${esc(v.by)}</div>${isHost()?`<button data-a="play" data-i="${i}">Play now</button>`:''}<button data-a="add" data-i="${i}">+ Queue</button></div>`).join(''):''}
function renderQueue(){const k=Object.keys(queueItems);
  $('queue').innerHTML=k.length?k.map(id=>{const v=queueItems[id];return `<div class="item"><img src="${esc(v.thumb)}" alt=""><div><b>${esc(v.title)}</b>${esc(v.by||'')}</div>${isHost()?`<button data-a="qplay" data-k="${id}">Play</button><button data-a="qdel" data-k="${id}" aria-label="Remove">✕</button>`:''}</div>`}).join(''):'<p class="muted">Queue is empty. Add a song above.</p>'}
$('results').onclick=e=>{const b=e.target.closest('button');if(!b)return;const v=found[b.dataset.i];
  if(b.dataset.a==='play')playNow(v);else{push(R('queue'),{...v,by:nick});toast('Added to queue')}};
$('queue').onclick=e=>{const b=e.target.closest('button');if(!b||!isHost())return;const v=queueItems[b.dataset.k];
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
