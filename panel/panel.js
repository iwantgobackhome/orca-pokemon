'use strict';

// Orca's frame facade unwraps the worker response and preserves user gestures for shell calls.
const $ = id => document.getElementById(id);
const request = (name, input) => window.orca.plugin.request(name, input);
const typeNames = {
  normal:'노말', fire:'불꽃', water:'물', electric:'전기', grass:'풀', ice:'얼음', fighting:'격투', poison:'독',
  ground:'땅', flying:'비행', psychic:'에스퍼', bug:'벌레', rock:'바위', ghost:'고스트', dragon:'드래곤',
  dark:'악', steel:'강철', fairy:'페어리',
};
const ballNames = { ball:'몬스터볼', greatBall:'슈퍼볼', ultraBall:'하이퍼볼', quickBall:'퀵볼', masterBall:'마스터볼' };
const ballEffects = { ball:'기본 포획률', greatBall:'기본 포획률의 1.5배', ultraBall:'기본 포획률의 2배',
  quickBall:'첫 투구 3배 · 이후 1배', masterBall:'모든 야생 포켓몬 포획률 100%' };
const ballIcon = (key,label) => '<i class="pokeball '+escapeHtml(key)+'" '+
  (label ? 'role="img" aria-label="'+escapeHtml(label)+'" title="'+escapeHtml(label)+'"' : 'aria-hidden="true"')+'></i>';
const syncNames = { local:'로컬 저장', connecting:'인증 대기', synced:'동기화 완료', pending:'동기화 대기', conflict:'저장본 선택', displaced:'진행 일시정지', offline:'오프라인으로 진행 중', error:'저장 확인' };
const recordNames = { caught:'잡음', seen:'발견' };
const starters = [1,4,7];
const pageSize = 20;
// Inclusive National Pokédex boundaries. Progress uses only the local discovery record.
const generationEnds = [151,251,386,493,649,721,809,905,1025];
const species = new Map();
const pendingSpecies = new Map();
const spriteFallbacks = new Map();
const buddyMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let game = null, sync = null, page = 'home', ball = 'ball', wildId = null;
let buddyArtwork = null;
let snapshotSeq = 0, dexSeq = 0, detailSeq = 0, pendingAction = false, pendingSync = false;
let dexOffset = 0, boxOffset = 0, searchTimer = 0, refreshTimer = 0, dueTimer = 0;
let modal = null, returnTo = null, ringStart = 0, animation = 0, lastTiming = 1;
let freezeTiming = false;
let pendingThrow = null, cancelCapture = null;
let lastPointerThrow = -Infinity;
let lastPointerBuy = null;
let trainerSection = 'report';
let achievementCategory = '수집';
let pendingClaim = null, editingRealWeather = false, savingWeather = false;
let cityTimer = 0, citySeq = 0, cities = [], cityStatus = '', weatherError = '';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
})[char]);
const num = n => Number(n).toLocaleString('ko-KR');
const percentFormat = new Intl.NumberFormat('ko-KR', {
  style:'percent', maximumFractionDigits:1,
});
const dexPercentFormat = new Intl.NumberFormat('ko-KR', {
  style:'percent', maximumSignificantDigits:4,
});
const percent = (n,format=percentFormat) => Number.isFinite(n) ? format.format(n) : '확인 중';
const numberTag = id => '#' + String(id).padStart(4, '0');
const sName = id => species.get(id)?.name ?? '도감 ' + numberTag(id);
const memberName = p => p.appearance?.name ?? game.boxSpecies[p.speciesId]?.name ?? sName(p.speciesId);
const disabled = condition => condition ? ' disabled' : '';
const attr = (key, value) => ' data-' + key + '="' + escapeHtml(value) + '"';
const btn = (label, action, attrs = '', css = '', off = false) =>
  '<button type="button" class="' + css + '"' + attr('action',action) + attrs + disabled(off) + '>' + escapeHtml(label) + '</button>';
const nav = (label,target) => '<button class="text-button" type="button"' + attr('nav',target) + '>' + escapeHtml(label) + ' ›</button>';
const shinyName = (name, shiny) => shiny ? '✦ '+name : name;
const titleTierNames = {bronze:'브론즈',silver:'실버',gold:'골드',rainbow:'레인보우'};
const tierClass = tier => Object.hasOwn(titleTierNames,tier) ? ' tier-'+tier : '';
const trainerTitle = (title,tier) => title ? ' <span class="trainer-title'+tierClass(tier)+'">'+escapeHtml(title)+'</span>' : '';
const art = (id, css = '', shiny = false, artId) => '<img class="art ' + css + (shiny ? ' shiny-fallback' : '') +
  '" alt="" draggable="false" src="../sprites/dex/' + (artId ? 'forms/' + Number(artId) : Number(id)) + '.png"' + attr('sprite', Number(id)) + (artId ? attr('art-id',artId) : '') + (shiny ? ' data-shiny' : '') + '>';
const tagList = types => '<span class="tags">' + (types ?? []).map(t =>
  '<span class="type ' + escapeHtml(t) + '">' + escapeHtml(typeNames[t] ?? '기타') + '</span>').join('') + '</span>';
const titleRow = (title, suffix = '') => '<div class="section-head"><h3>' + title + '</h3>' + suffix + '</div>';
const countTag = label => '<span class="counter">' + label + '</span>';
const badge = label => '<span class="badge">' + label + '</span>';
const facts = rows => '<dl class="data-grid">' + rows.map(([label,value]) =>
  '<dt>' + escapeHtml(label) + '</dt><dd>' + escapeHtml(value) + '</dd>').join('') + '</dl>';
const pager = (kind,start,total,size) => '<div class="pager">' +
  btn('이전',kind+'-prev','','',start===0) + '<span>' + num(start+1) + '–' + num(Math.min(start+size,total)) +
  ' / ' + num(total) + '</span>' + btn('다음',kind+'-next','','',start+size>=total) + '</div>';

function showNotice(text) {
  if (text) toast('notice',text);
  else if ($('event-toast').dataset.kind==='notice') dismissToast();
}

// Keep focus on the same logical control when a live update replaces a card.
function controlSelector(node) {
  if (node?.hasAttribute('popovertarget')) return 'button[popovertarget="'+CSS.escape(node.getAttribute('popovertarget'))+'"]';
  if (!node?.dataset || (!node.dataset.action && !node.dataset.nav)) return null;
  if (node.dataset.action==='buy') {
    const key=node.dataset.product ? 'product' : 'ball';
    return 'button[data-action="buy"][data-'+key+'="'+CSS.escape(node.dataset[key])+'"]';
  }
  return 'button' + Object.entries(node.dataset).map(([key,value]) =>
    '[data-' + key.replace(/[A-Z]/g, c => '-' + c.toLowerCase()) + '="' + CSS.escape(value) + '"]').join('');
}
const previousHtml = new WeakMap();
function replace(id, html) {
  const node = $(id);
  if (previousHtml.get(node) === html) return;
  const focus = node.contains(document.activeElement) && controlSelector(document.activeElement);
  node.innerHTML = html;
  previousHtml.set(node,html);
  for (const image of node.querySelectorAll('img[data-shiny]')) void showShinySprite(image);
  if (focus) node.querySelector(focus)?.focus({preventScroll:true});
}

function remember(row) { if (row) species.set(row.id,row); }
function loadSpecies(id) {
  if (species.has(id)) return Promise.resolve(species.get(id));
  if (!pendingSpecies.has(id)) {
    const job = request('dex.page',{query:String(id),limit:1}).then(result => {
      const row = result.rows.find(item => item.id === id);
      remember(row);
      return row;
    }).finally(() => pendingSpecies.delete(id));
    pendingSpecies.set(id,job);
  }
  return pendingSpecies.get(id);
}

// Older opaque frames allow only data: images. Load individual visible failures over the same worker bridge.
function spriteData(id, shiny = false, artId) {
  const key=(shiny ? 'shiny-' : '')+(artId || id);
  let job = spriteFallbacks.get(key);
  if (!job) {
    const read=artId ? request('dex.sprite',{id,shiny,artId}) : shiny ? request('dex.sprite',{id,shiny:true}) :
      request('dex.sprite',{id}).catch(()=>request('dex.sprite',{speciesId:id}));
    job = read.then(value => {
      if (value.shinyFallback || !value.url?.startsWith('data:image/png;base64,')) {
        if (shiny) return null;
        throw new Error();
      }
      return value.url;
    }).catch(error => {
      if (spriteFallbacks.get(key)===job) spriteFallbacks.delete(key);
      throw error;
    });
    spriteFallbacks.set(key,job);
    if (spriteFallbacks.size > 64) spriteFallbacks.delete(spriteFallbacks.keys().next().value);
  }
  return job;
}
async function showShinySprite(image) {
  try {
    const url=await spriteData(Number(image.dataset.sprite),true,Number(image.dataset.artId));
    if (!url || !image.isConnected) return;
    const decoded=new Image();
    decoded.src=url;
    await decoded.decode();
    if (image.isConnected) { image.src=url; image.classList.remove('shiny-fallback'); }
  } catch { /* The normal image remains visible with the shiny palette. */ }
}
const battleBackData=new Map();
document.addEventListener('error', async event => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.dataset.sprite || image.dataset.retried) return;
  // A constrained frame or missing shiny loop can reject a picture source.
  // Remove it so the existing Pokédex fallback can take effect.
  const picture=image.closest('picture');
  const source=Array.from(picture?.querySelectorAll('source') ?? []).find(s=>!s.media || matchMedia(s.media).matches);
  if (source?.dataset.formArt) {
    const key=source.srcset;
    if (!key.startsWith('data:')) {
      if (!battleBackData.has(key)) {
        const form=source.dataset.formArt;
        battleBackData.set(key,request('battle.formArt',{id:Number(image.dataset.sprite),form:/^\d+$/.test(form) ? Number(form) : form,
          shiny:image.hasAttribute('data-shiny'),facing:source.dataset.facing,still:source.dataset.still==='true'}).catch(()=>null));
        if (battleBackData.size>16) battleBackData.delete(battleBackData.keys().next().value);
      }
      const art=await battleBackData.get(key);
      if (!source.isConnected || source.srcset!==key) return;
      if (art?.url) { source.srcset=art.url; return; }
      battleBackData.delete(key);
    }
    if (image.dataset.artId) { picture.replaceWith(image); return; }
    picture.outerHTML=battleSprite({speciesId:Number(image.dataset.sprite),shiny:image.hasAttribute('data-shiny')},
      source.dataset.facing==='back' ? 'ally' : 'foe',source.media==='all');
    return;
  }
  if (source?.hasAttribute('data-battle-back') && !source.srcset.startsWith('data:') && matchMedia(source.media).matches) {
    const key=source.srcset;
    if (!battleBackData.has(key)) {
      battleBackData.set(key,request('battle.allyBack',{id:Number(image.dataset.sprite),shiny:image.hasAttribute('data-shiny'),still:source.dataset.still==='true'}).catch(()=>null));
      if (battleBackData.size>16) battleBackData.delete(battleBackData.keys().next().value);
    }
    const result=await battleBackData.get(key);
    if (!source.isConnected || source.srcset!==key) return;
    if (result?.url?.startsWith('data:image/webp;base64,')) {
      source.srcset=result.url;
      return;
    }
    battleBackData.delete(key);
  }
  if (source?.hasAttribute('data-battle-back') && source.dataset.still==='true') { image.hidden=true; return; }
  if (source) { source.remove(); return; }
  image.dataset.retried = 'true';
  try {
    const url=await spriteData(Number(image.dataset.sprite),false,Number(image.dataset.artId));
    if (!image.hasAttribute('data-shiny') || image.classList.contains('shiny-fallback')) image.src=url;
  }
  catch { image.alt = '그림 없음'; }
},true);

function renderStatus() {
  renderPcBanner();
  $('sync-pill').dataset.state = sync?.status ?? '';
  $('sync-pill').querySelector('span').textContent = sync?.offline ? '오프라인으로 진행 중' : syncNames[sync?.status] ?? '저장 상태';
  const last = sync?.lastSyncedAt;
  const code = sync?.status;
  const conflict = sync?.conflict;
  const choices = conflict ? '<div class="card stack"><h3>이어갈 저장본 선택</h3><p class="muted">선택한 진행을 이 PC와 클라우드에 적용해요.</p>' +
    (conflict.localAvailable ? btn('이 PC의 진행 선택','resolve',attr('choice','local'),'',pendingSync || !!sync.canReclaim) : '') +
    conflict.heads.map((head,index) => btn('클라우드 · '+head.label,'resolve',attr('choice','cloud')+attr('index',index),'',pendingSync || !!sync.canReclaim)).join('') + '</div>' : '';
  replace('sync-state','<div class="card stack"><div class="row-between"><h3>진행 저장</h3>' +
    badge(syncNames[code] ?? '확인 중') + '</div><p>' + escapeHtml(sync?.message ?? '저장 상태를 확인하고 있어요.') +
    '</p><p class="minor">최근 동기화 · ' + (last ? new Date(last).toLocaleString('ko-KR') : '기록 없음') +
    '</p><div class="actions">' + btn('지금 동기화','sync-now','','',pendingSync || code==='displaced' || !code || code==='local' || code==='conflict' || !!sync?.driveImport) +
    (sync?.canReclaim ? btn('이 PC에서 계속','sync-reclaim','','primary',pendingSync) : '') +
    btn('상태 새로고침','sync-status') + '</div></div>' + choices +
    (sync?.driveImport ? '<div class="card stack"><h3>Drive 백업 가져오기</h3><p>이전에 연결한 Drive 백업을 이 계정으로 옮길 수 있어요. 선택을 마치면 Drive 연결을 해제해요.</p><div class="actions">' +
      btn('Drive 백업 가져오기','import-drive','','',pendingSync) + btn('가져오지 않기','skip-drive','','',pendingSync) + '</div></div>' : ''));
}

function encryptedArt(p, buddy = false) {
  return '<span class="encrypted-art" data-glitch="'+escapeHtml(p.uid)+'"'+(buddy ? ' data-pet-sheet' : '')+
    ' role="img" aria-label="암호화된 포켓몬">'+art(p.speciesId,'',p.shiny,p.appearance?.artId)+'<canvas width="26" height="26"></canvas></span>';
}
async function drawEncrypted(slot) {
  if (slot.dataset.ready || slot.dataset.loading) return;
  const image=slot.querySelector('img');
  if (!image?.complete || !image.naturalWidth) return;
  slot.dataset.loading='1';
  let source=image, sw=image.naturalWidth, sh=image.naturalHeight;
  if (slot.hasAttribute('data-pet-sheet')) {
    const member=game?.state.box[slot.dataset.glitch];
    const pet=member && await loadBuddyImage(member.speciesId,'buddy.sprite','').catch(()=>null);
    if (pet) { source=pet; sw=pet.naturalWidth/8; sh=pet.naturalHeight; }
  }
  if (source===image && !image.src.startsWith('data:')) {
    const id=Number(image.dataset.sprite), artId=Number(image.dataset.artId);
    const data=(image.hasAttribute('data-shiny') && await spriteData(id,true,artId).catch(()=>null)) || await spriteData(id,false,artId).catch(()=>null);
    if (data) {
      const decoded=new Image();decoded.src=data;
      try { await decoded.decode();source=decoded;sw=decoded.naturalWidth;sh=decoded.naturalHeight; } catch {}
    }
  }
  if (!slot.isConnected) return;
  const canvas=slot.querySelector('canvas'), ctx=canvas.getContext('2d'), size=canvas.width;
  ctx.clearRect(0,0,size,size);
  ctx.drawImage(source,0,0,sw,sh,0,0,size,size);
  if (!buddyMotion.matches) {
    let pixels;
    try { pixels=ctx.getImageData(0,0,size,size); }
    catch { slot.dataset.ready='1';return; }
    const original=new Uint8ClampedArray(pixels.data);
    const seed=Array.from(slot.dataset.glitch).reduce((n,c)=>Math.imul(n,31)+c.charCodeAt(0)>>>0,0);
    for (let y=0;y<size;y++) {
      const band=(Math.floor(y/3)*13+seed)%7, shift=band===0?-2:band===2?3:0;
      for(let x=0;x<size;x++){
        const target=(y*size+x)*4, sx=x-shift;
        if(sx<0 || sx>=size){pixels.data[target+3]=0;continue;}
        const src=(y*size+sx)*4;
        for(let c=0;c<4;c++)pixels.data[target+c]=band===2 && c<3?255-original[src+c]:original[src+c];
      }
    }
    ctx.putImageData(pixels,0,0);
  }
  slot.dataset.ready='1';
}
function paintEncrypted() {
  for(const slot of document.querySelectorAll('.encrypted-art:not([data-ready])')) void drawEncrypted(slot);
}
document.addEventListener('load',e=>{
  const slot=e.target.closest?.('.encrypted-art');if(slot)void drawEncrypted(slot);
},true);
function lockDetails(p) {
  const e=p.encrypted;
  return '<p>🔒 암호화됨 · 잠긴 지 '+e.days+'일'+(e.days?' · 몸값 인상 D+'+Math.min(e.days,8):'')+'</p>'+
    btn('복호화 키 '+num(e.price)+'P','battle-ransom',attr('uid',p.uid),'primary',pendingAction || e.inBattle || game.shop.balance<e.price)+
    (e.inBattle?' <small>상대 팀 출전 중</small>':game.shop.balance<e.price?' <small>잔액 부족</small>':'');
}
function buddyArt(id, thumbnail = false, shiny = false) {
  const p=game.state.box[game.state.buddy];
  if (p?.encrypted) return '<span id="'+(thumbnail?'buddy-idle-art':'buddy-art')+'">'+encryptedArt(p,true)+'</span>';
  const slot=thumbnail ? 'buddy-idle-art' : 'buddy-art';
  const label=shinyName(p ? memberName(p) : sName(id),shiny)+(thumbnail ? '의 대기 모습' : '의 전투 모습');
  return '<span id="'+slot+'" role="img" aria-label="'+escapeHtml(label)+'">'+art(id,shiny ? 'shiny-fallback' : '',false,p?.appearance?.artId)+'</span>';
}

function friendshipHearts(member) {
  const value=member.friendship;
  return '<span class="tier-hearts" role="meter" aria-label="친밀도" aria-valuemin="0" aria-valuemax="255" aria-valuenow="'+value+
    '" style="--fill:'+value/255*100+'%"><span aria-hidden="true">♥♥♥♥♥</span></span>';
}

function memberCard(uid, boxed = false) {
  const {state} = game;
  const member = state.box[uid];
  const sortable=!boxed && state.party.length>1 && !game.battleBoard?.league.roster;
  const sortKeys=sortable ? ' aria-describedby="party-sort-hint" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"' : '';
  const grip=sortable ? '<span class="party-grip" aria-hidden="true"></span>' : '';
  if (member.encrypted) return '<button type="button" class="member encrypted-member" data-action="member"'+attr('uid',uid)+sortKeys+'>'+grip+
    (uid===state.buddy ? badge('동행') : '')+encryptedArt(member)+'<strong>'+escapeHtml(member.encrypted.name)+memberMarks(member)+'</strong><small>Lv.?? · 암호화됨</small></button>';
  const name=escapeHtml(shinyName(memberName(member),member.shiny));
  const choice=game.evolutionChoices?.[uid]?.length;
  return '<button type="button" class="member"' + attr('action','member') + attr('uid',uid) + sortKeys+' title="'+name+' · 레벨 '+member.level+'">' + grip +
    (uid===state.buddy ? badge('동행') : '') + art(member.speciesId,'',member.shiny,member.appearance?.artId) + '<strong>'+name+memberMarks(member)+'</strong>'+
    (boxed ? '' : '<small>Lv. '+member.level+'</small>'+friendshipHearts(member))+
    (choice ? '<span class="evolution-ready" title="진화 선택 가능"><span aria-hidden="true">↑</span><span class="sr-only">진화 선택 가능</span></span>' : '')+'</button>';
}

const reactionSlot = id => '<div id="'+id+'" class="buddy-reaction" aria-live="polite" aria-atomic="true"></div>';
const reactionKeys = new Map();
function showReaction(id, reaction) {
  const slot=$(id);
  if (!slot) return;
  const text=reaction?.text, key=reaction?.key;
  if (!text || !key) {
    slot.replaceChildren();
    reactionKeys.delete(id);
    return;
  }
  if (slot.firstElementChild?.textContent!==text) {
    const line=document.createElement('p');
    line.textContent=text;
    slot.replaceChildren(line);
  }
  if (reactionKeys.get(id)!==key && !buddyMotion.matches) {
    slot.animate([{transform:'translateY(3px) scale(.985)',opacity:.6},{transform:'none',opacity:1}],{duration:190,easing:'ease-out'});
  }
  reactionKeys.set(id,key);
}

function tierMeter(member,tier) {
  if (member?.encrypted) return '친밀도 ??';
  if (!tier?.name || !Number.isFinite(tier.min) || !Number.isFinite(member?.friendship)) return '';
  const cap=tier.next===null, span=cap ? 1 : tier.next-tier.min;
  if (!(span>0)) return '';
  const value=cap ? span : Math.min(span,Math.max(0,member.friendship-tier.min));
  const label=cap ? '최고 단계' : '다음 단계까지 '+num(span-value);
  return '<div class="friendship-tier"><span class="tier-badge">'+escapeHtml(tier.name)+'</span>'+
    '<span class="tier-hearts" role="meter" aria-label="친밀도 단계" aria-valuemin="0" aria-valuemax="'+span+
    '" aria-valuenow="'+value+'" aria-valuetext="'+escapeHtml(tier.name+' · '+label)+'" style="--fill:'+value/span*100+'%">'+
    '<span aria-hidden="true">♥♥♥♥♥</span></span><small>'+label+'</small></div>';
}

function memberMeters(member) {
  const meter = (label, css, value, max) => {
    const atCap = max === null;
    const readout = atCap ? '최고 레벨' : num(value)+' / '+num(max);
    const spoken = atCap ? readout : num(max)+' 중 '+num(value);
    return '<label class="growth-row '+css+'"><span>'+label+'</span><meter min="0" max="'+(max ?? 1)+
      '" value="'+(atCap ? 1 : value)+'" aria-valuetext="'+spoken+'"></meter><span aria-hidden="true">'+readout+'</span></label>';
  };
  return '<div class="growth-meters">'+
    meter('경험치','growth-exp',member.exp,member.nextLevelExp)+
    meter('친밀도','growth-friendship',member.friendship,255)+'</div>';
}
function starterView() {
  const names = ['이상해씨','파이리','꼬부기'];
  const types = ['grass','fire','water'];
  return '<div class="hero"><div class="hero-info"><div class="kicker"><i aria-hidden="true"></i>첫 만남</div>'+
    '<h2 class="hero-title">첫 파트너를 골라요</h2><p class="subline">함께 일하며 전국도감을 채워 보세요.</p></div></div>'+
    '<div class="start-grid block">' + starters.map((id,index) => '<button type="button" class="starter"' +
      attr('action','starter')+attr('id',id)+'>' + art(id) + '<strong>' + names[index] + '</strong>' + tagList([types[index]]) + '</button>').join('') +
    '</div><div class="card stack block"><h3>다른 PC에서 이어 하기</h3><p class="minor">첫 파트너를 고르기 전에 기존 트레이너 계정에 로그인하면 저장한 모험을 복원할 수 있어요.</p>' +
    nav('저장 및 계정','sync') + '</div>';
}

function dayPeriod() {
  const hour=new Date().getHours();
  if (hour>=5 && hour<8) return 'dawn';
  if (hour>=8 && hour<17) return 'day';
  if (hour>=17 && hour<20) return 'dusk';
  return 'night';
}
const periodNames={dawn:'새벽',day:'낮',dusk:'해질녘',night:'밤'};
const weatherNames={clear:'맑음',rain:'비',partlyCloudy:'구름 조금',cloudy:'흐림',windy:'강풍',snow:'눈',fog:'안개'};
const weatherIcons={clear:'☀️',rain:'🌧️',partlyCloudy:'🌤️',cloudy:'☁️',windy:'🍃',snow:'❄️',fog:'🌫️'};
const christmasTree='<svg class="christmas-tree" viewBox="0 0 84 116" aria-hidden="true">'+
  '<ellipse cx="41" cy="109" rx="37" ry="5" fill="#415f7355"/><path fill="#754e3c" d="M34 79h11v29H34z"/>'+
  '<path fill="#226856" d="M39 16 19 47l9-2-19 27 13-3L3 97q32 13 72 0L54 68l14 4-19-27 10 2z"/>'+
  '<path fill="#4b9076" d="m39 16-20 31 9-2-19 27 13-3L3 97q13 5 24 6l13-23-9 2 12-26-7 2 7-21z"/>'+
  '<path fill="#e6f4ee" d="m39 16-12 18 7-3 4 4 4-6 7 3zM16 62l-7 10 13-3 6 1 5-5-10 2zM11 86 3 97l12 3 4-4 5 2 5-4-10-1z"/>'+
  '<path d="M22 48q16 11 32 7M15 75q21 12 45 5" fill="none" stroke="#e7bd68" stroke-width="2"/>'+
  '<g fill="#f5b84b"><circle cx="22" cy="49" r="2.8"/><circle cx="47" cy="80" r="3"/></g>'+
  '<g fill="#f07e75"><circle cx="44" cy="54" r="3"/><circle cx="22" cy="77" r="3"/></g>'+
  '<g fill="#c9eef2"><circle cx="32" cy="60" r="2.6"/><circle cx="57" cy="90" r="2.8"/></g>'+
  '<path fill="#ffdb80" d="m39 3 3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z"/>'+
  '<path fill="#be5254" d="M52 98h18v13H52z"/><path fill="#f4ca7a" d="M59 98h4v13h-4z"/></svg>';
const milkyWay='<svg class="milky-way" viewBox="0 0 360 136" preserveAspectRatio="none" aria-hidden="true">'+
  '<defs><pattern id="galaxy-stars" width="29" height="15" patternUnits="userSpaceOnUse">'+
  '<circle cx="3" cy="12" r=".8" fill="#eee6ff"/><circle cx="14" cy="6" r=".65" fill="#d4edff"/>'+
  '<circle cx="24" cy="10" r=".5" fill="#fff0c5"/><circle cx="19" cy="2" r=".55" fill="#ddd2ff"/></pattern></defs>'+
  '<g fill="none" stroke-linecap="round"><path d="M-20 117Q96 118 168 67T380 -3" stroke="#ac9ad9" opacity=".19" stroke-width="36"/>'+
  '<path d="M-17 126Q85 116 175 64T380 -6" stroke="#91c1e3" opacity=".23" stroke-width="17"/>'+
  '<path d="M-10 114Q87 120 172 65T380 -2" stroke="url(#galaxy-stars)" opacity=".9" stroke-width="24"/></g>'+
  '<g fill="#eee6ff"><circle cx="34" cy="45" r="1.3"/><circle cx="79" cy="102" r="1.6"/><circle cx="130" cy="32" r="1"/>'+
  '<circle cx="165" cy="72" r="1.3"/><circle cx="189" cy="17" r="1.6"/><circle cx="213" cy="55" r="1"/>'+
  '<circle cx="256" cy="25" r="1.4"/><circle cx="280" cy="59" r="1"/><circle cx="343" cy="47" r="1.5"/></g>'+
  '<path fill="#fff0b8" d="m212 20 1.7 5.3L219 27l-5.3 1.7L212 34l-1.7-5.3L205 27l5.3-1.7z'+
  'M95 78l1.2 4 4.1 1.2-4.1 1.2-1.2 4-1.2-4-4.1-1.2 4.1-1.2z"/></svg>';
function fieldScene(environment,settings) {
  const period=Object.hasOwn(periodNames,environment?.timeOfDay) ? environment.timeOfDay : dayPeriod();
  const weather=Object.hasOwn(weatherNames,environment?.weather) ? environment.weather : '';
  const icon=weather==='clear' && period==='night' ? '🌙' : weatherIcons[weather];
  const source=settings?.mode==='real' && environment?.weatherSource ? ' · '+(environment.weatherSource==='real' ? '실제 날씨' : '게임 날씨') : '';
  const event=environment?.event;
  const weatherLabel='<span class="field-label">'+(weather ? '<span aria-hidden="true">'+icon+'</span> '+weatherNames[weather]+' · ' : '')+
    '<span class="period-name">'+periodNames[period]+'</span>'+source+'</span>';
  const featured=event?.featured?.length ? '<small class="festival-featured">주인공 '+escapeHtml(event.featured.join('·'))+'</small>' : '';
  const label=event ? '<div class="field-details">'+weatherLabel+'<div class="festival-info"><small class="festival-label">'+escapeHtml(event.name)+
    ' · '+(event.daysRemaining ? num(event.daysRemaining)+'일 남음' : '오늘까지')+'</small>'+featured+'</div></div>' : weatherLabel;
  const landscape='<div class="landscape" aria-hidden="true">'+(event?.background==='milky-way' ? milkyWay : '')+
    '<i class="ridge"></i><i class="treeline"></i><i class="meadow"></i><i class="pines"></i>'+
    (weather ? '<i class="weather-layer"></i>' : '')+
    (event?.background==='christmas' ? christmasTree+'<i class="holiday-lights"></i><i class="holiday-snow"></i>' : '')+'</div>';
  return {attrs:attr('period',period)+attr('weather',weather)+attr('season',environment?.season ?? '')+
    attr('festival',event?.background ?? ''),label,landscape};
}
function fieldBoosts(environment) {
  if (!environment?.boosts?.length) return '';
  const dots=(environment.boostedTypes ?? []).map(t=>'<i class="type '+escapeHtml(t)+'"></i>').join('');
  const names={weather:'날씨',time:'시간대',season:'계절',event:'이벤트',bigTask:'큰 작업',streak:'연속 성공',bug:'벌레 타입'};
  const list=environment.boosts.map(boost=>'<li><strong>'+escapeHtml(names[boost.kind] ?? '보너스')+'</strong><span>'+escapeHtml(boost.label)+
    (Number.isFinite(boost.until) ? '<small>'+new Date(boost.until).toLocaleTimeString('ko-KR',{hour:'numeric',minute:'2-digit'})+'까지</small>' : '')+'</span></li>').join('');
  return '<button type="button" class="field-boosts" popovertarget="boost-list" aria-label="조우 보너스 자세히 보기">'+
    '<span aria-hidden="true">'+dots+'</span>보너스</button><div id="boost-list" popover><h3>조우 보너스</h3><ul class="boost-list">'+list+
    '</ul><p class="minor">날씨와 시간대가 겹치면 더 큰 배율을 적용해요.</p></div>';
}
function catchView() {
  const {state, encounterSpecies:wild, capture} = game;
  const encounter=state.encounter;
  const scene=fieldScene(state.environment,state.settings?.weather);
  const buddyId=currentBuddyId(game);
  const companion=buddyId===null ? '' : buddyArt(buddyId,true,state.box[state.buddy].shiny);
  const options = Object.keys(ballNames).map(key => {
    const stock = state.items[key] ?? 0;
    const baseChance = game.captureByTiming?.[key]?.[0] ?? capture?.[key];
    const label=ballNames[key]+' · '+num(stock)+'개 · '+(key==='quickBall' ? encounter.hasThrown ? '재시도 ' : '첫 투구 ' : '')+'기본 '+percent(baseChance);
    return '<button class="ball-option" type="button"' + attr('action','ball')+attr('ball',key) +
      ' aria-pressed="' + (ball===key) + '" aria-label="'+label+'" title="'+label+'"'+disabled(!stock || pendingAction)+'>'+
      ballIcon(key)+'<small class="stock-count">'+num(stock)+'</small><span class="chance-track" aria-hidden="true"><i style="width:'+((baseChance??0)*100)+'%"></i></span></button>';
  }).join('');
  return '<div class="hero wild"'+scene.attrs+'>'+scene.landscape+
    '<div class="field-heading">'+scene.label+'<span class="timer" id="wild-countdown"></span></div>'+
    '<div class="encounter-stage"><div class="ring-stage'+(encounter.shiny ? ' shiny-ring' : '')+'">'+art(wild.id,'',encounter.shiny,game.encounterAppearance?.artId)+'<i class="timing-ring" id="timing-ring" aria-hidden="true"></i></div>'+
    (companion ? '<div class="field-companion">'+(state.buddyView?.reaction?.text ? '<button type="button" class="buddy-thumb" popovertarget="companion-line" aria-label="동행의 말 듣기">'+
      companion+'</button><div id="companion-line" popover>'+reactionSlot('party-reaction')+'</div>' : companion)+'</div>' : '')+'</div>'+
    '<div class="field-caption wild-caption"><span class="number">야생 포켓몬 · Lv. '+num(encounter.level ?? 1)+(encounter.form ? ' · '+escapeHtml(encounter.form) : '')+
    '</span><h2 class="hero-title">'+escapeHtml(shinyName(game.encounterAppearance?.name ?? wild.name,encounter.shiny))+'</h2>'+tagList(game.encounterAppearance?.types ?? wild.types)+'</div></div>'+
    '<div class="card stack catch-card"><div class="row-between"><h3>볼 선택</h3>'+nav('상점','shop')+'</div>'+
    (state.autoCatchStatus==='held' ? '<p class="minor">이번 만남은 자동 포획을 쉬어요. 링이 작을 때 던지면 최대 1.5배 보너스를 받아요. 마스터볼이 있다면 확실히 잡을 수 있어요.</p>' : '')+
    '<div class="ball-options">'+options+'</div>' +
    '<div class="selection"><strong id="throw-ball-label">'+(ball ? ballNames[ball] : state.items.masterBall ? '마스터볼을 선택하세요' : '보유한 볼 없음')+'</strong>'+
    (ball ? '<span>포획률 <b id="live-chance"></b></span>' : '')+'</div>'+
    '<button type="button" class="primary catch-button" data-action="throw" aria-label="볼 던지기" aria-describedby="throw-ball-label live-chance"' +
    (pendingThrow ? ' aria-disabled="true"' : '') + disabled(!ball || (pendingAction && !pendingThrow)) + '>' +
    (ball ? ballIcon(ball) : '')+'<strong id="throw-verb">'+(pendingThrow ? '던지는 중…' : '던지기')+'</strong></button>'+
    '<details id="ball-guide"><summary>ⓘ 볼과 타이밍</summary><p>막대는 타이밍 1배의 포획률이에요. 링이 작을수록 최대 1.5배까지 올라요. 실패하면 '+(wild.special ? 10 : 30)+'% 확률로 도망가요.</p>'+
    '<p>퀵볼은 첫 투구 3배, 재시도 1배예요. 마스터볼은 언제나 확정 포획이에요.</p><p>현재 타이밍 <b id="live-timing"></b></p></details></div>';
}

function currentBuddyId({state,buddySpecies}) {
  const id=buddySpecies?.id;
  return state.box[state.buddy]?.speciesId===id && state.dex[id]==='caught' ? id : null;
}

async function loadBuddyImage(id, method, css) {
  const {url,shinyFallback}=await request(method,{speciesId:id});
  if (shinyFallback || typeof url!=='string' || !url.startsWith('data:image/webp;base64,')) return null;
  const image=new Image();
  image.className=css;
  image.alt='';
  image.draggable=false;
  image.src=url;
  await image.decode();
  return image;
}

async function showBuddySheet(buddy) {
  const slot=$('buddy-idle-art');
  if (!slot || game.state.box[game.state.buddy]?.appearance) return;
  buddy.sheet??=loadBuddyImage(buddy.id,'buddy.sprite','buddy-idle').catch(()=>null);
  const sheet=await buddy.sheet;
  if (!sheet || sheet.naturalWidth*208!==sheet.naturalHeight*192*8 ||
      !slot.isConnected || buddy!==buddyArtwork || slot.firstElementChild===sheet) return;
  const now=performance.now();
  buddy.started??=now;
  sheet.style.animationDelay=(buddy.started-now)+'ms';
  slot.replaceChildren(sheet);
}

function battleFrame(image) {
  const canvas=document.createElement('canvas');
  canvas.className='buddy-battle';
  // A canvas samples the default frame of an animated image. Keep the same
  // proportions and cap its backing store at twice the largest sidebar slot.
  const scale=Math.min(1,320/Math.max(image.naturalWidth,image.naturalHeight));
  canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
  canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
  return canvas;
}

async function showBuddyBattle(buddy) {
  const slot=$('buddy-art');
  if (!slot) return;
  buddy.battle??=loadBuddyImage(buddy.id,'buddy.battle','buddy-battle').catch(()=>null);
  const image=await buddy.battle;
  if (!image || !slot.isConnected || buddy!==buddyArtwork) return;
  let frame=image;
  if (buddyMotion.matches) {
    try { frame=buddy.still??=battleFrame(image); }
    catch {
      if (slot.firstElementChild===image) {
        slot.innerHTML=art(buddy.id,buddy.shiny ? 'shiny-fallback' : '',false,buddy.artId);
      }
      return;
    }
  }
  if (slot.firstElementChild!==frame) slot.replaceChildren(frame);
}

function homeView() {
  const { state, buddySpecies:buddy } = game;
  const member = state.box[state.buddy], active = !!state.encounter, id=currentBuddyId(game);
  $('research').hidden=!state.research;
  if (state.research) researchView(state.research);
  $('weather').hidden=!state.settings?.weather;
  if (state.settings?.weather) weatherView();
  $('explore-tools').hidden=false;
  const toggle=document.querySelector('.auto-switch');
  toggle.hidden=$('auto-status').hidden=$('auto-settings').hidden=!member;
  $('explore-settings').hidden=!member && $('weather').hidden;
  $('shop-entry').hidden=active || state.autoCatchStatus==='empty';
  $('home-start').hidden=!!member && (active || id!==null);
  if (!$('home-start').hidden) {
    replace('home-start',member ? '<p class="empty">동행 정보를 불러올 수 없어요.</p>' : starterView());
    for (const section of ['auto-empty','home-ambush','home-hero','field-notes']) replace(section,'');
    return;
  }
  replace('home-start','');
  replace('home-ambush',ambushCard()+(state.coordinates ? '<p class="coordinate-count">탈취한 좌표 · 남은 조우 '+state.coordinates+'회</p>' : ''));
  // A freshly loaded panel can still receive snapshots from a pre-auto-catch worker.
  const settings=state.settings?.autoCatch;
  toggle.setAttribute('aria-checked', String(settings?.enabled ?? false));
  toggle.disabled=$('auto-rare').disabled=$('auto-limit').disabled=pendingAction || !settings;
  if (!pendingAction) {
    $('auto-rare').checked=settings?.preferRare ?? true;
    $('auto-limit').value=String(settings?.maxThrows ?? 5);
  }
  const status={ready:'자동 포획 중',waiting:'조우 대기 중',held:'특별 무리 · 직접 던져주세요',manual:'이번 조우는 수동 포획',limit:'최대 투구 수 도달',empty:'볼 부족'};
  const label=status[state.autoCatchStatus] ?? '';
  if ($('auto-status').textContent!==label) $('auto-status').textContent=label;
  replace('auto-empty',state.autoCatchStatus==='empty' ? '<div class="auto-stock" role="status">지금 자동으로 쓸 수 있는 볼이 없어요.'+(active ? '' : nav('상점','shop'))+'</div>' : '');
  const scene=fieldScene(state.environment,state.settings?.weather);
  const buddyName=member.encrypted?.name ?? shinyName(member.appearance?.name ?? buddy.name,member.shiny);
  const mainHero=active ? catchView() : '<div class="hero wild buddy-hero"'+scene.attrs+'>'+scene.landscape+
    '<div class="field-heading">'+scene.label+'<div id="field-bonus"></div></div>'+
    reactionSlot('home-reaction')+buddyArt(id,false,member.shiny)+
    '<div class="field-caption"><div class="field-identity"><h2 class="hero-title"><button type="button" data-action="buddy-detail"'+attr('uid',state.buddy)+
    ' aria-label="'+escapeHtml(buddyName)+' 파티 상세 보기">'+
    escapeHtml(buddyName)+'</button></h2><small id="buddy-level"></small></div>'+
    '<span id="field-hearts"></span></div></div>';
  const guideOpen=$('ball-guide')?.open;
  const guideFocused=document.activeElement===$('ball-guide')?.querySelector('summary');
  replace('home-hero',mainHero);
  if (state.encounter?.shiny && !document.hidden) {
    const stage=$('home-hero').querySelector('.ring-stage'), now=performance.now();
    if (firstShinyAppearance(state.encounter,'Stage')) shinyStageAt=now;
    // Ball selection can replace the hero while its original glow is still fading.
    if (now-shinyStageAt<shinyCueMs && !stage.querySelector('.shiny-fx')) playShinyCue(stage,false,now-shinyStageAt);
  }
  if (guideOpen && $('ball-guide')) $('ball-guide').open=true;
  if (guideFocused) $('ball-guide')?.querySelector('summary').focus({preventScroll:true});
  if (!active) {
    $('buddy-level').textContent=member.encrypted?'Lv.?? · 암호화됨':'Lv. '+member.level;
    replace('field-hearts',member.encrypted?'친밀도 ??':friendshipHearts(member));
    replace('field-bonus',fieldBoosts(state.environment));
  }
  if (active) {
    journalExpanded=false;
    journalObserver.disconnect();
    replace('field-notes','');
  } else renderFieldNotes(state);
  showReaction(active ? 'party-reaction' : 'home-reaction',state.buddyView?.reaction);
  if (id!==null && !member.encrypted) {
    if (!buddyArtwork) buddyArtwork={id,shiny:!!member.shiny,artId:member.appearance?.artId};
    if (active) void showBuddySheet(buddyArtwork);
    else void showBuddyBattle(buddyArtwork);
  }
}

function nextEncounter(state) {
  const gauge=state.gauge;
  let progress='';
  if (Date.now()<state.cooldownUntil) progress='<span><b id="cooldown"></b> 남음</span>';
  else if (gauge?.tokens>0 && gauge.perRoll>0) progress='<progress aria-label="다음 조우 기회" value="'+gauge.tokens+'" max="'+gauge.perRoll+'"></progress>';
  return progress ? '<div class="next-encounter">다음 조우'+progress+'</div>' : '';
}

const journalStoreKey='pokemon.panel.journalSeen.v1';
const seenJournal=new Set();
let journalExpanded=false, journalLoaded=false, journalWrite=Promise.resolve();
async function loadJournalReadState() {
  try {
    const stored=await window.orca.storage.get(journalStoreKey);
    if (Array.isArray(stored)) for (const key of stored.slice(-20)) seenJournal.add(key);
  } catch { /* The current view still tracks read entries if storage is unavailable. */ }
  journalLoaded=true;
  if (page==='home' && game?.state.buddy && !game.state.encounter) renderFieldNotes(game.state);
}

// Two eggs of the same species or two research tasks can finish in the same millisecond.
function journalRows(entries) {
  const counts=new Map();
  return entries.slice().reverse().map(entry=>{
    const id=[entry.at,entry.kind,entry.achievementId || entry.speciesId || 0,Number(!!entry.shiny)].join('.');
    const count=(counts.get(id) || 0)+1;
    counts.set(id,count);
    return {...entry,key:id+'.'+count};
  }).reverse();
}

const journalObserver=new IntersectionObserver(changes=>{
  if (document.hidden || page!=='home' || $('detail').open || game?.state.encounter) return;
  let changed=false;
  for (const {target,isIntersecting,intersectionRatio} of changes) {
    if (!isIntersecting || intersectionRatio<.5 || !target.isConnected) continue;
    journalObserver.unobserve(target);
    const key=target.dataset.journalKey;
    if (seenJournal.has(key)) continue;
    seenJournal.add(key);
    changed=true;
    target.classList.add('journal-read');
  }
  if (changed) {
    const keys=[...seenJournal].slice(-20);
    seenJournal.clear();
    keys.forEach(key=>seenJournal.add(key));
    journalWrite=journalWrite.then(()=>window.orca.storage.set(journalStoreKey,keys)).catch(()=>{});
  }
}, {threshold:.5});

function observeJournal() {
  journalObserver.disconnect();
  if (!document.hidden && page==='home' && !$('detail').open)
    document.querySelectorAll('#journal-list li.unread').forEach(row=>journalObserver.observe(row));
}

function walkingParty(state) {
  return state.party.filter(uid=>uid!==state.buddy).map(uid=>{
    const member=state.box[uid], name=member.encrypted?.name ?? memberName(member);
    return '<button type="button" data-action="member"'+attr('uid',uid)+' aria-label="'+
      escapeHtml((member.shiny ? '이로치 ' : '')+name+' 상세 보기')+'" title="'+escapeHtml(name)+'">'+
      (member.encrypted ? encryptedArt(member) : art(member.speciesId,'',member.shiny,member.appearance?.artId))+(member.shiny ? '<i aria-hidden="true">✦</i>' : '')+'</button>';
  }).join('');
}

const tokenFormat=new Intl.NumberFormat('ko-KR',{notation:'compact',maximumFractionDigits:1});
const journalIcons={research:'✓','research.auto':'✓',weekly:'▤',achievement:'✦','achievement.claim':'✓'};
function journalItem(entry) {
  const date=new Date(entry.at), time=String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0');
  const icon=entry.speciesId ? art(entry.speciesId,'',entry.shiny) :
    '<i class="journal-icon" aria-hidden="true">'+(journalIcons[entry.kind] ?? '·')+'</i>';
  return '<li'+attr('journal-key',entry.key)+(journalLoaded && !seenJournal.has(entry.key) ? ' class="unread"' : '')+'>'+
    '<time datetime="'+date.toISOString()+'" title="'+escapeHtml(date.toLocaleDateString('ko-KR'))+'">'+time+'</time>'+icon+
    '<span class="journal-text" title="'+escapeHtml(entry.text)+'">'+escapeHtml(entry.text)+'</span></li>';
}

function renderFieldNotes(state) {
  const walkers=walkingParty(state);
  replace('field-notes',(walkers ? '<section class="walking-party" aria-label="걸어다니는 파티">'+
    '<h3>걸어다니는 파티</h3><div id="walkers"></div></section>' : '')+
    '<section class="today-card" aria-labelledby="today-title">'+
    '<header><h3 id="today-title">오늘의 기록</h3><div id="field-next"></div></header>'+
    '<dl id="today-numbers"></dl>'+
    '<header class="journal-heading"><h4>최근 소식</h4><span id="journal-toggle"></span></header>'+
    '<ol id="journal-list"></ol><p id="journal-empty" hidden>오늘 첫 기록을 기다려요</p></section>');
  if (walkers) replace('walkers',walkers);
  replace('field-next',nextEncounter(state));
  const today=state.today;
  replace('today-numbers','<div><dt>오늘 포획</dt><dd title="'+num(today.catches)+'">'+tokenFormat.format(today.catches)+'</dd></div>'+
    '<div><dt>오늘 적립'+(today.capReached ? ' 완료' : '')+'</dt><dd>'+num(today.coins)+'<small> / '+num(today.coinsCap)+'P</small></dd></div>'+
    '<div><dt>오늘 토큰</dt><dd title="'+num(today.tokens)+'토큰">'+tokenFormat.format(today.tokens)+'</dd></div>');
  const entries=journalRows(state.journal);
  if (entries.length<=3) journalExpanded=false;
  replace('journal-toggle',entries.length<=3 ? '' : '<button type="button" class="text-button" data-action="journal-more" '+
    'aria-controls="journal-list" aria-expanded="'+journalExpanded+'">'+(journalExpanded ? '접기' : '더 보기')+'</button>');
  replace('journal-list',entries.slice(0,journalExpanded ? 10 : 3).map(journalItem).join(''));
  $('journal-empty').hidden=entries.length>0;
  observeJournal();
}

function rewardText(reward) {
  const parts=[];
  if (reward?.coins) parts.push(num(reward.coins)+'P');
  for (const [key,name] of Object.entries(ballNames)) if (reward?.balls?.[key]) parts.push(name+' '+num(reward.balls[key])+'개');
  return parts.join(' · ');
}
function claimControl(id,available,claimed,subject) {
  if (claimed) return '<span class="claim-state">✓ 받음</span>';
  if (!available) return '';
  return btn(pendingClaim===id ? '받는 중…' : '받기','research-claim',attr('id',id)+' aria-label="'+escapeHtml(subject)+' 보상 받기"','claim-button',pendingAction);
}
function researchView(research) {
  const tasks=Array.isArray(research?.tasks) ? research.tasks : [];
  if (!tasks.length) {
    const message=game.state.starterId ? '새 리서치를 준비하고 있어요.' : '첫 파트너를 고르면 오늘의 리서치가 열려요.';
    replace('research','<h3>오늘의 리서치</h3><p class="empty">'+message+'</p>');
    return;
  }
  const done=tasks.filter(task=>task.done || task.claimed).length;
  const rows=tasks.map(task=>{
    const title=task.title ?? '리서치', max=Math.max(1,Number(task.target)||1);
    const progress=Math.min(max,Math.max(0,Number(task.progress)||0));
    return '<li class="research-task"'+attr('status',task.claimed ? 'claimed' : task.done ? 'ready' : 'active')+'><div class="task-title"><strong>'+escapeHtml(title)+
      '</strong><span>'+num(progress)+' / '+num(max)+'</span></div><progress aria-label="'+escapeHtml(title)+'" max="'+max+'" value="'+progress+'"></progress>'+
      '<div class="task-reward"><span>보상 <b>'+escapeHtml(rewardText(task.reward))+'</b></span>'+claimControl(task.id,task.done,task.claimed,title)+'</div></li>';
  }).join('');
  const bonus=research.bonus;
  const bonusCard=bonus ? '<div class="research-bonus"'+attr('status',bonus.claimed ? 'claimed' : bonus.available ? 'ready' : 'waiting')+'>'+
    '<div class="bonus-symbol" aria-hidden="true">✦</div><div><h4>모두 달성 보너스</h4><p>'+escapeHtml(rewardText(bonus.reward))+'</p>'+
    '<small>'+(bonus.claimed ? '오늘의 보상을 모두 받았어요.' : bonus.available ? '보너스를 받을 수 있어요.' : '리서치 보상을 모두 받으면 열려요.')+'</small></div>'+
    claimControl('bonus',bonus.available,bonus.claimed,'모두 달성 보너스')+'</div>' : '';
  replace('research',titleRow('오늘의 리서치',countTag(done+' / '+tasks.length+' 달성'))+
    '<ul class="research-tasks">'+rows+'</ul>'+bonusCard);
}
function trainerSections() {
  const reportReady=!!game?.state.weeklyReport?.current;
  if (game && !reportReady && trainerSection==='report') trainerSection='sync';
  for (const tab of document.querySelectorAll('#trainer .trainer-links button')) {
    const key=tab.dataset.nav;
    tab.hidden=key==='report' && !reportReady;
    tab.setAttribute('aria-pressed',String(key===trainerSection));
    $(key).hidden=tab.hidden || key!==trainerSection;
  }
}

function weekCard(report, period) {
  if (!report) return '';
  const counts=report.totals ?? {};
  const populated=Object.values(counts).some(value=>value>0);
  const tools={shell:'터미널',write:'파일 편집',read:'파일 탐색',web:'웹 조회',agent:'에이전트',other:'기타 도구'};
  const tool=report.topTool;
  const heading='<header class="week-heading"><div class="week-caption"><span>'+period+' 리포트</span><small>'+escapeHtml(report.week)+
    '</small></div><h3>'+escapeHtml(tool?.title ?? '모험 기록')+'</h3>'+
    (tool ? '<p class="minor">'+escapeHtml(tools[tool.group] ?? '도구')+' '+num(tool.count)+'회 사용</p>' : '')+'</header>';
  if (!populated) return '<article class="week-card">'+heading+'<p class="week-empty">'+ballIcon('ball')+period+' 첫 기록을 기다려요</p></article>';

  const metrics=[['포획','catches'],['작업 성공','successes'],['야생 조우','encounters'],['새 도감','newDex'],
    ['이로치 포획','shinies'],['리서치 수령','researchClaimed'],['도구 호출','tools'],['작업 실패','failures']];
  const numbers=metrics.map(([label,key])=>'<div><dt>'+label+'</dt><dd>'+num(counts[key] ?? 0)+'</dd></div>').join('');
  const signed=n=>n>0 ? '+'+num(n) : num(n);
  const delta=report.delta;
  const comparison=delta && Number.isFinite(delta.catches) && Number.isFinite(delta.successes) ?
    '<p class="week-delta">직전 주 대비 · 포획 '+signed(delta.catches)+' · 작업 성공 '+signed(delta.successes)+'</p>' : '';
  const best=report.bestCatch;
  const bestArt=best && Number.isInteger(best.speciesId) ? '<div class="week-best">'+art(best.speciesId,'',best.shiny)+
    '<div><small>베스트 포획</small><strong>'+escapeHtml(shinyName(best.name,best.shiny))+'</strong></div></div>' : '';
  const types=Array.isArray(report.topTypes) ? report.topTypes.slice(0,3) : [];
  const highlights=bestArt || types.length ? '<div class="week-highlights">'+bestArt+
    (types.length ? '<div class="week-types"><small>자주 잡은 타입</small>'+tagList(types.map(row=>row.type))+'</div>' : '')+'</div>' : '';
  const weekdays=new Set((Array.isArray(report.activeDays) ? report.activeDays : []).map(day=>new Date(day+'T00:00:00Z').getUTCDay()));
  const days=['월','화','수','목','금','토','일'].map((label,i)=>{
    const active=weekdays.has((i+1)%7);
    return '<li class="'+(active ? 'active' : '')+'" aria-label="'+label+'요일 '+(active ? '활동' : '기록 없음')+
      '"><i aria-hidden="true">'+(active ? '✓' : '')+'</i>'+label+'</li>';
  }).join('');
  return '<article class="week-card">'+heading+'<dl class="week-metrics">'+numbers+'</dl>'+comparison+highlights+
    '<div class="week-activity"><header><strong>활동한 날</strong><small>'+num(counts.activeDays ?? 0)+'일 / 7일</small></header>'+
    '<ul class="week-days">'+days+'</ul></div></article>';
}

// Each bar occupies a calendar week. A gap in the saved history keeps its own slot.
function chartWeeks(week,history) {
  const match=/^(\d{4})-W(\d{2})$/.exec(week);
  if (!match) return [];
  const dayMs=86400000, jan4=Date.UTC(Number(match[1]),0,4);
  const thursday=jan4+(4-(new Date(jan4).getUTCDay() || 7)+7*(Number(match[2])-1))*dayMs;
  const records=new Map(history.map(entry=>[entry.week,entry]));
  return Array.from({length:8},(_,i)=>{
    const date=new Date(thursday-(8-i)*7*dayMs), year=date.getUTCFullYear();
    const number=1+Math.floor((date.getTime()-Date.UTC(year,0,1))/(7*dayMs));
    const key=year+'-W'+String(number).padStart(2,'0');
    return {week:key,number,record:records.get(key)};
  });
}

function reportView(view) {
  if (!view?.current) return;
  replace('report-current',weekCard(view.current,'이번 주'));
  $('report-previous').hidden=!view.previous;
  replace('report-last-card',weekCard(view.previous,'지난 주'));
  const weeks=chartWeeks(view.current.week,Array.isArray(view.history) ? view.history : []);
  const peak=Math.max(1,...weeks.flatMap(({record})=>[record?.catches ?? 0,record?.successes ?? 0]));
  const scale=n=>n>0 ? 'max(2px,'+100*n/peak+'%)' : '0%';
  const bars=weeks.map(({number,record})=>'<li><div class="week-bars"><i style="--bar:'+scale(record?.catches)+'"></i>'+
    '<i style="--bar:'+scale(record?.successes)+'"></i></div><small>'+number+'주</small></li>').join('');
  const rows=weeks.map(({week,record})=>'<tr><th scope="row">'+week+'</th><td>'+ (record ? num(record.catches) : '—')+
    '</td><td>'+(record ? num(record.successes) : '—')+'</td></tr>').join('');
  const detailsOpen=$('report-history').querySelector('details')?.open;
  const focused=$('report-history').querySelector('summary')===document.activeElement;
  replace('report-history','<div class="week-history"><header><h4>지난 8주 기록</h4><span class="chart-legend">'+
    '<i></i>포획 <i></i>작업 성공</span></header><ul class="week-chart" aria-hidden="true">'+bars+
    '</ul><details><summary>주별 수치 보기</summary><table aria-label="지난 8주 포획과 작업 성공"><thead><tr><th scope="col">주차</th>'+
    '<th scope="col">포획</th><th scope="col">작업 성공</th></tr></thead><tbody>'+rows+'</tbody></table></details></div>');
  if (detailsOpen) $('report-history').querySelector('details').open=true;
  if (focused) $('report-history').querySelector('summary').focus({preventScroll:true});
}

function trainerView() {
  const {state}=game, buddy=state.box[state.buddy], starter=state.starterId;
  replace('trainer-name',escapeHtml(mp.profile?.name ?? '트레이너')+trainerTitle(state.title,state.titleTier));
  const starterName=({1:'이상해씨',4:'파이리',7:'꼬부기'})[starter] ?? '선택 전';
  const caught=Object.values(state.dex).filter(value=>value==='caught').length;
  const metrics=[['도감 포획',num(caught)+' / 1,025'],['✦ 이로치 포획',num(state.shinyDex?.caught ?? 0)+'종'],
    ['포켓머니',num(game.shop.balance)+'P']];
  replace('trainer-card','<div class="trainer-pass"><div class="trainer-identity">'+
    (buddy?.encrypted ? encryptedArt(buddy) : buddy ? art(buddy.speciesId,'',buddy.shiny,buddy.appearance?.artId) : ballIcon('ball'))+'<div><span>동행 포켓몬</span><h3>'+
    escapeHtml(buddy?.encrypted?.name ?? (buddy ? shinyName(memberName(buddy),buddy.shiny) : '첫 만남을 기다려요'))+'</h3><small>첫 파트너 · '+starterName+'</small></div></div>'+
    '<div class="trainer-bond">'+reactionSlot('trainer-reaction')+'<div id="trainer-tier"></div></div><dl id="trainer-metrics"></dl></div>');
  showReaction('trainer-reaction',buddy && state.buddyView?.reaction);
  replace('trainer-tier',tierMeter(buddy,state.buddyView?.tier));
  replace('trainer-metrics',metrics.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+value+'</dd></div>').join(''));
  if (trainerSection==='report') reportView(state.weeklyReport);
  if (trainerSection==='achievements') achievementsView(state);
}

function achievementProgress(a) {
  const amount=num(a.current)+' / '+num(a.target);
  return '<span class="title-progress"><progress max="'+a.target+'" value="'+a.current+'" aria-label="'+
    escapeHtml(a.name)+'" aria-valuetext="'+amount+'"></progress><small>'+amount+'</small></span>';
}

const rewardWaiting=a=>a.unlockedAt!==null && a.claimedAt===null;
function achievementCard(a,selectedId,paused) {
  const earned=a.unlockedAt!==null, equipped=a.id===selectedId;
  const rank=titleTierNames[a.tier], css='title-card'+tierClass(a.tier);
  const tier='<span class="title-rank"><span aria-hidden="true">✦</span> '+rank+'</span>';
  const status=equipped ? '<span class="title-equipped">✓ 장착 중</span>' :
    earned ? '' : '<span class="title-lock"><span aria-hidden="true">🔒</span> 잠김</span>';
  const detailsId='title-detail-'+escapeHtml(a.id);
  const body='<span class="title-card-head">'+tier+status+'</span><strong>'+escapeHtml(a.title)+'</strong>'+
    '<span class="title-details" id="'+detailsId+'"><b>'+escapeHtml(a.name)+'</b><span>'+escapeHtml(a.description)+'</span></span>';
  const items=a.reward.map(({item,name,count})=>{
    const icon=item==='masterBall' ? ballIcon(item) : item==='rareCandy' ? '🍬' : '<i class="bottle-cap"></i>';
    return '<span><i class="reward-icon" aria-hidden="true">'+icon+'</i>'+escapeHtml(name)+' ×'+count+'</span>';
  }).join('');
  const rewards='<div class="title-reward"><span class="sr-only">달성 보상</span>'+items+'</div>';
  if (!earned) return '<article class="'+css+' locked"><div class="title-content">'+body+achievementProgress(a)+'</div>'+rewards+'</article>';
  const date=new Date(a.unlockedAt);
  const waiting=rewardWaiting(a);
  const claim=btn(waiting ? '보상 받기' : '✓ 받음','achievement-claim',attr('id',a.id)+' aria-label="'+
    escapeHtml(a.title)+' 보상 '+(waiting ? '받기' : '받음')+'" aria-disabled="'+(paused || !waiting)+'"'+
    (waiting ? '' : ' tabindex="-1"'),'title-claim'+(waiting ? '' : ' received'));
  return '<article class="'+css+' earned"><button type="button" class="title-content" data-action="title-select"'+attr('id',a.id)+' aria-pressed="'+equipped+
    '" aria-disabled="'+paused+'" aria-label="'+escapeHtml(a.title)+' · '+rank+' 칭호 '+(equipped ? '해제' : '장착')+
    '" aria-describedby="'+detailsId+'">'+body+'<time datetime="'+date.toISOString()+'">'+
    date.toLocaleDateString('ko-KR')+' 달성</time></button>'+rewards+claim+'</article>';
}

function achievementsView(state) {
  const rows=state.achievements, earned=rows.filter(a=>a.unlockedAt!==null);
  const paused=pendingAction || !!sync?.progressPaused;
  $('achievement-count').textContent=earned.length+' / '+rows.length+' 달성';
  const waiting=earned.filter(rewardWaiting).length;
  $('achievement-waiting').textContent=waiting ? '받을 보상 '+waiting+'개' : '받을 보상 없음';
  const claimAll=$('achievement-claim-all');
  if (!waiting && document.activeElement===claimAll) $('achievement-waiting').focus({preventScroll:true});
  claimAll.hidden=!waiting;
  claimAll.setAttribute('aria-disabled',String(paused));
  replace('achievement-equipped',state.title ? trainerTitle(state.title,state.titleTier) : '<span class="minor">장착한 칭호 없음</span>');
  $('achievements').querySelector('[data-action="title-clear"]').setAttribute('aria-disabled',String(paused || !state.title));

  const goals=rows.filter(a=>a.unlockedAt===null && a.current>0)
    .sort((a,b)=>b.current/b.target-a.current/a.target).slice(0,2);
  $('achievement-goals').hidden=!goals.length;
  replace('achievement-goal-list',goals.map(a=>'<div class="title-goal'+tierClass(a.tier)+'"><strong>'+
    escapeHtml(a.title)+'</strong>'+achievementProgress(a)+'</div>').join(''));

  const categories=[...new Set(rows.map(a=>a.category))];
  replace('achievement-categories',categories.map(c=>btn(c,'title-category',attr('category',c)+
    ' aria-controls="achievement-grid" aria-pressed="'+(c===achievementCategory)+'"')).join(''));
  replace('achievement-grid',rows.filter(a=>a.category===achievementCategory)
    .map(a=>achievementCard(a,state.selectedTitleId,paused)).join(''));
}

function clearCitySearch() {
  clearTimeout(cityTimer);
  citySeq++;
  cities=[]; cityStatus=''; weatherError='';
  $('city-query').value='';
  $('city-retry').hidden=true;
}
function weatherView() {
  const settings=game?.state.settings?.weather;
  if (!settings) return;
  const real=settings.mode==='real', picking=real || editingRealWeather;
  for (const button of document.querySelectorAll('.weather-switch button')) {
    button.setAttribute('aria-pressed',String(button.dataset.mode===(picking ? 'real' : 'game')));
    button.disabled=savingWeather;
  }
  $('city-picker').hidden=!picking;
  $('city-query').disabled=savingWeather;
  const city=settings.city?.name;
  let source='탐험 지역의 날씨를 따라가요.';
  if (real && city) source='선택한 도시 · '+city+(game.state.environment?.weatherSource==='game' ? ' · 관측값을 기다리는 동안 게임 날씨를 사용해요.' : '');
  else if (picking) source='도시를 선택하면 실제 날씨를 적용해요.';
  $('weather-source').textContent=source;
  $('city-message').textContent=cityStatus;
  $('weather-error').hidden=!weatherError;
  $('weather-error').textContent=weatherError;
  replace('city-results',cities.map((city,index)=>'<button type="button" data-action="city-select"'+attr('index',index)+disabled(savingWeather)+'>'+
    '<span><strong>'+escapeHtml(city.name)+'</strong><small>'+escapeHtml([city.admin,city.country].filter(Boolean).join(' · '))+'</small></span><span aria-hidden="true">›</span></button>').join(''));
}
function searchCities() {
  const query=$('city-query').value.trim(), seq=++citySeq;
  clearTimeout(cityTimer); cities=[]; weatherError='';
  $('city-retry').hidden=true;
  cityStatus=query && query.length<2 ? '두 글자 이상 입력해 주세요.' : '';
  if (query.length>=2) {
    cityStatus='도시를 찾는 중…';
    cityTimer=setTimeout(async()=>{
      try {
        const response=await request('weather.search',{query});
        if (seq!==citySeq) return;
        if (!Array.isArray(response?.results) || response.error) throw new Error();
        cities=response.results;
        cityStatus=cities.length ? '검색 결과 '+cities.length+'곳' : '검색 결과가 없어요. 도시 이름과 네트워크 연결을 확인해 주세요.';
        $('city-retry').hidden=!!cities.length;
      } catch {
        if (seq!==citySeq) return;
        cityStatus='도시를 검색할 수 없어요. 네트워크 연결을 확인해 주세요.';
        $('city-retry').hidden=false;
      }
      weatherView();
    },300);
  }
  weatherView();
}
async function setWeather(mode,city) {
  if (savingWeather || !game?.state.settings?.weather) return;
  savingWeather=true; weatherError=''; clearTimeout(cityTimer); citySeq++; weatherView();
  try {
    const input=city ? {mode,city:{name:city.name,lat:city.lat,lon:city.lon}} : {mode};
    await request('weather.set',input);
    clearCitySearch(); editingRealWeather=false;
    await refresh();
  } catch {
    weatherError='날씨를 저장하지 못했어요. 연결을 확인하고 다시 선택해 주세요.';
  } finally { savingWeather=false; weatherView(); }
}
function chooseWeather(mode) {
  const settings=game?.state.settings?.weather;
  if (!settings || savingWeather) return;
  clearCitySearch();
  if (mode==='game' && settings.mode==='real') { void setWeather('game'); return; }
  if (mode==='real' && settings.mode!=='real' && settings.city) { void setWeather('real',settings.city); return; }
  editingRealWeather=mode==='real';
  weatherView();
  if (editingRealWeather) $('city-query').focus();
}

function shopView() {
  const {state,shop} = game;
  const {balance,earnedToday,prices,rules} = shop;
  replace('shop-wallet','<div class="wallet-balance"><span>포켓머니 잔액</span><strong>'+num(balance)+'<small>P</small></strong></div>'+
    '<div class="wallet-today"><span>오늘 적립 <b>'+num(earnedToday)+' / '+num(rules.dailyCap)+'P</b></span>'+
    '<progress value="'+earnedToday+'" max="'+rules.dailyCap+'" aria-label="오늘 포켓머니 적립"></progress></div>');
  replace('shop-rules','<p>매일 첫 '+num(rules.firstCoins)+'P까지는 '+num(rules.firstTokensPerCoin)+'토큰당 1P, 이후에는 '+
    num(rules.laterTokensPerCoin)+'토큰당 1P를 적립해요. 하루 한도는 '+num(rules.dailyCap)+'P이며 현지 자정에 새로 시작해요.</p>'+
    '<p>첫 파트너를 고른 뒤, 업데이트 이후 새로 관측한 토큰 증가분부터 적립해요. 시작 잔액은 0P예요.</p>');
  const goods=Object.entries(ballNames).map(([id,name])=>({id,name,price:prices[id],description:ballEffects[id],
    detail:'보유 '+num(state.items[id])+'개',icon:ballIcon(id),field:'ball'}));
  if (shop.product) goods.unshift({...shop.product,description:rewardText(shop.product),
    detail:state.environment.event.name+' 한정',icon:'🎁',field:'product'});
  function productRow({id,name,price,description,detail,icon,field,remainingToday}) {
    const affordable=balance>=price && !!state.buddy;
    const label=remainingToday===0 ? '오늘 구매 완료' : affordable ? '1개 구매' : '잔액 부족';
    const available=affordable && remainingToday!==0 && !sync?.progressPaused;
    // Keep the status button focusable after buying, but skip unavailable offers when tabbing.
    const buttonState=!available ? ' aria-disabled="true" tabindex="-1"' :
      pendingAction ? ' aria-disabled="true" aria-busy="true"' : '';
    return '<article class="shop-item '+escapeHtml(id)+'" aria-labelledby="product-'+escapeHtml(id)+'"><div class="shop-art" aria-hidden="true">'+icon+'</div>'+
      '<div class="shop-info"><h4 id="product-'+escapeHtml(id)+'">'+escapeHtml(name)+'</h4><p>'+escapeHtml(description)+'</p><span>'+escapeHtml(detail)+'</span></div>'+
      '<div class="shop-order"><strong>'+num(price)+'P</strong><button type="button" class="shop-buy" data-action="buy"'+
      attr(field,id)+attr('seq',shop.purchaseSeq)+' aria-label="'+escapeHtml(name)+' '+num(price)+'P · '+label+'"'+buttonState+'>'+label+'</button></div></article>';
  }
  replace('shop-products',goods.map(productRow).join(''));
  replace('shop-consumables',(shop.consumables ?? []).map(item=>productRow({...item,field:'product',
    detail:'보유 '+num(item.count)+'개'+(item.remainingToday===undefined ? '' : ' · 오늘 남은 수량 '+num(item.remainingToday)+'개'),
    icon:item.id==='rareCandy' ? '🍬' : '<span class="bottle-cap"></span>'})).join(''));
}

const boxStoreKey='pokemon.boxView';
const boxNames=new Intl.Collator('ko');
const newestFirst=(a,b)=>b.caughtAt-a.caughtAt;
const boxSorts={
  recent:['최근 잡은 순',newestFirst],
  oldest:['오래된 순',(a,b)=>a.caughtAt-b.caughtAt],
  levelHigh:['레벨 높은 순',(a,b)=>b.level-a.level],
  levelLow:['레벨 낮은 순',(a,b)=>a.level-b.level],
  dex:['도감 번호순',(a,b)=>a.speciesId-b.speciesId],
  name:['이름 가나다순',(a,b)=>boxNames.compare(memberName(a),memberName(b))],
  iv:['개체치 평가 높은 순',(a,b)=>b.ivRating.stars-a.ivRating.stars || b.ivRating.percent-a.ivRating.percent],
  base:['종족치 합계 높은 순',(a,b)=>(b.appearance?.baseTotal ?? game.boxSpecies[b.speciesId].baseTotal)-(a.appearance?.baseTotal ?? game.boxSpecies[a.speciesId].baseTotal)],
};
let boxMembers=[], boxSize=0;

function boxPageSize() {
  return 3*Number(getComputedStyle($('box-results')).getPropertyValue('--box-columns'));
}

function renderBoxPage() {
  boxSize=boxPageSize();
  // Re-align around the previous page's first member when the column count changes.
  boxOffset=Math.floor(Math.max(0,Math.min(boxOffset,boxMembers.length-1))/boxSize)*boxSize;
  const visible=boxMembers.slice(boxOffset,boxOffset+boxSize);
  replace('box-results',visible.length ? '<div class="box-grid">'+visible.map(p=>memberCard(p.uid,true)).join('')+'</div>'+
    (boxMembers.length>boxSize ? pager('box',boxOffset,boxMembers.length,boxSize) : '') :
    '<p class="minor">'+($('box-reset').hidden ? '보관 중인 포켓몬이 없어요.' : '조건에 맞는 포켓몬이 없어요.')+'</p>');
  // The compact index covers the list. Only a visible evolution badge needs the full species row.
  const missing=visible.filter(p=>game.evolutionOptions[p.uid]?.length && !species.has(p.speciesId)).map(p=>p.speciesId);
  if (missing.length) Promise.all([...new Set(missing)].map(loadSpecies)).then(rows=>{
    if (page==='party' && rows.every(Boolean)) renderBoxPage();
  }).catch(()=>{ if (page==='party') showNotice('일부 포켓몬 정보를 불러오지 못했어요. 다시 열어 주세요.'); });
}

function filterBox() {
  const {state,boxSpecies}=game, fields=$('box-tools').elements;
  const query=fields.query.value.trim().normalize(), type=fields.type.value;
  const generation=Number(fields.generation.value), stars=Number(fields.stars.value), shiny=fields.shiny.checked;
  const active=[query,type,generation,stars,shiny].filter(Boolean).length;
  const stored=Object.values(state.box).filter(p=>!state.party.includes(p.uid));
  const compare=boxSorts[fields.sort.value][1];
  boxMembers=stored.filter(p=>{
    const row=boxSpecies[p.speciesId];
    return (!query || memberName(p).includes(query)) && (!type || (p.appearance?.types ?? row.types).includes(type)) &&
      (!generation || row.generation===generation) && p.ivRating.stars>=stars && (!shiny || p.shiny);
  }).sort((a,b)=>compare(a,b) || newestFirst(a,b));
  $('box-count').textContent=(active ? num(boxMembers.length)+' / ' : '')+num(stored.length)+'마리';
  $('box-toggle').textContent=active ? '필터 '+active : '필터';
  $('box-reset').hidden=!active;
  renderBoxPage();
}

function saveBoxPreferences() {
  try {
    localStorage.setItem(boxStoreKey,JSON.stringify({...Object.fromEntries(new FormData($('box-tools'))),
      expanded:!$('box-filters').hidden}));
  } catch { /* Opaque frames keep the controls in memory. */ }
}

function setBoxExpanded(open) {
  $('box-filters').hidden=!open;
  $('box-toggle').setAttribute('aria-expanded',String(open));
}

function initPartyView() {
  const options=entries=>entries.map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join('');
  const tools='<form id="box-tools"><div class="box-toolbar">'+
    '<button type="button" id="box-toggle" aria-expanded="false" aria-controls="box-filters">필터</button>'+
    '<button type="button" id="box-reset" class="text-button" hidden>필터 초기화</button>'+
    '<select name="sort" aria-label="보관함 정렬">'+options(Object.entries(boxSorts).map(([key,[label]])=>[key,label]))+'</select></div>'+
    '<div id="box-filters" hidden><input name="query" type="search" maxlength="80" aria-label="포켓몬 이름 검색" placeholder="이름 검색" autocomplete="off">'+
    '<label><input name="shiny" type="checkbox"> 이로치만</label>'+
    '<select name="type" aria-label="타입"><option value="">모든 타입</option>'+options(Object.entries(typeNames))+'</select>'+
    '<select name="stars" aria-label="최소 개체치 별"><option value="0">개체치 전체</option>'+
    options([[1,'★1 이상'],[2,'★2 이상'],[3,'★3']])+'</select>'+
    '<select name="generation" aria-label="세대"><option value="">모든 세대</option>'+
    options(generationEnds.map((_,i)=>[i+1,(i+1)+'세대']))+'</select></div></form>';
  replace('party','<button type="button" data-nav="training" class="training-entry"><span aria-hidden="true">🐾</span><strong>이세계 수련</strong><span id="training-count"></span><b aria-hidden="true">›</b></button><div class="roster-layout"><div id="party-roster"></div><div id="box-section">'+
    titleRow('보관함','<span class="counter" id="box-count" role="status"></span>')+tools+
    '<div id="box-results"></div></div></div><div class="egg-section" id="party-eggs"></div>');
  // Chromium can treat a fast handle drag as a fling and consume the next tap.
  $('party-roster').addEventListener('touchmove',event=>{
    if (partyDrag && event.target.closest('.party-grip') && event.cancelable) event.preventDefault();
  },{passive:false});
  const form=$('box-tools');
  try {
    const prefs=JSON.parse(localStorage.getItem(boxStoreKey));
    if (prefs) {
      form.elements.query.value=typeof prefs.query==='string' ? prefs.query.slice(0,80) : '';
      form.elements.shiny.checked=prefs.shiny==='on';
      for (const select of form.querySelectorAll('select')) {
        if ([...select.options].some(option=>option.value===prefs[select.name])) select.value=prefs[select.name];
      }
      setBoxExpanded(prefs.expanded===true);
    }
  } catch { /* Start with the default view when storage is unavailable. */ }
  form.onsubmit=event=>event.preventDefault();
  form.oninput=()=>{ boxOffset=0; filterBox(); saveBoxPreferences(); };
  $('box-toggle').onclick=()=>{ setBoxExpanded($('box-filters').hidden); saveBoxPreferences(); };
  $('box-reset').onclick=()=>{
    const sort=form.elements.sort.value;
    form.reset();
    form.elements.sort.value=sort;
    boxOffset=0; filterBox(); saveBoxPreferences();
    ($('box-filters').hidden ? $('box-toggle') : form.elements.query).focus();
  };
  new ResizeObserver(()=>{
    if (page==='party' && boxSize!==boxPageSize()) renderBoxPage();
  }).observe($('box-section'));
}

let partyDrag=null, partyMove=null, suppressPartyClick=null;
const partyKeys='키보드에서는 Alt와 왼쪽 또는 오른쪽 방향키를 함께 누르세요.';

function partySortLock() {
  if (game.battleBoard?.league.roster) return '리그 도전 중에는 파티를 바꿀 수 없어요. 리그를 포기하면 다시 바꿀 수 있어요.';
  if (pendingAction) return '진행 중인 작업을 마치면 순서를 바꿀 수 있어요.';
  if (sync?.progressPaused) return '진행을 재개하면 순서를 바꿀 수 있어요.';
  if (game.state.training?.runs.some(run=>game.state.party.includes(run.uid))) return '수련 중인 포켓몬은 파티에 편성할 수 없어요.';
  return '';
}

function movePartyMember(uid, to, releaseRect) {
  const uids=[...game.state.party], from=uids.indexOf(uid);
  if (partySortLock() || from<0 || to<0 || to>=uids.length || from===to) return;
  uids.splice(from,1);
  uids.splice(to,0,uid);
  const name=trainingName(game.state.box[uid]);
  partyMove={uids, message:name+'의 자리를 '+(to+1)+'번째로 옮겼어요.'};
  void act({type:'party',uids}).finally(()=>{ partyMove=null; });
  const card=releaseRect && $('party-roster')?.querySelector('[data-uid="'+CSS.escape(uid)+'"]');
  if (card && !buddyMotion.matches) {
    const target=card.getBoundingClientRect();
    const dx=releaseRect.left-target.left+(releaseRect.width-target.width)/2;
    const dy=releaseRect.top-target.top+(releaseRect.height-target.height)/2;
    card.animate([{transform:'translate('+dx+'px,'+dy+'px) scale('+releaseRect.width/target.width+')'},
      {transform:'none'}],{duration:165,easing:'ease-out'});
  }
}

function endPartyDrag() {
  const drag=partyDrag;
  if (!drag) return;
  partyDrag=null;
  if (drag.slot) {
    suppressPartyClick=drag.id;
    drag.slot.remove();
    drag.card.classList.remove('party-lift');
    for (const prop of ['left','top','width','height']) drag.card.style.removeProperty(prop);
  }
  if (drag.card.hasPointerCapture(drag.id)) drag.card.releasePointerCapture(drag.id);
}

function trackPartyPointer(event) {
  const drag=partyDrag;
  if (!drag || event.pointerId!==drag.id) return;
  const {card,grid}=drag, x=event.clientX, y=event.clientY;
  if (!drag.slot) {
    if (Math.hypot(x-drag.x,y-drag.y)<6) return;
    const rect=card.getBoundingClientRect();
    drag.offsetX=drag.x-rect.left;
    drag.offsetY=drag.y-rect.top;
    drag.slot=document.createElement('div');
    drag.slot.className='party-drop-slot';
    drag.slot.setAttribute('aria-hidden','true');
    drag.slot.style.minHeight=rect.height+'px';
    card.before(drag.slot);
    card.style.width=rect.width+'px';
    card.style.height=rect.height+'px';
    card.classList.add('party-lift');
  }
  card.style.left=Math.max(0,Math.min(x-drag.offsetX,document.documentElement.clientWidth-card.offsetWidth))+'px';
  card.style.top=Math.max(0,Math.min(y-drag.offsetY,innerHeight-card.offsetHeight))+'px';
  const bounds=grid.getBoundingClientRect();
  drag.to=-1;
  if (x<bounds.left || x>bounds.right || y<bounds.top || y>bounds.bottom) return;
  // The placeholder participates in grid layout, including where rows wrap at narrow widths.
  const cells=[...grid.children].filter(cell=>cell!==card);
  let nearest=Infinity;
  cells.forEach((cell,index)=>{
    const rect=cell.getBoundingClientRect();
    const distance=Math.hypot(x-rect.left-rect.width/2,y-rect.top-rect.height/2);
    if (distance<nearest) { nearest=distance; drag.to=index; }
  });
  if (cells[drag.to]!==drag.slot) {
    const others=cells.filter(cell=>cell!==drag.slot);
    grid.insertBefore(drag.slot,others[drag.to] ?? null);
  }
}

$('party').addEventListener('pointerdown',event=>{
  if (!event.isPrimary || event.button!==0 || partyDrag) return;
  suppressPartyClick=null;
  const card=event.target.closest('#party-roster .member[aria-keyshortcuts]');
  if (!card || partySortLock() || (event.pointerType!=='mouse' && !event.target.closest('.party-grip'))) return;
  card.setPointerCapture(event.pointerId);
  partyDrag={card,grid:card.parentElement,id:event.pointerId,x:event.clientX,y:event.clientY,slot:null};
});
$('party').addEventListener('dragstart',event=>{
  if (event.target.closest('#party-roster .member')) event.preventDefault();
});
$('party').addEventListener('pointermove',trackPartyPointer);
$('party').addEventListener('pointerup',event=>{
  const drag=partyDrag;
  if (!drag || drag.id!==event.pointerId) return;
  if (drag.slot) trackPartyPointer(event);
  const rect=drag.slot && drag.card.getBoundingClientRect();
  endPartyDrag();
  if (!rect) return;
  const drop=()=>{ if (page==='party' && drag.card.isConnected) movePartyMember(drag.card.dataset.uid,drag.to,rect); };
  // Let the browser finish the touch sequence on its original node before the roster is rebuilt.
  if (event.pointerType==='touch') setTimeout(drop,0);
  else drop();
});
for (const type of ['pointercancel','lostpointercapture']) $('party').addEventListener(type,event=>{
  if (event.pointerId===partyDrag?.id) endPartyDrag();
});
$('party').addEventListener('click',event=>{
  if (suppressPartyClick===null || !event.detail || !event.target.closest('#party-roster')) return;
  if ('pointerId' in event && event.pointerId!==suppressPartyClick) return;
  suppressPartyClick=null;
  event.preventDefault();
  event.stopPropagation();
});
document.addEventListener('keydown',event=>{
  if (event.key==='Escape' && partyDrag) { event.preventDefault(); endPartyDrag(); return; }
  const card=event.target.closest?.('#party-roster .member[aria-keyshortcuts]');
  if (!card || !event.altKey || event.ctrlKey || event.shiftKey || event.metaKey || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  if (!event.repeat && !partyDrag) movePartyMember(card.dataset.uid,game.state.party.indexOf(card.dataset.uid)+(event.key==='ArrowLeft' ? -1 : 1));
});
window.addEventListener('blur',endPartyDrag);

function renderPartyRoster() {
  const {state}=game;
  const uids=pendingAction && partyMove ? partyMove.uids : state.party;
  replace('party-roster',titleRow('파티','<div class="actions">'+countTag(state.party.length+' / 6')+
    '<button type="button" class="guide-help" data-action="guide-open" data-id="party" aria-label="파티 안내">?</button></div>')+
    (game.battleBoard?.league.roster ? '<div class="league-party-banner"><strong>리그 도전 중 · 파티 잠김</strong>'+nav('배틀 아레나','battle')+'</div>' : '')+
    (uids.length>1 ? '<p id="party-sort-hint"></p>' : '')+
    (uids.length ? '<div class="party-grid">'+uids.map(uid=>memberCard(uid)).join('')+'</div>' : '<p class="minor">첫 파트너를 고르면 이곳에서 만날 수 있어요.</p>'));
  const lock=partySortLock();
  if (partyDrag && (lock || !partyDrag.card.isConnected)) endPartyDrag();
  const hint=$('party-sort-hint');
  if (!hint) return;
  $('party-roster').toggleAttribute('data-sort-locked',!!lock);
  const label=lock || '손잡이를 끌어 순서를 바꿔요 · Alt + ←/→';
  if (hint.textContent!==label) hint.textContent=label;
  hint.title=lock || partyKeys;
  for (const grip of $('party-roster').querySelectorAll('.party-grip')) grip.title=lock || '순서 변경 · '+partyKeys;
}

function partyView() {
  if (!$('box-section')) initPartyView();
  $('training-count').textContent=(game.state.training?.runs.length ?? 0)+' / 2';
  renderPartyRoster();
  filterBox();
  const eggs = game.state.eggs.map((egg,index) => {
    const progress=Math.floor(egg.tokens/200000*100);
    return '<div class="egg" title="'+num(egg.tokens)+' / 200,000 토큰"><span class="egg-ring" style="--progress:'+progress+'%" aria-hidden="true"><i></i></span>'+
      '<span>알 '+(index+1)+'<small>'+progress+'%</small></span><progress class="sr-only" value="'+egg.tokens+'" max="200000" aria-label="알 '+(index+1)+' 부화 진행"></progress></div>';
  }).join('');
  replace('party-eggs',titleRow('부화 중인 알')+
    (eggs ? '<div class="egg-grid">'+eggs+'</div>' : '<p class="minor">새 작업 공간을 만들면 알을 발견할 수 있어요.</p>'));
}

function dexName(row) { return recordNames[row.seen] ? row.name : '???'; }
function dexShiny(row) { return !!(recordNames[row.seen] && recordNames[row.shiny]); }
function dexArt(row,appearance) {
  // Only the transparent sprite is filtered. Its neutral tile stays visible, even
  // when an isolated frame replaces the source with a data URL from dex.sprite.
  return '<span class="sprite-tile">'+art(row.id,recordNames[row.seen] ? '' : 'silhouette',!appearance && dexShiny(row),appearance?.artId)+'</span>';
}
function dexStatus(row) {
  const status = recordNames[row.seen] ? row.seen : 'unknown';
  return '<span class="discovery '+status+'">'+(recordNames[row.seen] ?? '미발견')+'</span>';
}
function dexItem(row) {
  return '<button type="button" class="dex-item"'+attr('action','dex-detail')+attr('id',row.id)+attr('record',row.seen || 'unknown')+'>'+
    '<span class="tile-meta"><span class="number">'+numberTag(row.id)+'</span>'+
    (dexShiny(row) ? '<span class="shiny-star" role="img" aria-label="이로치 '+recordNames[row.shiny]+'">✦</span>' : '')+'</span>'+dexArt(row)+
    '<span class="dex-info"><strong>'+escapeHtml(dexName(row))+'</strong>'+dexStatus(row)+'</span></button>';
}
function generationProgress() {
  const counts=Array(9).fill(0);
  for (const [id,value] of Object.entries(game.state.dex)) {
    if (value==='caught') counts[generationEnds.findIndex(end=>Number(id)<=end)]++;
  }
  replace('gen-progress',generationEnds.map((end,i)=>{
    const total=end-(generationEnds[i-1] ?? 0);
    const label=(i+1)+'세대 '+counts[i]+' / '+total;
    const arc=counts[i] ? Math.max(10,counts[i]/total*100) : 0;
    return '<button type="button" data-action="generation"'+attr('gen',i+1)+' aria-pressed="'+(Number($('gen-filter').value)===i+1)+
      '" title="'+label+'" aria-label="'+label+'"><i style="--progress:'+arc+'%">'+(i+1)+'</i></button>';
  }).join(''));
}
async function loadDex() {
  const seq = ++dexSeq;
  const input = {query:$('query').value.trim(),type:$('type-filter').value,generation:Number($('gen-filter').value),offset:dexOffset,limit:pageSize};
  try {
    const result = await request('dex.page',input);
    if (seq!==dexSeq || page!=='dex') return;
    result.rows.forEach(remember);
    replace('dex-rows','<div class="dex-legend"><span>검색 결과 '+num(result.total)+'종</span><span class="discovery caught">잡음</span><span class="discovery seen">발견</span></div>'+
      (result.rows.length ? '<div class="dex-list">'+result.rows.map(dexItem).join('')+'</div>'+pager('dex',dexOffset,result.total,pageSize) :
        '<p class="empty">조건에 맞는 포켓몬이 없어요. 이름이나 필터를 바꿔 보세요.</p>'));
  } catch {
    if (seq===dexSeq) replace('dex-rows','<div class="card stack"><p>도감을 불러오지 못했어요.</p>'+btn('다시 불러오기','dex-retry')+'</div>');
  }
}
const statNames = ['HP', '공격', '방어', '특수공격', '특수방어', '스피드'];
const ratingNames = ['평범', '괜찮음', '훌륭', '최고'];
function statBar(value, max) {
  return '<span class="stat-bar"><progress aria-hidden="true" max="'+max+'" value="'+value+'"></progress><b>'+num(value)+'</b></span>';
}
function statDetails(base, member) {
  if (!base) return '';
  const title = member ? '능력치' : '종족치';
  const summary = member ? '' : '<span class="stat-total">합계 <b>'+num(base.reduce((a,b)=>a+b,0))+'</b></span>';
  const rows = statNames.map((name,i) => '<tr><th scope="row">'+name+'</th>'+
    (member ? '<td class="stat-actual">'+num(member.stats[i])+'</td>' : '')+
    '<td>'+statBar(base[i],255)+'</td>'+(member ? '<td class="stat-iv">'+statBar(member.ivs[i],31)+'</td>' : '')+'</tr>');
  const rating = member?.ivRating;
  const appraisal = rating ? '<div class="iv-appraisal"><span>개체치 평가</span><span class="iv-stars" role="img" aria-label="별 3개 중 '+
    rating.stars+'개">'+'★'.repeat(rating.stars)+'☆'.repeat(3-rating.stars)+'</span><strong>'+
    ratingNames[rating.stars]+' · '+num(rating.percent)+'%</strong></div>' : '';
  const ability = member ? '<span class="stat-total">특성 <b>'+escapeHtml(member.abilityName ?? '없음')+'</b></span>' : '';
  return '<section class="stat-detail">'+titleRow(title,ability || summary)+appraisal+
    '<details data-detail="stats"><summary>능력치 자세히 보기</summary><table class="stat-table" aria-label="'+title+'"><thead><tr><th scope="col">항목</th>'+
    (member ? '<th scope="col">실능력치</th>' : '')+'<th scope="col">종족치</th>'+
    (member ? '<th scope="col">개체치 / 31</th>' : '')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></details></section>';
}
function rarityLabel(chance) {
  if (!Number.isFinite(chance)) return '확인 중';
  if (chance===0) return '현재 등장하지 않음';
  // Use the odds on an eligible call so an active encounter or cooldown doesn't lower the rating.
  if (chance>=0.0001) return '흔함';
  if (chance>=0.00005) return '드묾';
  return chance>=0.00001 ? '희귀' : '매우 희귀';
}
function dexEvolutionSection(root,currentId,currentForm) {
  const matches=node=>node.seen && node.speciesId===currentId && node.form===currentForm;
  const containsCurrent=node=>matches(node) || node.branches.some(({target})=>containsCurrent(target));
  function nodeButton(node,label) {
    const current=matches(node) ? ' aria-current="true"' : '';
    const action=node.seen ? attr('action','dex-detail')+attr('id',node.speciesId)+(node.form ? attr('form',node.form) : '') : ' disabled';
    const number=node.seen && !label ? '<small class="number">'+numberTag(node.speciesId)+'</small>' : '';
    return '<button type="button" class="dex-evolution-node"'+current+action+'>'+
      art(node.speciesId,node.seen ? '' : 'silhouette',false,node.artId)+'<span>'+number+'<strong>'+escapeHtml(label ?? node.name ?? '???')+'</strong></span></button>';
  }
  function stage(node,edge) {
    const condition=edge ? '<div class="dex-evolution-edge">'+edge.conditions.map(escapeHtml).join(' 또는 ')+
      (edge.originalItem ? '<small>원작 도구 · '+escapeHtml(edge.originalItem)+'</small>' : '')+'</div>' : '';
    const note=node.excludedForm ? '<small class="dex-form-note">'+escapeHtml(node.excludedForm)+' 모습은 진화할 수 없어요.</small>' : '';
    const branches=node.branches.map(branch => stage(branch.target,branch));
    return '<li><div class="dex-evolution-step">'+condition+nodeButton(node)+note+'</div>'+
      (branches.length ? '<ul>'+branches.join('')+'</ul>' : '')+'</li>';
  }
  const tree=node=>'<ul class="dex-evolution-tree">'+stage(node)+'</ul>';
  const noEvolution='<p class="minor">진화하지 않는 포켓몬이에요.</p>';
  let content;
  if (root.regionalLineages?.length) {
    const lineages=[{label:'기본',root},...root.regionalLineages];
    if (lineages.every(line=>!line.root.branches.length)) {
      content=noEvolution+'<ul class="dex-singletons" aria-label="모습 선택">'+lineages.map(line=>
        '<li>'+nodeButton(line.root,line.root.seen ? line.label : '???')+'</li>').join('')+'</ul>';
    } else content='<div class="dex-lineages">'+
      lineages.map((line,i)=>'<section class="dex-lineage" aria-labelledby="dex-lineage-'+i+'"'+
        (containsCurrent(line.root) ? ' data-current' : '')+'><h4 id="dex-lineage-'+i+'">'+escapeHtml(line.label ?? '미발견')+'</h4>'+
        tree(line.root)+'</section>').join('')+'</div>';
  } else content=root.branches.length ? tree(root) : noEvolution;
  return '<section class="dex-evolution" aria-labelledby="dex-evolution-title"><h3 id="dex-evolution-title">진화</h3>'+content+'</section>';
}
function dexDetails(row,evolution,appearance) {
  const forms = row.forms ?? [];
  const chain = dexEvolutionSection(evolution,row.id,appearance?.name);
  const odds = n => percent(n,dexPercentFormat);
  const ballOdds = entry => [
    ['몬스터볼',odds(entry.ballChance)],['슈퍼볼',odds(entry.greatBallChance)],
    ['하이퍼볼',odds(entry.ultraBallChance)],['퀵볼 · 첫 투구',odds(entry.quickBallChance)],['퀵볼 · 재시도',odds(entry.quickBallRetryChance)],
    ['마스터볼',odds(entry.masterBallChance)],
  ];
  const lock = row.special ? (game.state.counters.tools+(game.state.gauge?.rolls??0)+1>=500 ? '특별 무리 · 해금' : '특별 무리 · 500번째 기회부터') : '일반 무리';
  const formList = forms.map((form,index) => '<h4>'+escapeHtml(recordNames[row.seen] ? form.name : '형태 '+(index+1))+'</h4>'+facts([
    ['포획 수치',form.captureRate], ...ballOdds(form),
  ])).join('');
  return '<div class="portrait">'+dexArt(row,appearance)+'<div><span class="number">'+numberTag(row.id)+'</span>'+tagList(appearance?.types ?? row.types)+
    '<p class="minor">'+row.generation+'세대 · '+dexStatus(appearance ? {...row,seen:appearance.status} : row)+'</p></div></div>'+
    (row.appearances?.length ? '<section class="dex-appearances"><h3>모습</h3>'+facts(row.appearances.map(f=>[f.name ?? '???',f.status ? recordNames[f.status]+' · '+f.hint : '미발견']))+'</section>' : '')+
    (evolution.regionalLineages ? chain : '')+
    facts([['등장 빈도',rarityLabel(row.eligibleEncounterChance)],['등장 조건',lock]])+
    '<details class="explainer" data-detail="odds"><summary>등장·포획 확률 자세히 보기</summary>'+
    facts([['다음 도구 호출',odds(row.encounterChance)],['조우 가능한 호출',odds(row.eligibleEncounterChance)]])+
    '<h3>볼 한 개의 포획 확률</h3><p class="minor">Lv. '+num(row.captureLevel)+' · 타이밍 1배'+(forms.length ? ' · 형태 평균' : '')+'</p>'+
    facts([...ballOdds(row),...(forms.length ? [] : [['포획 수치',row.captureRate]])])+formList+'</details>'+
    (evolution.regionalLineages ? '' : chain)+statDetails(appearance?.stats ?? row.stats);
}
function replaceDialogContent(html,preserve) {
  const content=$('dialog-content');
  const open=preserve ? [...content.querySelectorAll('details[data-detail][open]')].map(node=>node.dataset.detail) : [];
  const focused=preserve && document.activeElement?.closest('summary')?.parentElement?.dataset.detail;
  replace('dialog-content',html);
  for (const key of open) {
    const details=content.querySelector('[data-detail="'+key+'"]');
    if (details) details.open=true;
  }
  if (focused) content.querySelector('[data-detail="'+focused+'"] summary')?.focus({preventScroll:true});
}
async function freshDetail(id) {
  const seq = ++detailSeq;
  try {
    const {row,evolution} = await request('dex.detail',{id});
    if (modal?.kind==='dex' && seq===detailSeq && row.id===id) {
      const appearance=row.appearances?.find(f=>f.status && f.name===modal.form);
      remember(row);
      $('dialog-title').textContent=appearance ? row.name+' ('+appearance.name+')' : shinyName(dexName(row),dexShiny(row));
      replaceDialogContent(dexDetails(row,evolution,appearance),true);
    }
  } catch {
    if (modal?.kind==='dex' && seq===detailSeq) replace('dialog-content','<p>도감 정보를 불러오지 못했어요.</p>'+btn('다시 시도','dex-detail',attr('id',id)));
  }
}

function showModal(title,html,info) {
  stopFootprint();
  cancelCapture?.();
  if (!$('detail').open) returnTo = controlSelector(document.activeElement);
  if (!$('detail').open || modal?.kind!==info.kind || modal?.uid!==info.uid) {
    clearEvolutionScene();
    if ($('detail').open) showNotice('');
  }
  stopRing();
  detailSeq++;
  const sameMember=info.kind==='member' && modal?.kind==='member' && info.uid===modal.uid;
  modal=info; $('detail').dataset.view=info.kind; $('dialog-title').textContent=title; replaceDialogContent(html,sameMember);
  const origin=info.kind==='member' && game.state.box[info.uid]?.origin;
  $('member-origin').hidden=!origin;
  if (origin) {
    const trainer=$('origin-trainer'), time=$('origin-date'), date=new Date(origin.tradedAt);
    trainer.textContent=origin.trainer;
    trainer.title=origin.trainer;
    time.dateTime=date.toISOString();
    time.textContent=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('.');
  }
  const guide=$('companion-guide');
  const id=info.companionId ?? null;
  guide.hidden=id===null;
  if (!$('detail').open || guide.dataset.species!==String(id)) guide.open=false;
  guide.dataset.species=String(id);
  const path=id===null ? '' : 'pets/'+id+'.codex-pet/pet.json';
  if (manifestField.value!==path) manifestField.value=path;
  if (!$('detail').open) $('detail').showModal();
  eventStack();
}
const manifestField=$('companion-manifest');
manifestField.addEventListener('focus',()=>manifestField.select());
manifestField.addEventListener('mousedown',event=>{
  if (event.button!==0) return;
  event.preventDefault();
  manifestField.focus();
  manifestField.select();
});
function closeModal() {
  stopFootprint();
  detailSeq++; modal=null;
  if ($('detail').open) { showNotice(''); $('detail').close(); }
}
$('detail').addEventListener('cancel',event=>{
  // Clear the open member before an in-flight snapshot can redraw the dismissed dialog.
  event.preventDefault();
  dismissDetail();
});
$('detail').addEventListener('close',() => {
  if ($('detail').open) return;
  if ($('detail').contains(evolutionScene)) clearEvolutionScene();
  eventStack();
  detailSeq++; modal=null;
  // Chromium already returns focus to a surviving opener. A deferred close event
  // must not pull focus back from a search field the user has since selected.
  if (document.activeElement===document.body || $('detail').contains(document.activeElement)) {
    const candidate = returnTo && document.querySelector('#'+page+' '+returnTo);
    (candidate || document.querySelector('.tabs [aria-current]')).focus({preventScroll:true});
  }
  returnTo=null;
  if (game && page==='training' && !document.hidden) trainingView();
  checkPopups();
  observeJournal();
  if (page==='home' && game?.state.encounter && !document.hidden) { stopRing(); animateRing(); }
});
function candyControls(uid,candy,member) {
  if (!candy) return '';
  const {familyId,count,expGain}=candy;
  const familyName=game.state.dex[familyId] && species.get(familyId)?.name;
  const title=familyName ? familyName+' 계열 사탕' : '계열 사탕';
  const capped=member.nextLevelExp===null;
  const label=capped ? '최고 레벨' : count===0 ? '사탕 없음' : '사탕 1개 사용';
  return '<section class="candy"><div><h3>'+escapeHtml(title)+'</h3><p class="minor">'+
    '보유 '+num(count)+'개 · <strong>+'+num(expGain)+' EXP</strong></p></div>'+
    btn(label,'candy',attr('uid',uid)+attr('count',count),'primary',pendingAction || count===0 || capped)+'</section>';
}
const capStatNames=['HP','공격','방어','특공','특방','스피드'];

function itemUnavailable(item,member) {
  if (item.count===0) return '보유 없음';
  if (item.id==='rareCandy') return member.nextLevelExp===null ? '최고 레벨' : '';
  return member.ivs.every(iv=>iv===31) ? '모두 31' : '';
}

function itemControls(member,intent) {
  const items=game.shop.consumables;
  if (!items?.length) return '';
  const paused=pendingAction || sync?.progressPaused;
  const rows=items.map(item=>{
    const off=itemUnavailable(item,member);
    const attrs=attr('uid',member.uid)+attr('item',item.id);
    const selected=!off && intent?.item===item.id && intent.count===item.count;
    const label=off || (item.id==='silverCap' ? '능력치 선택' : '사용');
    let options='';
    if (selected) {
      const stat=intent.stat;
      if (item.id==='silverCap') {
        options='<fieldset class="cap-stats"><legend>올릴 개체치 선택</legend>'+capStatNames.map((name,i)=>
          btn(name+' '+member.ivs[i]+' / 31','cap-stat',attrs+attr('stat',i)+' aria-pressed="'+(i===stat)+'"','',paused || member.ivs[i]===31)
        ).join('')+'</fieldset>';
      }
      const ready=item.id!=='silverCap' || (stat!==undefined && member.ivs[stat]<31);
      const effect=item.id==='rareCandy' ? '레벨 '+member.level+' → '+(member.level+1)+' · 새 레벨 경험치 0' :
        capStatNames[stat]+' 개체치 '+member.ivs[stat]+' → 31';
      options+=(ready ? '<p>'+escapeHtml(effect)+'</p>' : '')+'<div class="actions">'+btn('취소','item-cancel',attrs,'',paused)+
        (ready ? btn(item.name+' 1개 사용','item-confirm',attrs+attr('count',item.count),'primary',paused) : '')+'</div>';
    }
    return '<div class="item-row"><div><strong>'+escapeHtml(item.name)+'</strong><small>보유 '+num(item.count)+'개</small></div>'+
      btn(label,'item-pick',attrs+' aria-label="'+escapeHtml(item.name+' · '+label)+'" aria-expanded="'+selected+'"','',off || paused)+
      (options ? '<div class="item-options">'+options+'</div>' : '')+'</div>';
  }).join('');
  return '<section class="item-use" aria-labelledby="item-use-title"><h3 id="item-use-title" tabindex="-1">아이템 사용</h3>'+rows+'</section>';
}

async function itemAction(button) {
  const {action,uid,item,stat}=button.dataset;
  if (pendingAction || sync?.progressPaused || modal?.kind!=='member' || modal.uid!==uid) return;
  const member=game.state.box[uid], product=game.shop.consumables.find(p=>p.id===item);
  if (!member || member.encrypted || member.trainingRestriction==='수련 중' || !product || itemUnavailable(product,member)) return;
  const intent=modal.itemIntent;
  let focus;
  if (action==='item-pick') {
    modal.itemIntent={item,count:product.count};
    focus=item==='silverCap' ? '[data-action="cap-stat"]:enabled' : '[data-action="item-confirm"]';
  } else {
    if (intent?.item!==item || intent.count!==product.count) return;
    if (action==='cap-stat') {
      const i=Number(stat);
      if (item!=='silverCap' || !Number.isInteger(i) || !(member.ivs[i]<31)) return;
      intent.stat=i;
      focus='[data-action="item-confirm"]';
    } else {
      if (action==='item-confirm') {
        if (item==='silverCap' && !(member.ivs[intent.stat]<31)) return;
        delete modal.itemIntent;
        await act({type:'item.use',item,uid,expectedCount:intent.count,...(item==='silverCap' && {stat:intent.stat})});
        if (modal?.kind!=='member' || modal.uid!==uid) return;
      } else delete modal.itemIntent;
      focus='[data-action="item-pick"][data-item="'+item+'"]:enabled';
    }
  }
  memberDialog(uid);
  ($('dialog-content').querySelector(focus) ?? $('item-use-title'))?.focus();
}

function memberDialog(uid) {
  const {state,evolutionOptions} = game;
  const member = state.box[uid];
  if (!member) { closeModal(); return; }
  if (member.encrypted) {
    showModal(member.encrypted.name,'<div class="portrait">'+encryptedArt(member)+'<div><strong>'+escapeHtml(member.encrypted.name)+'</strong><p>Lv.?? · 능력치 ?? · 친밀도 ??</p></div></div>'+lockDetails(member)+btn('발자취 보기','training-history',attr('uid',uid)),{kind:'member',uid});
    $('dialog-title').insertAdjacentHTML('beforeend',memberMarks(member));
    if (state.buddy===uid) offerEncryptedPet(member,$('dialog-content'));
    paintEncrypted();return;
  }
  const inside = state.party.includes(uid), full=state.party.length===6, buddy=state.buddy===uid;
  const eligible=evolutionOptions[uid] ?? [];
  const choices=game.evolutionChoices?.[uid] ?? [];
  const toIds=choices.map(r=>r.to);
  const candy=game.candyByMember?.[uid];
  const ids=[member.speciesId,...toIds];
  if (candy && state.dex[candy.familyId]) ids.push(candy.familyId);
  const missing=[...new Set(ids)].filter(id=>!species.has(id));
  if (missing.length) Promise.all(missing.map(loadSpecies)).then(rows=>{
    if (modal?.kind==='member' && modal.uid===uid && rows.every(Boolean)) memberDialog(uid);
  }).catch(()=>showNotice('포켓몬 상세 정보를 불러오지 못했어요.'));
  const data=attr('uid',uid);
  const removeHint=buddy && state.party.length>1 ? ' title="동행을 보관함으로 보내면 다음 파티원이 동행해요."' : '';
  const training=member.trainingRestriction==='수련 중';
  const leagueLocked=!!game.battleBoard?.league.roster;
  const actionButtons = training ? '<span class="minor">수련에서 돌아오면 파티에 넣을 수 있어요.</span>' : (buddy ? '' : btn('동행으로 선택','buddy',data,'',leagueLocked && !inside)) +
    (inside ? btn('보관함으로 보내기','remove',data+removeHint,'',leagueLocked || state.party.length===1) : btn('파티에 넣기','add',data,'',leagueLocked || full));
  const hint = leagueLocked ? partySortLock() : !inside && full ? '파티가 가득 찼어요. 파티원을 먼저 보관함으로 보내세요. 동행을 바꾸면 기존 동행이 보관함으로 이동해요.' : '';
  const evolutions = toIds.length ? '<h3>진화할 포켓몬 선택</h3><div class="actions">'+
    choices.map(r=>btn(r.name+' 진화 보기','evolve-preview',data+attr('id',r.to)+(r.toForm ? attr('form',r.toForm) : ''))).join('')+'</div>' :
    (eligible.length && species.has(member.speciesId) ? '<p class="subline">다음 성장 때 자동으로 진화해요.</p>' : '');
  const title=shinyName(member.appearance?.detailName ?? sName(member.speciesId),member.shiny);
  const caughtBall=member.ball ?? 'ball';
  const tier=member.friendshipTier ?? (buddy ? state.buddyView?.tier : null);
  const place=buddy ? '동행 포켓몬' : inside ? '파티 소속' : '보관함';
  const index=state.party.indexOf(uid);
  const lock=partySortLock(), reorderData=data+(lock ? ' title="'+escapeHtml(lock)+'"' : '');
  const reorder=inside && state.party.length>1 ? '<div class="actions">'+btn('앞으로','party-earlier',reorderData,'',!!lock || index===0)+
    btn('뒤로','party-later',reorderData,'',!!lock || index===state.party.length-1)+'</div>' : '';
  const editing=modal?.kind==='member' && modal.uid===uid && $('party-edit')?.open;
  const itemIntent=modal?.kind==='member' && modal.uid===uid ? modal.itemIntent : undefined;
  const editFocused=document.activeElement===$('party-edit')?.querySelector('summary');
  showModal(title,'<div class="portrait">'+art(member.speciesId,'',member.shiny,member.appearance?.artId)+'<div><span class="number">'+numberTag(member.speciesId)+
    '</span><strong class="member-title">'+ballIcon(caughtBall,ballNames[caughtBall])+place+'</strong><span class="detail-level">레벨 '+member.level+'</span> '+
    (tier ? '<span class="tier-badge">'+escapeHtml(tier.name)+'</span>' : '')+tagList(member.appearance?.types ?? species.get(member.speciesId)?.types)+
    (member.form && !member.appearance ? '<p class="minor">'+escapeHtml(member.form)+'</p>' : '')+'</div></div>'+memberMeters(member)+
    (!member.multiplayerEligible ? '<p class="minor">교환·대전 불가'+(member.receiptPending ? ' · 영수증 발급 대기' : '')+'</p>' : '')+
    (tier ? '<p class="tier-next">'+(tier.next===null ? '최고 단계' : '다음 친밀도 단계까지 '+num(tier.next-member.friendship))+'</p>' : '')+
    statDetails(member.appearance?.stats ?? species.get(member.speciesId)?.stats,member)+(training ? '' : candyControls(uid,candy,member)+evolutions+itemControls(member,itemIntent))+
    btn('발자취 보기','training-history',data)+
    '<div class="actions">'+actionButtons+'</div>'+(hint ? '<p class="subline">'+hint+'</p>' : '')+
    (inside ? '<details id="party-edit"><summary>파티 편성 정보'+(reorder ? ' · 순서 변경' : '')+'</summary><p class="minor">동행은 경험치의 100%, 다른 파티원은 30%를 받아요.</p>'+reorder+'</details>' : ''),
    {kind:'member',uid,itemIntent,companionId:buddy ? currentBuddyId(game) : null});
  $('dialog-title').insertAdjacentHTML('beforeend',memberMarks(member));
  if (editing && $('party-edit')) $('party-edit').open=true;
  if (editFocused) $('party-edit')?.querySelector('summary').focus({preventScroll:true});
}
function confirmModal(title,description,action,attrs,confirmLabel,info,hint='') {
  showModal(title,'<p>'+escapeHtml(description)+'</p>'+hint+'<div class="actions">'+btn('취소','close')+btn(confirmLabel,action,attrs,'primary')+'</div>',info);
}

const trainingSlots=new Map(), panelImageCache=new Map();
const trainingPositions=[null,null];
let selectedTrainingSlot=0, departingUid=null;
const outcomeNames={clear:'최심부 도달',faint:'쓰러짐',recall:'귀환'};
const guidePages=[
  ['컴퓨터 속 세계로','포켓몬을 보내면 포털이 목적지를 정해요. 어디에 도착할지는 포털이 열린 뒤 알 수 있어요. 두 마리가 각자의 길을 떠날 수 있어요.','컴퓨터 속 숲에서 길을 찾는 포켓몬'],
  ['코딩하면 한 걸음 더','도구를 쓰면 전진하고, 쉬면 캠프에서 기다려요. 수련 중에는 동행·파티·배틀·교환과 사탕 사용을 쉬어요. 쓰러진 포켓몬은 다음 수련 때 같은 곳으로 돌아가요.','캠프에서 휴식 중인 포켓몬'],
  ['최심부의 메가스톤','마지막 층에 도달하면 메가진화 계통의 포켓몬은 자기만의 메가스톤을 얻어요. 모든 포켓몬이 경험치와 포켓머니를 받아요.','최심부의 데이터 결정을 발견한 모습'],
  ['돌아와도 남는 발자취','쓰러져 돌아와도 얻은 경험치는 남아요. 다음에 같은 곳을 찾으면 익숙해진 길 덕분에 도전이 쉬워져요. 포켓몬 상세에서 이번 발자취를 다시 보세요.','발자취에서 다시 보는 수련 기록'],
];
const trainingName=p => p.encrypted?.name ?? shinyName(memberName(p),p.shiny);
function memberMarks(p) {
  return (p.megaStones?.length ? '<span class="member-mark" role="img" title="메가진화 가능" aria-label="메가진화 가능">'+megaMark+'</span>' : '')+
    (p.trainingRestriction==='수련 중' ? '<span class="member-mark" role="img" title="수련 중" aria-label="수련 중">🐾</span>' : '');
}
function panelImage(kind,id,page) {
  const key=[kind,id,page].join('/');
  if (!panelImageCache.has(key)) {
    const load=async()=>{
      const first=await request('isekai.image',{kind,id,...(page && {page}),...(kind==='atlas' && {part:0})});
      const chunks=[first.data];
      for (let part=1;part<first.parts;part++) chunks.push((await request('isekai.image',{kind,id,part})).data);
      return 'data:image/webp;base64,'+chunks.join('');
    };
    if (panelImageCache.size>=8) panelImageCache.delete(panelImageCache.keys().next().value);
    panelImageCache.set(key,load().catch(error=>{panelImageCache.delete(key);throw error;}));
  }
  return panelImageCache.get(key);
}
function spectator(node,speciesId) {
  return window.createIsekaiView(node,{speciesId,resolveAsset:path=>{
    const atlas=path.match(/^pets\/(\d+)\.codex-pet\//);
    return atlas ? panelImage('atlas',Number(atlas[1])) : spriteData(Number(path.match(/\/(\d+)\.png$/)[1]));
  }});
}
function stopTraining() {
  for (const slot of trainingSlots.values()) slot.view?.destroy();
  trainingSlots.clear(); $('training-slots').replaceChildren();
}
async function updateLive(slot) {
  if (slot.loading || slot.applied===slot.run.revision) return;
  slot.loading=true;
  const {uid,id}=slot.run;
  try {
    while (trainingSlots.get(uid)===slot && slot.applied!==slot.run.revision) {
      const run=slot.run;
      let from=slot.turn===null ? undefined : Math.min(slot.turn+1,run.turns);
      do {
        const result=await request('isekai.live',from===undefined ? {uid,id} : {uid,id,from});
        if (trainingSlots.get(uid)!==slot) return;
        if (!result?.frames.length) { queueRefresh(); return; }
        slot.view.push(result.frames,result);
        slot.turn=result.frames.at(-1).turn;
        from=slot.turn+1;
      } while (from<=run.turns);
      slot.error.hidden=true;
      slot.applied=run.revision;
    }
  } catch { if (slot.node.isConnected) slot.error.hidden=false; }
  finally { slot.loading=false; }
}
function trainingView() {
  const {runs,pendingChoice}=game.state.training;
  replace('training-choice',pendingChoice ? btn('메가스톤 고르기','training-choice','','primary') : '');
  const parent=$('training-slots');
  for (const [key,slot] of trainingSlots) {
    const run=runs.find(r=>r.uid===key);
    if (!run || run.id!==slot.run.id || run.turns<slot.run.turns) {
      slot.view.destroy(); slot.node.remove(); trainingSlots.delete(key);
    }
  }
  if (!parent.children.length) parent.append(document.createElement('div'),document.createElement('div'));
  const key=r=>r.uid+'|'+r.id;
  for (let i=0;i<2;i++) {
    if (!runs.some(r=>key(r)===trainingPositions[i])) trainingPositions[i]=null;
  }
  for (const run of runs) {
    if (!trainingPositions.includes(key(run))) {
      const index=departingUid===run.uid && !trainingPositions[selectedTrainingSlot] ? selectedTrainingSlot : trainingPositions.indexOf(null);
      trainingPositions[index]=key(run);
    }
  }
  const transitUid=['training-portal','training-arrival'].includes(modal?.kind) ? modal.uid : null;
  const transitMember=transitUid && game.state.box[transitUid], transitRun=runs.find(r=>r.uid===transitUid);
  const transitIndex=transitRun ? trainingPositions.indexOf(key(transitRun)) : selectedTrainingSlot;
  runs.forEach(run=>{
    if (run.uid===transitUid) return;
    const index=trainingPositions.indexOf(key(run));
    let slot=trainingSlots.get(run.uid);
    if (!slot) {
      const node=document.createElement('article'); node.className='training-slot';
      node.innerHTML='<div class="training-slot-head"><div><small></small><h3></h3></div>'+
        btn('귀환하기','training-recall',attr('uid',run.uid)+attr('id',run.id))+'</div><div class="training-screen"></div>'+
        '<div class="training-error" hidden>관전 기록을 불러오지 못했어요. '+btn('다시 시도','training-retry',attr('uid',run.uid))+'</div>';
      parent.children[index].replaceChildren(node);
      slot={node,view:spectator(node.querySelector('.training-screen'),run.speciesId),error:node.querySelector('.training-error'),turn:null};
      trainingSlots.set(run.uid,slot);
    }
    slot.run=run;
    slot.node.querySelector('small').textContent='수련 슬롯 '+(index+1);
    slot.node.querySelector('h3').textContent=trainingName(game.state.box[run.uid]);
    slot.view.setResting(run.resting);
    void updateLive(slot);
  });
  for (let i=0;i<2;i++) {
    const cell=parent.children[i];
    if (i===transitIndex && transitMember && (transitRun || !trainingPositions[i])) {
      if (cell.firstElementChild?.dataset.departure!==transitUid) {
        const node=document.createElement('article'); node.className='training-slot training-transit';
        node.dataset.departure=transitUid;
        node.innerHTML=art(transitMember.speciesId,'',transitMember.shiny)+'<div><small>수련 슬롯 '+(i+1)+'</small><h3>'+
          escapeHtml(trainingName(transitMember))+'</h3></div><span class="badge"></span>';
        cell.replaceChildren(node);
      }
      cell.querySelector('.badge').textContent=transitRun ? '수련 중' : '출발 중';
      continue;
    }
    if (trainingPositions[i]) continue;
    if (cell.firstElementChild?.classList.contains('training-empty')) {
      cell.querySelector('button').disabled=!game.state.starterId;
      continue;
    }
    const node=document.createElement('article'); node.className='training-empty'; node.dataset.slot=i;
    node.innerHTML='<span class="training-paw" aria-hidden="true">🐾</span><div><small>수련 슬롯 '+(i+1)+'</small><h3>비어 있어요</h3></div>'+
      btn('포켓몬 선택','training-pick',attr('slot',i),'',!game.state.starterId);
    cell.replaceChildren(node);
  }
}

const trainingRewardLabels={
  mega:'최심부 보상 · 메가스톤',
  x:'최심부 보상 · 메가스톤 X', y:'최심부 보상 · 메가스톤 Y', z:'최심부 보상 · 메가스톤 Z',
  held:'메가스톤 보유', none:'메가스톤 없음 · 경험치와 발자취만',
};
const trainingRewardShortLabels={
  mega:'메가스톤', x:'메가스톤 X', y:'메가스톤 Y', z:'메가스톤 Z',
  held:'메가스톤 보유', none:'경험치·발자취',
};
const trainingCoinHint='최심부에 도착하면 모든 포켓몬이 포켓머니를 받아요.';
function trainingRewardHint(p,compact=false) {
  const reward=p.trainingStoneReward;
  const choices=(p.trainingStoneOptions ?? []).map(stone=>stone==='mega' ? '일반' : stone.toUpperCase()).join('/');
  const full=reward==='choice' ? '최심부 보상 · 메가스톤 '+choices+' 선택' : trainingRewardLabels[reward];
  const label=compact ? (reward==='choice' ? '메가스톤 '+choices : trainingRewardShortLabels[reward]) : full;
  const title=compact ? ' title="'+escapeHtml(full)+'"' : '';
  return '<span class="training-reward"'+title+'>'+(reward==='none' ? '' : megaMark)+'<span>'+label+'</span></span>';
}
function renderTrainingPickerResults(offset=0) {
  const all=Object.values(game.state.box);
  const query=($('training-search')?.value ?? '').trim().normalize().toLowerCase();
  const members=all.filter(p=>!query || trainingName(p).normalize().toLowerCase().includes(query))
    .sort((a,b)=>Number(!!a.trainingRestriction)-Number(!!b.trainingRestriction));
  const size=12;
  const safeOffset=Math.max(0,Math.min(offset,Math.floor(Math.max(0,members.length-1)/size)*size));
  if (modal?.kind==='training-pick') { modal.offset=safeOffset; modal.query=query; }
  const countEl=$('training-search-count');
  if (countEl) countEl.textContent=(query ? num(members.length)+' / ' : '')+num(all.length)+'마리';
  const rows=members.slice(safeOffset,safeOffset+size).map(p=>'<button type="button" class="training-option" data-action="training-send"'+
    attr('uid',p.uid)+disabled(!!p.trainingRestriction)+'>'+(p.encrypted ? encryptedArt(p) : art(p.speciesId,'',p.shiny,p.appearance?.artId))+
    '<span class="training-option-meta"><strong>'+escapeHtml(trainingName(p))+'</strong><small>'+escapeHtml(p.trainingRestriction || 'Lv. '+p.level)+'</small>'+
    trainingRewardHint(p,true)+'</span></button>').join('');
  const pages=members.length>size ? '<div class="pager">'+btn('이전','training-page',attr('offset',safeOffset-size),'',safeOffset===0)+
    '<span>'+num(safeOffset+1)+'–'+num(Math.min(members.length,safeOffset+size))+' / '+num(members.length)+'</span>'+
    btn('다음','training-page',attr('offset',safeOffset+size),'',safeOffset+size>=members.length)+'</div>' : '';
  replace('training-picker-results',members.length ? '<div class="training-options">'+rows+'</div>'+pages :
    '<p class="empty">조건에 맞는 포켓몬이 없어요.</p>');
  paintEncrypted();
}
function trainingPicker(offset=0,query='') {
  showModal('수련할 포켓몬','<p class="minor">'+trainingCoinHint+'</p>'+
    '<div class="training-search-bar"><input id="training-search" type="search" maxlength="80" aria-label="수련할 포켓몬 검색" placeholder="포켓몬 이름 검색" autocomplete="off">'+
    '<span id="training-search-count" class="counter" role="status"></span></div>'+
    '<div id="training-picker-results"></div>',{kind:'training-pick',offset,query});
  const search=$('training-search');
  if (search) {
    search.value=query;
    search.oninput=()=>renderTrainingPickerResults(0);
  }
  renderTrainingPickerResults(offset);
}
function mapCardText(map,extra='') {
  const difficulty={beginner:'초급',mid:'중급',hard:'고급'}, risks={easy:'여유',fair:'적정',risky:'위험'};
  return '<span><strong>'+escapeHtml(map.name)+'</strong><small>'+difficulty[map.difficulty]+' · '+map.floors+'층 · '+
    map.types.map(t=>typeNames[t]).join('·')+'</small>'+extra+'</span><b class="training-risk '+map.risk+'">'+risks[map.risk]+'</b>';
}
function paintMapCards(maps) {
  for (const [index,card] of $('dialog-content').querySelectorAll('.training-map-card').entries()) {
    const terrain=window.renderIsekaiTerrain(maps[index].terrain);
    terrain.setAttribute('aria-hidden','true');
    card.prepend(terrain);
  }
}
async function revealDestination(info,run,delay) {
  try {
    const [map]=await Promise.all([request('isekai.destination',{uid:run.uid,id:run.id}),delay]);
    if (modal!==info) return;
    if (!map) { closeModal();queueRefresh();return; }
    showModal('목적지에 도착했어요','<div class="training-map training-map-card training-arrival">'+mapCardText(map)+'</div>'+
      '<p>'+escapeHtml(trainingName(game.state.box[run.uid]))+'의 수련이 시작됐어요.</p>'+btn('관전하기','close','','primary'),
      {kind:'training-arrival',uid:run.uid});
    paintMapCards([map]);
  } catch {
    if (modal===info) replace('dialog-content','<p>목적지 정보를 불러오지 못했어요.</p>'+
      btn('다시 보기','training-reveal',attr('uid',run.uid)+attr('id',run.id)));
  }
}
async function launchTraining(uid) {
  const p=game.state.box[uid], info={kind:'training-portal',uid};
  if (!p || p.trainingRestriction) {trainingPicker();return;}
  const previous=game.state.training.runs.find(r=>r.uid===uid)?.id;
  showModal('포털을 여는 중','<div class="training-portal" role="img" aria-label="회로 사이에 열리는 포털"><i></i>'+art(p.speciesId,'',p.shiny,p.appearance?.artId)+
    '</div><p role="status">포털 너머의 세계와 연결하고 있어요.</p>',info);
  const delay=buddyMotion.matches ? Promise.resolve() : new Promise(resolve=>setTimeout(resolve,1000));
  departingUid=uid;
  trainingView();
  try {
    let next=await act({type:'isekai.send',uid});
    // A successful write can outlive its reply. Read the committed run before
    // asking the trainer to try again.
    if (!next && modal===info) {
      next=await request('game.get').catch(()=>null);
      if (next && modal===info) setSnapshot(next);
    }
    if (modal!==info) return;
    const run=next?.state.training.runs.find(r=>r.uid===uid && r.id!==previous);
    if (!run) {
      const result=next?.state.lastResult;
      closeModal();showNotice(result?.kind==='invalid' ? result.message : '수련 기록을 확인해 주세요.');return;
    }
    // A hidden panel may receive the departure before its slots are rendered.
    const key=run.uid+'|'+run.id;
    if (!trainingPositions[selectedTrainingSlot] && !trainingPositions.includes(key)) trainingPositions[selectedTrainingSlot]=key;
    await revealDestination(info,run,delay);
  } finally {departingUid=null;}
}

let footprintView=null;
function stopFootprint() { footprintView?.destroy(); footprintView=null; }
async function footprintHistory(uid) {
  const p=game.state.box[uid];
  if (!p) { closeModal();return; }
  const info={kind:'training-history',uid};
  showModal(trainingName(p)+'의 발자취','<p role="status">기록을 불러오는 중…</p>',info);
  try {
    const rows=await request('isekai.footprints',{uid});
    if (modal!==info) return;
    replace('dialog-content',(rows.length ? '<div class="training-maps">'+rows.map(f=>'<button type="button" class="training-map training-map-card" data-action="training-replay"'+
      attr('uid',uid)+attr('id',f.id)+'>'+mapCardText(f.map,'<small class="training-result">'+outcomeNames[f.outcome]+' · '+f.floor+'층 · '+
        escapeHtml(new Date(f.endedAt).toLocaleDateString('ko-KR'))+'</small>')+'</button>').join('')+'</div>' : '<p class="empty">아직 수련 발자취가 없어요.</p>')+
      btn('포켓몬 상세','member',attr('uid',uid)));
    paintMapCards(rows.map(f=>f.map));
  } catch { if (modal===info) replace('dialog-content','<p>기록을 불러오지 못했어요.</p>'+btn('다시 시도','training-history',attr('uid',uid))); }
}
async function playHistory(uid,id) {
  const info={kind:'training-replay',uid,id};
  showModal('발자취 다시보기','<p role="status">발자취를 불러오는 중…</p>',info);
  try {
    const batch=[], floors=new Map();
    let result;
    do {
      result=await request('isekai.replay',{uid,id,from:batch.length});
      if (modal!==info) return;
      if (!result?.frames.length) { await footprintHistory(uid);return; }
      if (result.summary) info.summary=result.summary;
      batch.push(...result.frames);
      for (const floor of result.floors) floors.set(floor.floor,floor);
    } while (batch.at(-1).turn<result.turns);
    replace('dialog-content','<div id="footprint-playback"></div><div class="actions">'+btn('요약 바로 보기','training-summary')+'</div>');
    footprintView=spectator($('footprint-playback'),info.summary.speciesId);
    footprintView.setSpeed(3);
    footprintView.playFootprint(batch,{floors:[...floors.values()],onEnd:()=>{if (modal===info) footprintSummary(info);}});
  } catch { if (modal===info) replace('dialog-content','<p>재생할 수 없어요.</p>'+btn('다시 시도','training-replay',attr('uid',uid)+attr('id',id))); }
}
function footprintSummary({uid,id,summary:f}) {
  const minutes=Math.floor((f.endedAt-f.startedAt)/60000), hours=Math.floor(minutes/60);
  const duration=hours ? num(hours)+'시간 '+(minutes%60)+'분' : minutes ? num(minutes)+'분' : '1분 미만';
  const notable=f.moments.filter(m=>['battle','treasure','crisis','boss'].includes(m.kind));
  const highlights=notable.slice(-3).map(m=>'<li><b>'+m.floor+'층 · '+m.turn+'턴</b> '+escapeHtml(m.text)+'</li>').join('');
  const moments=[];
  if (notable.some(m=>m.kind==='treasure')) moments.push('작업을 마친 덕분에 길 위에서 발견도 했어요.');
  if (notable.some(m=>m.kind==='crisis')) moments.push('도중에 버그가 일으킨 위기를 만났어요.');
  if (notable.some(m=>m.kind==='boss')) moments.push('가장 깊은 곳에서 보스와 마주쳤어요.');
  const ending={clear:'마침내 최심부에 도달했어요.',faint:'힘이 다해 돌아왔어요. 쌓은 경험치는 남았어요.',recall:'수련을 마치고 트레이너 곁으로 돌아왔어요.'};
  showModal('발자취 요약','<article class="training-summary"><h3>'+escapeHtml(f.name)+' · '+outcomeNames[f.outcome]+'</h3><p>'+
    escapeHtml(trainingName(game.state.box[uid]))+'의 '+f.floor+'층 여정이에요. '+moments.join(' ')+' '+ending[f.outcome]+'</p>'+
    (highlights ? '<h4>기억에 남은 순간</h4><ul>'+highlights+'</ul>' : '')+
    facts([['기간',duration],['도달 층',f.floor+'층'],['턴',num(f.turns)],['전투 수',num(f.battles)+'회'],...(f.stone ? [['보상','메가스톤'+(f.stone==='mega' ? '' : ' '+f.stone.toUpperCase())]] : [])])+
    '</article><div class="actions">'+btn('발자취 목록','training-history',attr('uid',uid))+btn('다시 재생','training-replay',attr('uid',uid)+attr('id',id))+'</div>',{kind:'training-summary',uid});
}

let deferredChoice=null;
const featureGuides={
  welcome:{name:'첫 모험',pages:[
    ['첫 파트너와 코딩을 시작해요','에이전트와 작업하면 야생 포켓몬을 만날 수 있어요. 도구를 쓰면 만날 기회가 생기고, 토큰이 쌓이면 동행이 경험치를 얻어요.','노트북 앞에 모인 이상해씨와 파이리, 꼬부기'],
    ['어디로 가 볼까요?','탐험에서 야생 포켓몬을 만나고 배틀에서 상대에게 도전하세요. 파티에서 동행을 바꾸고, 도감에서 만난 종을 찾아보세요. 내 기록과 저장 상태는 트레이너에 있어요.','다섯 목적지가 표시된 지도를 살펴보는 피카츄'],
  ]},
  explore:{name:'탐험',pages:[
    ['야생 포켓몬에게 볼을 던져요','야생 포켓몬이 나타나면 가진 볼을 골라 보세요. 볼과 던지는 타이밍에 따라 포획 확률이 달라져요. 원이 작아질 때 볼 던지기를 눌러 보세요.','피카츄 앞에 놓인 몬스터볼과 포획 원'],
    ['자리를 비울 때는 자동 포획','탐험 위쪽에서 자동을 켜면 가진 볼로 던져요. 설정에서 한 번 만났을 때 몇 번 던질지, 귀한 상대에게 좋은 볼을 쓸지 정하세요. 마스터볼은 직접 고를 때만 써요.','포획용 볼 옆에서 자동 스위치를 살펴보는 꼬부기'],
    ['오늘 동행과 무엇을 했나요?','탐험에서 동행의 성장과 오늘의 기록을 확인하세요. 아래로 내려 오늘의 리서치를 마치면 보상을 받을 수 있어요. 볼이 필요하면 상점을 열어 보세요.','이상해씨 옆에 놓인 오늘의 수첩과 포켓머니'],
  ]},
  battle:{name:'배틀',pages:[
    ['세 마리로 첫 도전','파티에 세 마리를 모으면 오늘의 트레이너를 골라 도전할 수 있어요. 출전할 세 마리를 고르세요. 첫 번째로 고른 포켓몬이 선두예요.','파이리와 꼬부기, 이상해씨가 선 출전 대기선'],
    ['배지 여덟 개를 모아요','체육관을 순서대로 이기면 배지를 받아요. 여덟 개를 모으면 사천왕과 챔피언의 5연전이 열려요. 전설의 트레이너 목록에서도 이번 주 상대와 도전 조건을 확인하세요.','여덟 개의 배지와 리그 트로피를 바라보는 이브이'],
    ['게이지를 모아 필살기를 써요','코딩과 배틀로 게이지를 채우세요. 100이 되면 필살기를 쓸 수 있어요. 방어하면 체력을 회복하고 일반 공격을 막아요. 키스톤과 해당 메가스톤이 있으면 가능한 포켓몬으로 한 배틀에 한 번 메가진화해요.','번개 게이지와 방패, 메가스톤이 있는 배틀 단말기'],
    ['도전 전에 잃을 돈을 확인해요','트레이너에게 지면 잔액의 10%를 잃을 수 있어요. 상대마다 상한이 있어요. 어나니머스가 습격해 오면 전투 조건도 읽어 보세요. 패배하면 출전한 한 마리의 파일이 암호화될 수 있어요.','잠긴 파일 옆에 놓인 포켓머니와 파이리'],
  ]},
  party:{name:'파티',pages:[
    ['함께 다닐 여섯 마리','파티에는 최대 여섯 마리를 데려갈 수 있어요. 보관함에서 포켓몬을 눌러 파티를 꾸리세요. 동행으로 정한 포켓몬은 함께 시간을 보내며 친밀도가 올라요.','여섯 자리의 파티 명단 옆에 앉은 이브이'],
    ['사탕을 먹이고 진화를 지켜봐요','이미 잡은 종을 또 잡으면 같은 진화 계열에 쓸 사탕을 얻어요. 상세에서 사탕을 먹여 경험치를 주세요. 성장 조건을 채우면 진화하고, 갈림길이 있으면 상세에서 모습을 골라요.','사탕을 가운데 놓고 마주 본 이상해씨와 이상해풀'],
    ['알을 품고 수련을 떠나요','작업으로 토큰을 쌓으면 품고 있는 알이 함께 자라요. 각 알은 20만 토큰을 채우면 부화해요. 파티 위쪽의 이세계 수련에서 포켓몬을 컴퓨터 속 탐험에 보내 보세요.','알과 빛나는 포털 앞에 선 꼬부기'],
  ]},
  dex:{name:'도감',pages:[
    ['만난 포켓몬을 찾아봐요','처음 만난 종에는 발견, 포획한 종에는 잡음이 표시돼요. 아직 만나지 못한 종은 실루엣으로 남아요. 카드를 눌러 발견한 종의 타입과 포획률을 살펴보세요.','포켓몬 실루엣과 피카츄가 기록된 도감 단말기'],
    ['별표와 필터를 살펴봐요','이로치를 만나면 도감 카드에 별표가 생겨요. 도감 번호나 발견한 이름으로 검색하고, 타입과 세대 필터로 목록을 좁혀 보세요.','별표가 켜진 도감 옆의 이로치 이브이와 돋보기'],
  ]},
  trainer:{name:'트레이너',pages:[
    ['이번 주 모험을 돌아봐요','주간 리포트에서 코딩한 날과 포획 기록을 확인하세요. 달성한 업적 카드에서 칭호를 장착하면 친구에게도 보여요. 보상 받기를 누르면 등급에 맞는 아이템을 받아요. 내 칭호에서 모두 받기도 할 수 있어요.','주간 기록표와 칭호 리본 옆에 선 피카츄'],
    ['내 진행과 계정을 확인해요','저장 및 계정에서 이 PC의 저장 상태를 확인하세요. 멀티플레이에서 이메일 계정을 연결하면 클라우드에 동기화할 수 있어요. 가이드 다시 보기에서 필요한 안내를 다시 열 수 있어요.','노트북의 저장 파일과 구름을 살펴보는 꼬부기'],
  ]},
  multiplayer:{name:'멀티플레이',pages:[
    ['친구 코드로 만나요','배틀에서 멀티플레이를 열어 이메일 계정을 연결하고 트레이너 이름과 외형을 정하세요. 내 친구 코드를 알려 주거나 친구의 코드를 입력해 신청하세요.','친구 코드 단말기를 사이에 둔 피카츄와 이브이'],
    ['대전할까요, 교환할까요?','온라인 친구에게 대전을 신청하세요. 자유는 원래 레벨로, Lv.50 맞춤은 모두 50레벨로 겨뤄요. 교환할 때는 한 마리씩 제시하고 서로의 포켓몬을 본 뒤 두 사람 모두 확정하세요.','두 단말기 사이에서 꼬부기와 파이리를 잇는 교환 화살표'],
  ]},
  shop:{name:'상점',pages:[
    ['코딩으로 포켓머니를 모아요','작업에 쓴 토큰이 포켓머니로 쌓여요. 하루 첫 100P까지는 1,000토큰당 1P예요. 상점에서 잔액과 오늘 적립한 포켓머니를 확인하세요.','노트북 옆에 쌓인 포켓머니를 보는 나옹'],
    ['볼과 육성 아이템을 골라요','퀵볼은 첫 투구에 강하고 마스터볼은 포획률이 100%예요. 포켓몬 상세에서 이상한사탕(500P)으로 레벨을 1 올리거나, 은뚜껑(10,000P)으로 개체치 하나를 31로 올리세요. 은뚜껑은 하루에 1개 살 수 있어요.','다섯 종류의 포획용 볼이 진열된 상점'],
  ]},
};

function displayGuide(label,pages,info,step,finish,image) {
  const {index}=info, [title,description,alt]=pages[index];
  const trainingLink=info.id==='party' && index===pages.length-1 ? btn('이세계 수련 열기','guide-training') : '';
  showModal(label+' 안내','<article class="training-guide"><div class="training-guide-art"><img id="training-guide-image" alt="'+escapeHtml(alt)+'"></div>'+
    '<small id="guide-progress">'+(index+1)+' / '+pages.length+'</small><h3 tabindex="-1" aria-describedby="guide-progress guide-copy">'+escapeHtml(title)+'</h3><p id="guide-copy">'+escapeHtml(description)+'</p></article><div class="actions">'+
    (index ? btn('이전',step,attr('index',index-1)) : '')+trainingLink+
    (index===pages.length-1 ? btn(finish,info.kind==='feature-guide' ? 'guide-finish' : 'close','','primary') : btn('다음',step,attr('index',index+1),'primary'))+'</div>',info);
  $('detail').querySelector('.training-guide h3').focus({preventScroll:true});
  void image.then(url=>{if (modal===info) $('training-guide-image').src=url;}).catch(()=>{
    if (modal===info) $('training-guide-image').removeAttribute('src');
  });
}
function showTrainingGuide(index) {
  displayGuide('수련',guidePages,{kind:'training-guide',guide:'intro',index},'training-guide-page',
    page==='training' ? '수련 화면으로' : '닫기',panelImage('guide',index+1));
}

const recordingGuides=new Set();
let guidedVisit=false;
function guideUnavailable() {
  const choice=game?.state.training?.pendingChoice;
  return Boolean(!game?.state.guides || sync?.progressPaused || evolutionScene || (choice && choice.uid!==deferredChoice) ||
    battlePlayback || (game.battle && !['won','lost'].includes(game.battle.phase)) ||
    [...mp.battles.values()].some(room=>room.type!=='battle.end'));
}
async function recordGuide(id) {
  if (!game.state.starterId || game.state.guides.seen.includes(id) || recordingGuides.has(id)) return;
  recordingGuides.add(id);
  try {
    const next=await request('game.action',{type:'guide.seen',id});
    if (!next.state.guides.seen.includes(id)) recordingGuides.delete(id);
    queueRefresh();
  } catch {
    recordingGuides.delete(id);
    showNotice('가이드 확인 기록을 저장하지 못했어요.');
  }
}
function showFeatureGuide(id,index=0,automatic=false) {
  if (!battlePanelVisible || pendingAction || guideUnavailable() || !Object.hasOwn(featureGuides,id)) return;
  if ($('detail').open && !['guide-library','feature-guide'].includes(modal?.kind)) return;
  const {name,pages}=featureGuides[id];
  if (!pages[index]) return;
  guidedVisit=true;
  const finish=automatic && id==='welcome' && page==='home' ? '탐험으로' : '닫기';
  displayGuide(name,pages,{kind:'feature-guide',id,index,automatic},'guide-page',finish,
    panelImage('feature-guide',id,index+1));
  if (!index) void recordGuide(id);
}
function guideLibrary() {
  if (!battlePanelVisible || pendingAction || guideUnavailable() || $('detail').open) return;
  showModal('가이드 다시 보기','<div class="guide-library">'+Object.entries(featureGuides).map(([id,guide])=>
    btn(guide.name,'guide-open',attr('id',id))).join('')+btn('이세계 수련','training-guide')+'</div>',{kind:'guide-library'});
}
function automaticGuide() {
  if (guidedVisit) return false;
  const seen=game.state.guides.seen, section=page==='home' ? 'explore' : page;
  const id=!seen.includes('welcome') && !recordingGuides.has('welcome') ? 'welcome' : section;
  if (!Object.hasOwn(featureGuides,id) || seen.includes(id) || recordingGuides.has(id)) return false;
  showFeatureGuide(id,0,true);
  return true;
}
function stoneChoice() {
  const choice=game.state.training.pendingChoice;
  if (!choice) return;
  const first=!game.state.training.guideSeen.includes('first-choice');
  showModal('메가스톤 고르기','<p>'+escapeHtml(trainingName(game.state.box[choice.uid]))+'에게 줄 스톤을 골라 주세요.</p>'+
    (first ? '<p class="minor">두 스톤으로 서로 다른 메가진화 모습을 고를 수 있어요. 다음에 최심부에 도달하면 남은 스톤도 얻어요.</p>' : '')+
    '<div class="actions">'+choice.options.map(stone=>btn(trainingRewardShortLabels[stone],'training-choose',attr('uid',choice.uid)+attr('stone',stone),'primary')).join('')+'</div>',
    {kind:'training-choice',uid:choice.uid,guide:'first-choice'});
}
function checkPopups() {
  const training=game?.state.training;
  const choiceDue=training?.pendingChoice && training.pendingChoice.uid!==deferredChoice;
  const unavailable=guideUnavailable();
  for (const button of document.querySelectorAll('.guide-help,[data-action="guide-library"]')) {
    if (button.disabled!==unavailable) button.disabled=unavailable;
  }
  if (['feature-guide','guide-library'].includes(modal?.kind) && unavailable) closeModal();
  if (!training || !game.state.starterId || pendingAction || sync?.progressPaused) return;
  if (modal?.kind==='training-choice' && modal.uid!==training.pendingChoice?.uid) closeModal();
  if (modal || $('detail').open) return;
  if (!unavailable && battlePanelVisible && automaticGuide()) return;
  if (page==='training' && !training.guideSeen.includes('intro')) {showTrainingGuide(0);return;}
  if (training.keyStone && !training.guideSeen.includes('first-stone')) {
    const instruction=training.firstStoneReady===true ? '지금 배틀에서 메가진화할 수 있어요. 메가진화를 켜고 기술을 선택하세요.' :
      (training.firstStoneReady===false ? '메가진화할 수 있는 종으로 자라면 ' : '')+'배틀에서 메가진화를 켜고 기술을 선택하세요.';
    showModal('첫 메가스톤을 얻었어요',megaMark+'<h3>키스톤 해금</h3><p>'+instruction+' 파티 전체에서 한 배틀에 한 번 쓸 수 있어요.</p>'+btn('확인','close','','primary'),{kind:'training-notice',guide:'first-stone'});return;
  }
  if (training.firstFaint && !training.guideSeen.includes('first-faint')) {
    showModal('수련에서 돌아왔어요','<p>쓰러져도 얻은 경험치는 그대로예요. 다시 보내면 포털이 같은 곳으로 이어져요. 익숙해진 길 덕분에 다음 도전이 쉬워져요. 포켓몬 상세에서 이번 발자취를 볼 수 있어요.</p>'+btn('확인','close','','primary'),{kind:'training-notice',guide:'first-faint'});return;
  }
  if (!training.pendingChoice) deferredChoice=null;
  if (choiceDue) stoneChoice();
}
function dismissDetail() {
  const id=modal?.guide;
  if (modal?.kind==='training-choice') deferredChoice=modal.uid;
  if (id && !game.state.training.guideSeen.includes(id)) void act({type:'isekai.guideSeen',id});
  else closeModal();
}
async function trainingAction(button) {
  if (!game || pendingAction) return;
  const {action,uid,id,stone,index,offset}=button.dataset;
  const p=game.state.box[uid];
  switch (action) {
    case 'training-guide': showTrainingGuide(0);break;
    case 'training-guide-page': showTrainingGuide(Number(index));break;
    case 'training-pick':
      if (button.dataset.slot!==undefined) selectedTrainingSlot=Number(button.dataset.slot);
      trainingPicker();break;
    case 'training-page': renderTrainingPickerResults(Number(offset));break;
    case 'training-send': {
      if (!p || p.trainingRestriction) {trainingPicker();break;}
      confirmModal('포털로 보낼까요?',trainingName(p)+'의 목적지는 포털이 정해요. 돌아올 때까지 파티에서 빠져요. '+trainingCoinHint,
        'training-confirm-send',attr('uid',uid),'수련 보내기',{kind:'training-send',uid},trainingRewardHint(p));break;
    }
    case 'training-confirm-send': await launchTraining(uid);break;
    case 'training-reveal': await revealDestination(modal,{uid,id},Promise.resolve());break;
    case 'training-retry': if (trainingSlots.has(uid)) await updateLive(trainingSlots.get(uid));break;
    case 'training-recall':
      if (p) confirmModal('지금 귀환할까요?',trainingName(p)+'의 이번 수련을 마쳐요. 경험치와 발자취는 남아요.',
        'training-confirm-recall',attr('uid',uid)+attr('id',id),'귀환하기',{kind:'training-recall',uid});break;
    case 'training-confirm-recall':
      if (game.state.training.runs.some(r=>r.uid===uid && r.id===id)) await act({type:'isekai.recall',uid,expectedRun:id});
      else closeModal();break;
    case 'training-history': await footprintHistory(uid);break;
    case 'training-replay': await playHistory(uid,id);break;
    case 'training-summary': if (modal?.summary) footprintSummary(modal);break;
    case 'training-choice': stoneChoice();break;
    case 'training-choose': await act({type:'isekai.choose',uid,stone});break;
  }
}
function navigate(target) {
  const next=({report:'trainer',achievements:'trainer',sync:'trainer',weather:'home',research:'home'})[target] ?? target;
  if (!['home','shop','battle','multiplayer','party','training','dex','trainer'].includes(next)) return;
  if (page==='training' && next!=='training') stopTraining();
  if (page==='home' && next!=='home') {
    clearCitySearch(); editingRealWeather=false; $('explore-settings').open=false;
    $('home-hero').querySelector('.shiny-fx')?.remove();
    shinyStageAt=-Infinity;
  }
  if (['sync','report','achievements'].includes(target)) trainerSection=target;
  if (page!==next) {
    if (page==='party') endPartyDrag();
    if (modal?.kind==='feature-guide' || modal?.kind==='guide-library') closeModal();
    guidedVisit=false;
    if (page==='battle') {
      stopBattlePlayback();
      for (const fx of $('battle').querySelectorAll('.shiny-fx')) fx.remove();
    }
    cancelCapture?.(); clearEvolutionScene(); showNotice('');
  }
  page=next;
  const sectionId=page==='battle' ? 'battle-tab' : page;
  for (const section of document.querySelectorAll('main > section')) section.hidden=section.id!==sectionId;
  const tabId=({shop:'home',multiplayer:'battle',training:'party'})[page] ?? page;
  for (const tab of document.querySelectorAll('.tabs button')) {
    if (tab.dataset.nav===tabId) tab.setAttribute('aria-current','page');
    else tab.removeAttribute('aria-current');
  }
  window.scrollTo(0,0);
  renderPage();
  if (target==='weather') $('explore-settings').open=true;
  const destination=target==='weather' ? $('explore-settings').querySelector('summary') :
    ['sync','report','achievements'].includes(target) ? document.querySelector('#trainer [data-nav="'+trainerSection+'"]') :
    ['shop','research','multiplayer','training'].includes(target) ? $(target) : null;
  if (destination && !destination.hidden) {
    destination.focus({preventScroll:true});
    destination.scrollIntoView({block:'nearest'});
  }
  if (page==='trainer' && trainerSection==='sync') void refreshSync();
  if (page==='multiplayer') void refreshMultiplayer(true);
  if (page==='trainer' && mp.profile===undefined) void refreshMultiplayer();
}
function renderPage() {
  updateBattleBadge();
  const waiting=game?.state.achievements.filter(rewardWaiting).length ?? 0;
  for (const dot of document.querySelectorAll('.achievement-dot')) {
    dot.hidden=!waiting;
    dot.parentElement.ariaDescription=waiting ? '받을 업적 보상 '+waiting+'개' : null;
  }
  if (page==='battle' && game) renderBattle();
  queueMicrotask(paintEncrypted);
  scheduleAutoBattle();
  renderStatus();
  const encountered = game?.encounterSpecies;
  const link=$('wild-link'), wild=game?.state.encounter;
  link.hidden=page==='home' || !encountered;
  link.classList.toggle('shiny-link',!!wild?.shiny);
  if (encountered) {
    const name=shinyName(game.encounterAppearance?.name ?? encountered.name,wild?.shiny);
    const label=game.state.autoCatchStatus==='held' ? '특별 무리 '+name+' · 자동 포획 일시정지 · 직접 던지기 ›' : '야생 '+name+' 발견 · 포획하러 가기 ›';
    if (link.textContent!==label) link.textContent=label;
  }
  if (link.hidden || !wild?.shiny) link.querySelector('.shiny-fx')?.remove();
  else if (!document.hidden && firstShinyAppearance(wild,'Link')) playShinyCue(link,true);
  if (page==='trainer') trainerSections();
  if (!game) return;
  if (page==='home') homeView();
  if (page==='shop') shopView();
  if (page==='multiplayer') renderMultiplayer();
  if (page==='trainer') trainerView();
  if (page==='party') partyView();
  if (page==='training' && !document.hidden) trainingView();
  if (modal?.kind.startsWith('training-') && modal.uid && !game.state.box[modal.uid]) closeModal();
  if (page==='dex') {
    const owned=Object.values(game.state.dex).filter(r=>r==='caught').length;
    $('dex-progress').textContent='잡은 종 '+num(owned)+' / 1,025';
    generationProgress();
    void loadDex();
    if (modal?.kind==='dex') void freshDetail(modal.id);
  }
  if (modal?.kind==='member') memberDialog(modal.uid);
  // Let the current snapshot mount its evolution or battle presentation first.
  queueMicrotask(checkPopups);
  updateClock();
  stopRing();
  if (page==='home' && game.state.encounter && !$('detail').open && !document.hidden) animateRing();
}
const seenEvolutions=new Set();
let evolutionScene=null, evolutionTimer=0;
function clearEvolutionScene() {
  clearTimeout(evolutionTimer);
  if (!evolutionScene) return;
  evolutionScene.remove();
  evolutionScene=null;
  queueMicrotask(checkPopups);
}
async function evolutionSprite(id,phase,shiny,artId) {
  const image=new Image();
  image.alt=''; image.draggable=false;
  image.className='art evolution-'+phase;
  image.dataset.sprite=String(id);
  const special=shiny && await spriteData(id,true,artId).catch(()=>null);
  image.src=special || await spriteData(id,false,artId);
  if (shiny && !special) image.classList.add('shiny-fallback');
  await image.decode();
  return image;
}
async function evolutionFigure({uid,from,to},message,previous,current=game.state.box[uid]) {
  const shiny=current?.shiny;
  const [before,after]=await Promise.all([
    evolutionSprite(from,'before',shiny,previous?.appearance?.artId ?? previous?.artId),
    evolutionSprite(to,'after',shiny,current?.appearance?.artId ?? current?.artId),
    ...[from,to].map(id=>loadSpecies(id).catch(()=>null)),
  ]);
  const figure=document.createElement('figure');
  if (uid) figure.dataset.uid=uid;
  const stage=document.createElement('span');
  stage.className='evolution-sprites';
  stage.append(before,after);
  const caption=document.createElement('figcaption');
  caption.innerHTML='<strong>진화했어요!</strong><span>'+escapeHtml(message || (shinyName(previous?.appearance?.name ?? sName(from),shiny)+' → '+shinyName(current?.appearance?.name ?? sName(to),shiny)))+'</span>';
  figure.append(stage,caption);
  return figure;
}
function newEvolutionScene() {
  const scene=document.createElement('div');
  scene.className='evolution-scene';
  scene.setAttribute('role','status');
  return scene;
}
function presentEvolution(previous,result) {
  const cue=result.evolution, state=result.state;
  const stillKnown=({uid,from,to})=>state.box[uid]?.speciesId===to && state.dex[from]==='caught' && state.dex[to]==='caught';
  if (evolutionScene && (!cue || evolutionScene.dataset.event!==cue.id || !cue.changes.every(stillKnown))) clearEvolutionScene();
  // The exchange room presents its evolution after the received Pokémon appears.
  if (!cue || cue.trade || seenEvolutions.has(cue.id)) return;
  seenEvolutions.add(cue.id);
  if (!previous || document.hidden) return;
  const changes=cue.changes.filter(change=>{
    const {uid,from,to}=change, member=previous.state.box[uid];
    if (battlePlayback?.events.some(e=>e.kind==='evolve' && e.uid===uid && e.incoming.speciesId===to)) return false;
    return from!==to && stillKnown(change) && member?.speciesId===from && member.caughtAt===state.box[uid].caughtAt &&
      previous.state.dex[from]==='caught';
  });
  if (!changes.length) return;
  const scene=newEvolutionScene();
  scene.hidden=true;
  scene.dataset.event=cue.id;
  eventStack().prepend(scene);
  evolutionScene=scene;
  evolutionTimer=setTimeout(clearEvolutionScene,3000);
  const message=$('detail').open && ['candy','item.use'].includes(state.lastResult?.kind) ? state.lastResult.message : '';
  Promise.all(changes.map(change=>evolutionFigure(change,message,previous.state.box[change.uid]))).then(figures=>{
    if (evolutionScene!==scene) return;
    scene.append(...figures);
    scene.hidden=false;
    clearTimeout(evolutionTimer);
    evolutionTimer=setTimeout(clearEvolutionScene,2200);
  }).catch(()=>{
    if (evolutionScene===scene) {
      clearEvolutionScene();
      toast('evolved','진화했어요!',changes.map(({to})=>sName(to)).join(', '));
    }
  });
  return true;
}

let toastTimer=0, toastRevision=0;
const fieldToastQueue=[];
const lastToastByKind=new Map();
const milestoneTitles={friendship:'친밀도가 올랐어요!',pickup:'동행이 주워 왔어요!','research.auto':'리서치 보상 도착',weekly:'지난 주 리포트 도착'};
const lastShinyCue=new Map();
const shinyCueMs=2800;
let shinyStageAt=-Infinity;
function firstShinyAppearance(encounter,surface='') {
  const key=encounter.id+'@'+encounter.expiresAt;
  if (lastShinyCue.get(surface)===key) return false;
  lastShinyCue.set(surface,key);
  try {
    const item='pokemon.shinyEncounter'+surface;
    if (sessionStorage.getItem(item)===key) return false;
    sessionStorage.setItem(item,key);
  } catch { /* Opaque panel frames retain the cue in memory. */ }
  return true;
}

function playShinyCue(target,glint=false,elapsed=0) {
  const fx=document.createElement('span');
  fx.className=glint ? 'shiny-fx link-glint' : 'shiny-fx';
  fx.setAttribute('aria-hidden','true');
  fx.style.setProperty('--elapsed',elapsed+'ms');
  if (!glint && !buddyMotion.matches) {
    for (let i=0;i<8;i++) fx.append(document.createElement('i'));
  }
  target.querySelector('.shiny-fx')?.remove();
  target.append(fx);
  setTimeout(()=>fx.remove(),(glint ? 950 : shinyCueMs)-elapsed);
}
function eventStack() {
  const stack=$('event-stack');
  const container=$('detail').open ? $('detail') : document.body;
  if (stack.parentElement!==container) {
    if ($('detail').open) $('dialog-content').before(stack);
    else container.append(stack);
  }
  return stack;
}
function dismissToast() {
  clearTimeout(toastTimer);
  $('event-toast').replaceChildren();
  if (fieldToastQueue.length) toast(...fieldToastQueue.shift());
}
function toast(kind,title,description='',catchStats='',tier) {
  toastRevision++;
  const node=$('event-toast');
  clearTimeout(toastTimer);
  eventStack();
  node.dataset.kind=kind;
  node.className='event-toast'+tierClass(tier);
  const icons={shiny:'✦',hatch:'🥚',buy:'P',fled:'↗',caught:ballIcon('ball'),evolved:'✧',research:'✓',bonus:'✦',bigTask:'★',streak:'✧',
    friendship:'♥',pickup:ballIcon('ball'),'research.auto':'✓',weekly:'▥',achievement:'✦'};
  const link=kind==='weekly' && game?.state.weeklyReport?.current ? btn('리포트 보기','weekly-open') :
    ['research','research.auto','bonus'].includes(kind) && game?.state.research ? nav('리서치 보기','research') : '';
  node.innerHTML=(icons[kind] ? '<span class="toast-icon" aria-hidden="true">'+icons[kind]+'</span>' : '')+
    '<div><strong>'+escapeHtml(title)+'</strong>'+(description ? '<p'+(catchStats ? ' title="'+escapeHtml(catchStats)+'"' : '')+'>'+escapeHtml(description)+
    (catchStats ? '<span class="catch-stats"> · '+escapeHtml(catchStats)+'</span>' : '')+'</p>' : '')+'</div>'+link;
  toastTimer=setTimeout(dismissToast,link ? 12000 : 3600);
}
$('event-toast').addEventListener('focusin',()=>clearTimeout(toastTimer));
$('event-toast').addEventListener('focusout',()=>{ clearTimeout(toastTimer); toastTimer=setTimeout(dismissToast,3600); });
function fieldToast(kind,title,description,tier) {
  if (!$('event-toast').childElementCount) return toast(kind,title,description,'',tier);
  fieldToastQueue.push([kind,title,description,'',tier]);
  toastRevision++;
}
function presentFieldEvents(old,state) {
  const roll=state.lastResult, kind=roll?.kind;
  if (Object.hasOwn(milestoneTitles,kind)) {
    // A rollover can be delivered in the very first snapshot. Distinguish equal pickup
    // messages by their daily count without replaying the saved result on each refresh.
    const stamp=JSON.stringify([roll.message,kind==='friendship' && state.buddy,kind==='pickup' && state.daily?.date,
      kind==='pickup' && state.buddyView?.pickupsToday,kind==='weekly' && state.weeklyReport?.current?.week]);
    const key='pokemon.toast.'+kind;
    let seen=lastToastByKind.get(kind);
    try { seen??=sessionStorage.getItem(key); } catch { /* Opaque frames use memory. */ }
    if (seen!==stamp) {
      lastToastByKind.set(kind,stamp);
      try { sessionStorage.setItem(key,stamp); } catch { /* Opaque frames use memory. */ }
      if (!old || roll.kind!==old.lastResult?.kind || roll.message!==old.lastResult?.message ||
          (kind==='pickup' && state.buddyView?.pickupsToday>0 && state.buddyView.pickupsToday!==old.buddyView?.pickupsToday))
        fieldToast(kind,milestoneTitles[kind],roll.message);
    }
  }
  if (!old) return;
  const research=state.research, before=old.research;
  if (research && before && research.date===before.date) {
    const tasks=Array.isArray(research.tasks) ? research.tasks : [];
    const finished=tasks.filter(task=>task.done && !task.claimed && before.tasks?.some(t=>t.id===task.id && !t.done));
    if (finished.length) fieldToast('research','리서치 달성!',finished.map(task=>task.title).join(' · '));
    else if (state.lastResult?.kind==='research' && !pendingClaim && state.lastResult.message!==old.lastResult?.message)
      fieldToast('research','리서치 달성!',state.lastResult.message);
    if (research.bonus?.available && !research.bonus.claimed && !before.bonus?.available)
      fieldToast('bonus','달성 보너스가 열렸어요!',rewardText(research.bonus.reward));
  }
  for (const boost of state.environment?.boosts ?? []) {
    if (!['bigTask','streak'].includes(boost.kind) || !old.environment) continue;
    if (old.environment.boosts?.some(prev=>prev.kind===boost.kind && prev.until===boost.until)) continue;
    fieldToast(boost.kind,boost.kind==='bigTask' ? '큰 작업 완료!' : '연속 성공 · 이로치 보너스!',boost.label);
  }
}
function presentEvent(previous,result,fromAction) {
  const {state,encounterSpecies}=result, wild=state.encounter, old=previous?.state;
  const roll=state.lastResult;
  let hatch='';
  if (old && state.eggs.length<old.eggs.length) {
    if (roll?.kind==='hatch') hatch=roll.message.replace(/^알에서 태어났어요!\s*/,'');
    else {
      // A milestone or another encounter can own the headline on a hatch.
      const remaining=new Set(state.eggs.map(egg=>egg.id));
      const hatchedIds=new Set(old.eggs.filter(egg=>!remaining.has(egg.id)).map(egg=>egg.speciesId));
      const newborn=Object.values(state.box).filter(p=>!old.box[p.uid] && hatchedIds.has(p.speciesId));
      hatch=newborn.map(p=>shinyName(sName(p.speciesId),p.shiny)).join(', ');
    }
  }
  if (wild?.shiny && (wild.id!==old?.encounter?.id || !old?.encounter?.shiny) && firstShinyAppearance(wild)) {
    toast('shiny','✦ 이로치 발견!',encounterSpecies.name+(hatch ? ' · 알에서 태어났어요! '+hatch : ''));
    return;
  }
  if (!old) return;
  if (!roll) return;
  const outcome=throwOutcome(old,state);
  const throwStats=outcome ? '타이밍 '+roll.timing.toFixed(2)+'배 · 적용 확률 '+percent(roll.chance) : '';
  if (outcome==='caught') {
    const shiny=roll.shiny || old.encounter.shiny;
    const caught=roll.message.replace(/^잡았어요!\s*/,'');
    toast(shiny ? 'shiny' : 'caught',shiny ? '✦ 이로치 포획!' : '포획 성공!',caught+'\n'+ballNames[roll.ball],throwStats);
    if (shiny) playShinyCue($('event-toast').querySelector('.toast-icon'));
  } else if (outcome==='fled' || (outcome==='missed' && (fromAction || state.items[roll.ball]<old.items[roll.ball] || !old.encounter.hasThrown)) ||
    (old.encounter && !wild && (roll.kind==='expired' || old.encounter.expiresAt<=Date.now()))) {
    toast('fled',outcome==='missed' ? '볼에서 빠져나왔어요' : '야생 포켓몬이 떠났어요',
      (previous.encounterSpecies?.name ?? '')+(outcome==='missed' ? ' · 다시 던질 수 있어요.' : '')+
      (outcome ? '\n'+ballNames[roll.ball]+' · '+throwStats : ''));
  } else if (hatch) {
    toast('hatch','알이 부화했어요!',hatch);
  } else if ((fromAction || roll.kind==='buy') && result.shop.purchaseSeq>previous.shop.purchaseSeq) {
    toast('buy','구매 완료 · 잔액 '+num(result.shop.balance)+'P',roll.message);
  }
}

function setSnapshot(result, fromAction = false) {
  const previous=game;
  const last=result.state.lastResult;
  // Report new catches, hatches and evolutions even with a member dialog open.
  // A refresh of the same roster must leave transient action feedback readable.
  const newSpecies=game && Object.values(result.state.box).some(member=>
    game.state.box[member.uid]?.speciesId!==member.speciesId);
  // A restore can take the player back to an earlier Pokédex. Drop the old
  // identity immediately, even if its tab is hidden or a new page is in flight.
  const lostEntries=game && Object.keys(game.state.dex).some(id=>!result.state.dex[id]);
  if (lostEntries) {
    dexSeq++;
    replace('dex-rows','<p class="empty">도감을 불러오는 중…</p>');
    if (modal?.kind==='dex' && !result.state.dex[modal.id]) {
      detailSeq++;
      $('dialog-title').textContent='???';
      replace('dialog-content','<p>도감 정보를 불러오는 중…</p>');
    }
  }
  if (buddyArtwork && (buddyArtwork.id!==currentBuddyId(result) || buddyArtwork.shiny!==!!result.state.box[result.state.buddy]?.shiny || buddyArtwork.artId!==result.state.box[result.state.buddy]?.appearance?.artId)) {
    buddyArtwork=null;
    // The visible home view replaces its cards below, preserving the focused control.
    if (page!=='home') replace('home-hero','');
  }
  const openConflict=result.sync?.conflict && (result.sync.status==='displaced' || result.sync.progressPaused) &&
    (!sync?.conflict || sync.conflict.token!==result.sync.conflict.token);
  const wasOffline=sync?.offline;
  updateHallCache(previous,result);
  game=result; sync=result.sync;
  if (!previous) loadHallNotices();
  // A queued refresh can supersede the action response. Keep the local guard
  // until the installed snapshot, rather than just the host, has seen the guide.
  for (const id of result.state.guides?.seen ?? []) recordingGuides.delete(id);
  if (!result.state.starterId) recordingGuides.clear();
  if (!previous?.state.starterId && result.state.starterId) guidedVisit=false;
  if (wasOffline && !sync?.offline) refreshMultiplayer(true);
  if (openConflict && !(page==='trainer' && trainerSection==='sync')) navigate('sync');
  [result.buddySpecies,result.encounterSpecies,...result.partySpecies].forEach(remember);
  const id=result.state.encounter?.id ?? null;
  if (id!==wildId) { wildId=id; ball='ball'; ringStart=performance.now(); lastPointerThrow=-Infinity; }
  if (!result.state.items[ball]) ball=Object.keys(ballNames).find(key=>key!=='masterBall' && result.state.items[key]>0) ?? null;
  clearTimeout(dueTimer);
  const now=Date.now(), midnight=new Date(now).setHours(24,0,0,0);
  const nextHour=new Date(now).setMinutes(60,0,0);
  const next=[midnight,result.state.environment && nextHour,result.state.encounter?.expiresAt,result.state.cooldownUntil,
    result.state.bugBoostUntil,...(result.state.environment?.boosts ?? []).map(boost=>boost.until)].filter(time=>time>now);
  dueTimer=setTimeout(queueRefresh,Math.min(...next)-now+30);
  renderPage();
  if(previous) for(const p of Object.values(result.state.box)) {
    if(previous.state.box[p.uid]?.encrypted && !p.encrypted) {
      for (const card of document.querySelectorAll('.member[data-uid="'+CSS.escape(p.uid)+'"]')) card.classList.add('file-restored');
      if (result.state.buddy===p.uid) ($('buddy-art') ?? $('buddy-idle-art'))?.classList.add('file-restored');
    }
  }
  if (previous && page==='home' && !id && !document.hidden && !$('detail').open) {
    const latest=journalRows(previous.state.journal)[0], rows=journalRows(result.state.journal);
    const boundary=rows.findIndex(row=>row.key===latest?.key);
    // A restored older save can reintroduce rows that had fallen out of the visible ten.
    const incoming=boundary>=0 ? rows.slice(0,boundary) : rows.filter(row=>!latest || row.at>latest.at);
    const added=incoming.filter(row=>!seenJournal.has(row.key));
    if (added.length) $('journal-announcement').textContent=added.reverse().map(row=>row.text).join('. ');
  }
  const evolved=presentEvolution(previous,result);
  const priorToast=toastRevision;
  presentEvent(previous,result,fromAction);
  presentFieldEvents(previous?.state,result.state);
  if (previous) {
    const earned=new Set(previous.state.achievements.filter(a=>a.unlockedAt!==null).map(a=>a.id));
    const fresh=result.state.achievements.filter(a=>a.unlockedAt!==null && !earned.has(a.id));
    if (fresh.length) fieldToast('achievement','업적 달성 · '+fresh[0].name,
      (fresh.length===1 ? '새 칭호 · '+fresh[0].title : '칭호 '+fresh.length+'개를 얻었어요.')+' · 업적에서 보상 받기를 눌러 주세요.',fresh[0].tier);
  }
  if (!evolved && (fromAction || newSpecies || lostEntries) && !pendingClaim && priorToast===toastRevision &&
      !(modal?.guide==='first-stone' && last?.kind==='isekai.stone') &&
      (page!=='home' || !last || last.kind==='ransom' || $('detail').open)) {
    const reordered=partyMove && fromAction && last?.kind==='party' && partyMove.uids.every((uid,i)=>result.state.party[i]===uid);
    showNotice(reordered ? partyMove.message : last?.message ?? '진행을 저장했어요.');
  }
}

async function refresh() {
  if (pendingAction) return;
  const seq=++snapshotSeq;
  try {
    const next=await request('game.get');
    if (seq!==snapshotSeq || pendingAction) return;
    const prior=game?.battle, battle=next.battle;
    if (!battlePlayback && prior && prior.id===battle?.id && battle.seq===prior.seq+1 && battle.active===prior.active &&
        battle.ally.level>prior.ally.level && battle.ally.battleForm!==prior.ally.battleForm) {
      // Coding EXP can change the active form between two battle actions.
      prepareBattlePlayback({type:'growth'},prior,{...next,battleEvents:[{kind:'form',side:'ally',incoming:battle.ally,line:battle.lastLine}]});
    }
    const roll=next.lastThrow;
    if (roll && roll.source!=='panel' && roll.id!==game?.lastThrow?.id && roll.encounterId===game?.state.encounter?.id &&
        page==='home' && !document.hidden && !$('detail').open && document.querySelector('.catch-button')) {
      pendingAction=true; freezeTiming=true; lastTiming=roll.timing; ball=roll.ball;
      try {
        homeView();
        const finish=beginCapture(roll);
        await finish?.(roll.result);
      } finally {
        cancelCapture?.(); pendingThrow=null; pendingAction=false; freezeTiming=false;
        queueRefresh();
      }
    }
    setSnapshot(next);
  } catch {
    if (seq===snapshotSeq && !game) replace('home-start','<div class="card stack"><h2>모험 기록을 열 수 없어요</h2><p>Orca 플러그인 연결과 저장 상태를 확인해 주세요.</p>'+
      btn('다시 불러오기','refresh')+nav('저장 상태 보기','sync')+'</div>');
  }
}
function queueRefresh() {
  // Coalesce rapid tool posts without postponing a read indefinitely.
  if (refreshTimer) return;
  refreshTimer=setTimeout(()=>{ refreshTimer=0; if (!pendingAction) void refresh(); },150);
}
function clockText(until) {
  const seconds=Math.max(0,Math.ceil((until-Date.now())/1000));
  return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}
function updateClock() {
  updateMultiplayerClocks();
  if (game?.state.ambush) for (const clock of document.querySelectorAll('[data-ambush-clock]'))
    clock.textContent=clockText(game.state.ambush.expiresAt)+' 남음';
  if (page!=='home' || !game) return;
  const wild=game.state.encounter;
  if (wild && $('wild-countdown')) {
    const scene=$('wild-countdown').closest('.wild'), envPeriod=game.state.environment?.timeOfDay;
    const period=Object.hasOwn(periodNames,envPeriod) ? envPeriod : dayPeriod();
    if (scene.dataset.period!==period) {
      scene.dataset.period=period;
      scene.querySelector('.period-name').textContent=periodNames[period];
    }
    $('wild-countdown').textContent=clockText(wild.expiresAt)+' 남음';
    if (Date.now()>=wild.expiresAt) document.querySelector('[data-action="throw"]').disabled=true;
  }
  if ($('cooldown')) $('cooldown').textContent=clockText(game.state.cooldownUntil);
}
function stopRing() { cancelAnimationFrame(animation); animation=0; }
function animateRing() {
  const ring=$('timing-ring'), live=$('live-timing'), exact=$('live-chance');
  if (!ring || !live) return;
  if (!ball) { ring.hidden=true; return; }
  if (ball==='masterBall') {
    lastTiming=1; ring.hidden=true;
    live.textContent='1.00배 · 확정';
    exact.textContent=percent(game.capture[ball]);
    return;
  }
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function frame(now) {
    const phase=Math.max(0,now-ringStart)%2400/2400;
    if (!freezeTiming) lastTiming=1+Math.round(phase*50)/100;
    ring.hidden=reduced;
    if (!reduced) ring.style.transform='scale('+(1-(lastTiming-1)*0.56)+')';
    const chance=game.captureByTiming?.[ball]?.[Math.round((lastTiming-1)*100)] ?? game.capture?.[ball];
    const chanceText=percent(chance);
    if (exact.textContent!==chanceText) exact.textContent=chanceText;
    const text=lastTiming.toFixed(2)+'배';
    if (live.textContent!==text) live.textContent=text;
    if (!freezeTiming) animation=requestAnimationFrame(frame);
  }
  frame(performance.now());
}

// Keep the live sprite and the displayed timing in place while the worker saves the throw.
function beginCapture(event) {
  pendingThrow=event;
  stopRing();
  for (const option of document.querySelectorAll('.ball-option')) option.disabled=true;
  document.querySelector('.catch-button').setAttribute('aria-disabled','true');
  $('throw-verb').textContent='던지는 중…';
  previousHtml.delete($('home-hero'));
  const stage=document.querySelector('.ring-stage');
  const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
  const bounds=stage.getBoundingClientRect();
  if (motion.matches || document.hidden || $('detail').open || bounds.bottom<=0 || bounds.top>=innerHeight) return;

  const projectile=document.createElement('span');
  projectile.className='capture-projectile';
  projectile.setAttribute('aria-hidden','true');
  projectile.innerHTML=ballIcon(event.ball);
  stage.dataset.captureBall=event.ball;
  stage.append(projectile);

  let timer=0, advance=null;
  const wait=ms=>new Promise(resolve=>{ advance=resolve; timer=setTimeout(resolve,ms); });
  const observer=new IntersectionObserver(entries=>{
    if (!entries[0].isIntersecting) cancel();
  });
  function cancel() {
    if (cancelCapture!==cancel) return;
    cancelCapture=null;
    clearTimeout(timer);
    advance?.();
    observer.disconnect();
    motion.removeEventListener('change',cancel);
    projectile.remove();
    delete stage.dataset.captureBall;
    delete stage.dataset.capturePhase;
  }
  cancelCapture=cancel;
  observer.observe(stage);
  motion.addEventListener('change',cancel);
  const approach=(async()=>{
    for (const [phase,ms] of [['throw',285],['absorb',155],['wiggle',300]]) {
      if (cancelCapture!==cancel) return;
      stage.dataset.capturePhase=phase;
      await wait(ms);
    }
  })();
  return async kind=>{
    await approach;
    if (cancelCapture!==cancel) return;
    if (kind!=='caught') projectile.append(projectile.firstElementChild.cloneNode(true));
    stage.dataset.capturePhase=kind;
    await wait(kind==='fled' ? 340 : 250);
    cancel();
  };
}

function throwOutcome(old,state) {
  const roll=state.lastResult;
  if (!old?.encounter || !Object.hasOwn(ballNames,roll?.ball) || !Number.isFinite(roll.timing) || !Number.isFinite(roll.chance)) return null;
  if (state.encounter) return state.encounter.id===old.encounter.id && state.encounter.hasThrown ? 'missed' : null;
  const caught=Object.values(state.box).some(member=>!old.box[member.uid] && member.speciesId===old.encounter.speciesId);
  return caught ? 'caught' : 'fled';
}
function captureOutcome(event,state) {
  const roll=state.lastResult;
  if (game.state.encounter?.id!==event.encounterId || roll?.ball!==event.ball || roll.timing!==event.timing) return null;
  return throwOutcome(game.state,state);
}

async function act(event) {
  if (pendingAction || !game) return;
  showNotice('');
  pendingAction=true; snapshotSeq++; freezeTiming=true;
  const isThrow=event.type==='throw';
  const isBattle=event.type.startsWith('battle.');
  const claim=event.type==='research.claim';
  const previousBattle=game.battle;
  const battleVisit=battleViewGeneration;
  const previousBoard=game.state.research;
  if (claim) pendingClaim=event.id;
  try {
    const finishCapture=isThrow ? beginCapture(event) : null;
    if (page==='home' && !isThrow) homeView();
    if (page==='shop') shopView();
    if (page==='party') renderPartyRoster();
    if (page==='trainer' && trainerSection==='achievements') achievementsView(game.state);
    if (claim) researchView(game.state.research);
    if ((['candy','item.use'].includes(event.type) || (event.type==='party' && partyMove)) && modal?.kind==='member') memberDialog(modal.uid);
    if (isBattle && page==='battle') renderBattle();
    if (event.type==='isekai.choose' && !game.state.training.guideSeen.includes('first-choice')) {
      await request('game.action',{type:'isekai.guideSeen',id:'first-choice'});
    }
    const next=await request('game.action',event);
    const outcome=isThrow && captureOutcome(event,next.state);
    if (outcome) await finishCapture?.(outcome);
    if (isThrow) cancelCapture?.();
    else if (!isBattle && !['candy','item.use','isekai.send'].includes(event.type)) closeModal();
    const throwFocused=isThrow && document.activeElement?.dataset.action==='throw';
    if ((isBattle || next.battleEvents?.some(e=>e.kind==='form')) && battleVisit===battleViewGeneration)
      prepareBattlePlayback(event,previousBattle,next);
    pendingThrow=null; pendingAction=false; setSnapshot(next,!isBattle && !event.type.startsWith('catch.') && !['title.select','isekai.guideSeen','isekai.send'].includes(event.type));
    if (event.type==='title.select') showNotice(next.state.selectedTitleId!==event.id ? '달성한 업적의 칭호를 골라 주세요.' :
      event.id ? '칭호를 선택했어요.' : '칭호를 해제했어요.');
    if (isBattle && page==='battle') {
      showNotice(event.type==='battle.start' && !next.battle ? '도전 조건이나 파티가 바뀌었어요. 상대와 팀을 다시 확인해 주세요.' : '');
      if (event.type!=='battle.act') $('battle').focus({preventScroll:true});
    }
    if (claim) {
      const research=next.state.research;
      const received=event.id==='bonus' ? research?.bonus : research?.tasks?.find(task=>task.id===event.id);
      const prior=event.id==='bonus' ? previousBoard?.bonus : previousBoard?.tasks?.find(task=>task.id===event.id);
      if (research?.date===previousBoard?.date && prior && !prior.claimed && received?.claimed)
        fieldToast(event.id==='bonus' ? 'bonus' : 'research','보상을 받았어요!',rewardText(received.reward));
      else showNotice(next.state.lastResult?.message ?? '현재 리서치 진행을 확인해 주세요.');
    }
    if (throwFocused && document.activeElement===document.body) {
      document.querySelector('#home [data-action="buddy-detail"], #home .catch-button:enabled, #home .catch-card [data-nav="shop"]')?.focus({preventScroll:true});
    }
    if (isThrow && next.state.lastResult && !outcome) {
      showNotice(ballNames[event.ball]+' · '+next.state.lastResult.message);
    }
    return next;
  } catch { showNotice('동작을 완료하지 못했어요. 현재 기록을 다시 확인해 주세요.'); }
  finally {
    if (isThrow) cancelCapture?.();
    pendingClaim=null; pendingThrow=null; pendingAction=false; freezeTiming=false; renderPage(); queueRefresh();
    if (claim && page==='home' && document.activeElement===document.body) {
      const target=$('research').querySelector('[data-id="'+CSS.escape(event.id)+'"]') ?? $('research').querySelector('.claim-button');
      (target ?? $('research')).focus({preventScroll:true});
    }
  }
}

let syncSeq=0;
async function refreshSync() {
  const seq=++syncSeq;
  try {
    const result=await request('sync.status');
    if (seq!==syncSeq) return;
    sync=result;
    renderStatus();
    if (page==='party') renderPartyRoster();
  } catch {
    if (page==='trainer' && trainerSection==='sync' && seq===syncSeq) showNotice('저장 상태를 불러오지 못했어요. 상태 새로고침을 눌러 주세요.');
  }
}
async function syncAction(action,input) {
  if (pendingSync) return;
  pendingSync=true; syncSeq++; renderStatus();
  try {
    sync=await request(action,input);
    showNotice('');
    closeModal();
    await refresh();
    if (action==='sync.reclaim' && sync?.conflict) navigate('sync');
    if (action==='sync.reclaim' || action==='sync.resolve') await refreshMultiplayer(true);
  } catch {
    closeModal();
    showNotice('저장 요청을 완료하지 못했어요. 최신 저장 상태를 확인하고 다시 시도해 주세요.');
    await refreshSync();
  } finally { pendingSync=false; renderStatus(); }
}
function selectConflict(choice,index) {
  const c=sync?.conflict;
  if (!c || (choice==='local' && !c.localAvailable) || (choice==='cloud' && !c.heads[index])) return;
  const head=choice==='cloud' ? c.heads[index] : null;
  const selection=head ? {token:c.token,choice:'cloud',head:head.id} : {token:c.token,choice:'local'};
  confirmModal('이 저장본으로 이어갈까요?',(head ? head.label : '이 PC의 진행')+' 기록을 이 PC와 클라우드에 적용해요.',
    'confirm-resolve','','이 기록 사용',{kind:'conflict',selection});
}
document.addEventListener('keydown',event=>{
  if (event.key==='Tab' && ['feature-guide','training-guide','guide-library'].includes(modal?.kind)) {
    const actions=$('detail').querySelectorAll('.dialog-top button, #dialog-content button:enabled');
    const first=actions[0], last=actions[actions.length-1];
    if (document.activeElement===(event.shiftKey ? first : last)) {
      event.preventDefault(); (event.shiftKey ? last : first).focus();
    }
  }
  if (event.repeat && (event.key==='Enter' || event.key===' ') && event.target.closest?.('.catch-button, .shop-buy, .item-use button, [data-action="title-select"]')) event.preventDefault();
});
document.addEventListener('change',event=>{
  if (!game?.state.settings?.autoCatch || pendingAction || !['auto-rare','auto-limit'].includes(event.target.id)) return;
  void act({type:'catch.settings',settings:{...game.state.settings.autoCatch,
    preferRare:$('auto-rare').checked,maxThrows:Number($('auto-limit').value)}});
});
document.addEventListener('click',event => {
  const button=event.target.closest?.('button');
  if (!button || button.disabled) return;
  const {action,nav:target,id,uid,choice,index}=button.dataset;
  if (target) {
    if ($('event-toast').contains(button)) { closeModal(); dismissToast(); }
    navigate(target);
    return;
  }
  if (action?.startsWith('mp-')) { void handleMultiplayer(button); return; }
  if (action?.startsWith('battle-')) { handleBattleButton(button); return; }
  if (action?.startsWith('training-')) { void trainingAction(button); return; }
  const state=game?.state;
  switch (action) {
    case 'title-category':
      achievementCategory=button.dataset.category;
      achievementsView(state);
      break;
    case 'achievement-claim':
    case 'achievement-claim-all':
      if (!pendingAction && !sync?.progressPaused && button.getAttribute('aria-disabled')!=='true')
        void act(action==='achievement-claim' ? {type:'achievement.claim',id} : {type:'achievement.claimAll'});
      break;
    case 'title-select':
    case 'title-clear':
      if (!pendingAction && !sync?.progressPaused && button.getAttribute('aria-disabled')!=='true')
        void act({type:'title.select',id:action==='title-clear' || id===state.selectedTitleId ? null : id});
      break;
    case 'guide-open': showFeatureGuide(id); break;
    case 'guide-page': if (modal?.kind==='feature-guide') showFeatureGuide(modal.id,Number(index),modal.automatic); break;
    case 'guide-finish':
      if (modal?.kind==='feature-guide') {
        if (modal.automatic && modal.id==='welcome' && page==='home') guidedVisit=false;
        closeModal();
      }
      break;
    case 'guide-library': guideLibrary(); break;
    case 'guide-training': closeModal(); navigate('training'); break;
    case 'auto-toggle':
      if (state?.settings?.autoCatch && !pendingAction) void act({type:'catch.settings',settings:{...state.settings.autoCatch,enabled:!state.settings.autoCatch.enabled}});
      break;
    case 'weekly-open':
      closeModal();
      navigate('report');
      if (!$('report-previous').hidden) {
        $('report-previous').open=true;
        $('report-previous').querySelector('summary').focus();
      }
      dismissToast();
      break;
    case 'close': dismissDetail(); break;
    case 'refresh': void refresh(); break;
    case 'weather-mode': chooseWeather(button.dataset.mode); break;
    case 'city-retry': searchCities(); break;
    case 'city-select': if (cities[Number(index)]) void setWeather('real',cities[Number(index)]); break;
    case 'research-claim': {
      const research=state?.research;
      const task=id==='bonus' ? research?.bonus : research?.tasks?.find(task=>task.id===id);
      if (task && !task.claimed && (id==='bonus' ? task.available : task.done)) void act({type:'research.claim',id});
      break;
    }
    case 'starter': {
      const name=({1:'이상해씨',4:'파이리',7:'꼬부기'})[id];
      confirmModal('첫 파트너 선택',name+'와 함께 모험을 시작할까요? 첫 파트너는 한 번 선택할 수 있어요.',
        'confirm-starter',attr('id',id),'함께 시작',{kind:'starter'}); break;
    }
    case 'confirm-starter': void act({type:'starter',speciesId:Number(id)}); break;
    case 'buy': {
      const product=button.dataset.product, key=product ?? button.dataset.ball, seq=Number(button.dataset.seq);
      const offer=product===game.shop.product?.id ? game.shop.product : game.shop.consumables?.find(item=>item.id===product);
      const price=product ? offer?.price : game.shop.prices[key];
      if (page!=='shop' || pendingAction || sync?.progressPaused || offer?.remainingToday===0 || event.detail>1 || !state?.buddy ||
          !Number.isFinite(price) || seq!==game.shop.purchaseSeq || game.shop.balance<price) break;
      if (event.detail && lastPointerBuy?.key===key && event.timeStamp-lastPointerBuy.at<400) break;
      if (event.detail) lastPointerBuy={key,at:event.timeStamp};
      void act({type:'buy',...(product ? {product} : {ball:key}),expectedPurchaseSeq:seq});
      break;
    }
    case 'ball':
      if (!pendingAction && state?.items[button.dataset.ball]>0) {
        ball=button.dataset.ball; lastPointerThrow=-Infinity;
        if (state.settings?.autoCatch?.enabled && state.autoCatchStatus!=='manual' && state.autoCatchStatus!=='held')
          void act({type:'catch.manual',encounterId:state.encounter.id});
        else renderPage();
      }
      break;
    case 'throw':
      if (pendingAction || event.detail>1 || !ball || !state?.items[ball] || page!=='home' || document.hidden || $('detail').open) break;
      if (state.encounter && state.encounter.expiresAt>Date.now()) {
        // A fast reduced-motion retry can replace the button between the two clicks of a double-click.
        if (event.detail && event.timeStamp-lastPointerThrow<400) break;
        if (event.detail) lastPointerThrow=event.timeStamp;
        void act({type:'throw',encounterId:state.encounter.id,ball,timing:lastTiming,expectedThrows:state.encounter.throws});
      }
      else { showNotice('만남이 끝났어요. 기록을 새로 불러올게요.'); queueRefresh(); }
      break;
    case 'buddy-detail':
      navigate('party');
      document.querySelector('#party button[data-uid="'+CSS.escape(uid)+'"]')?.focus();
      memberDialog(uid); break;
    case 'member': memberDialog(uid); break;
    case 'journal-more': journalExpanded=!journalExpanded; renderFieldNotes(state); break;
    case 'candy': void act({type:'candy',uid,expectedCount:Number(button.dataset.count)}); break;
    case 'item-pick': case 'cap-stat': case 'item-confirm': case 'item-cancel': void itemAction(button); break;
    case 'add': if (state && !state.party.includes(uid) && state.party.length<6) void act({type:'party',uids:[...state.party,uid]}); break;
    case 'remove': if (state?.party.includes(uid) && state.party.length>1) void act({type:'party',uids:state.party.filter(key=>key!==uid)}); break;
    case 'party-earlier': case 'party-later': {
      movePartyMember(uid,state.party.indexOf(uid)+(action==='party-earlier' ? -1 : 1));
      break;
    }
    case 'buddy': if (state?.box[uid]) void act({type:'buddy',uid}); break;
    case 'evolve-preview': if (state?.box[uid]) confirmModal('진화할까요?',shinyName(memberName(state.box[uid]),state.box[uid].shiny)+' → '+shinyName((game.evolutionChoices[uid] ?? []).find(r=>r.to===Number(id) && r.toForm===button.dataset.form)?.name ?? sName(Number(id)),state.box[uid].shiny),
      'evolve',attr('uid',uid)+attr('id',id)+(button.dataset.form ? attr('form',button.dataset.form) : ''),'진화하기',{kind:'evolve'}); break;
    case 'evolve': void act({type:'evolve',uid,to:Number(id),...(button.dataset.form && {toForm:button.dataset.form})}); break;
    case 'dex-detail':
      showModal(button.querySelector('strong')?.textContent ?? '???','<p>도감 정보를 불러오는 중…</p>',{kind:'dex',id:Number(id),form:button.dataset.form});
      if (button.classList.contains('dex-evolution-node')) {
        $('detail').querySelector('[data-action="close"]').focus();
        $('detail').scrollTop=0;
      }
      void freshDetail(Number(id)); break;
    case 'generation':
      $('gen-filter').value=$('gen-filter').value===button.dataset.gen ? '0' : button.dataset.gen;
      filterChanged(); break;
    case 'dex-prev': case 'dex-next': dexOffset=Math.max(0,dexOffset+(action==='dex-next' ? pageSize : -pageSize)); void loadDex(); break;
    case 'dex-retry': void loadDex(); break;
    case 'box-prev': case 'box-next': boxOffset+=action==='box-next' ? boxSize : -boxSize; renderBoxPage(); break;
    case 'sync-status': void refreshSync(); break;
    case 'sync-reclaim': void syncAction('sync.reclaim'); break;
    case 'sync-now': void syncAction('sync.now'); break;
    case 'import-drive': void syncAction('sync.importDrive',sync?.driveImport); break;
    case 'skip-drive': confirmModal('Drive 백업 가져오기를 건너뛸까요?','이 PC에서 Drive 연결을 해제해요. 기존 Drive 백업은 보관돼요.',
      'confirm-skip-drive','','가져오지 않기',{kind:'skip-drive',offer:sync?.driveImport}); break;
    case 'confirm-skip-drive': if (modal?.kind==='skip-drive') void syncAction('sync.skipDrive',modal.offer); break;
    case 'resolve': selectConflict(choice,Number(index)); break;
    case 'confirm-resolve': if (modal?.kind==='conflict') void syncAction('sync.resolve',modal.selection); break;
  }
});
function filterChanged() {
  if (game) generationProgress();
  dexOffset=0; dexSeq++; clearTimeout(searchTimer);
  searchTimer=setTimeout(loadDex,130);
}
$('query').addEventListener('input',filterChanged);
$('city-query').addEventListener('input',searchCities);
$('type-filter').innerHTML='<option value="">모든 타입</option>'+Object.entries(typeNames).map(([key,name])=>'<option value="'+key+'">'+name+'</option>').join('');
$('gen-filter').innerHTML='<option value="0">모든 세대</option>'+Array.from({length:9},(_,i)=>'<option value="'+(i+1)+'">'+(i+1)+'세대</option>').join('');
for (const id of ['type-filter','gen-filter']) $(id).addEventListener('change',filterChanged);
document.querySelector('.tabs').addEventListener('keydown',event=>{
  if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
  const tabs=[...document.querySelectorAll('.tabs button')], index=tabs.indexOf(document.activeElement);
  if (index<0) return;
  const next=event.key==='Home' ? 0 : event.key==='End' ? tabs.length-1 : (index+(event.key==='ArrowLeft' ? -1 : 1)+tabs.length)%tabs.length;
  event.preventDefault(); tabs[next].focus(); navigate(tabs[next].dataset.nav);
});
buddyMotion.addEventListener('change',()=>{
  for (const slot of document.querySelectorAll('.encrypted-art[data-ready]')) { delete slot.dataset.ready;delete slot.dataset.loading; }
  paintEncrypted();
  if (buddyArtwork && !game?.state.box[game.state.buddy]?.encrypted && $('buddy-art')) void showBuddyBattle(buddyArtwork);
  if (battlePlayback && battlePlayback.reduced!==buddyMotion.matches) { stopBattlePlayback(); renderPage(); }
  // Re-select the new source under Orca's data-only image policy. Chromium may keep
  // the previous decoded image when a media change blocks the replacement URL.
  for (const picture of document.querySelectorAll('picture:has(source[data-battle-back]):has(source[srcset^="data:"])')) {
    picture.replaceWith(picture.cloneNode(true));
  }
});
document.addEventListener('visibilitychange',()=>{
  if (!document.hidden && battlePanelVisible) queueRefresh();
  updateBattlePanelVisibility();
  if (document.hidden && page==='training') stopTraining();
  if (document.hidden) { cancelCapture?.(); stopRing(); clearEvolutionScene(); } else renderPage();
});
window.addEventListener('pagehide',()=>{ battlePageAway=true; updateBattlePanelVisibility(); });
window.addEventListener('pageshow',()=>{ battlePageAway=false; updateBattlePanelVisibility(); });
// A host can hide a mounted iframe without changing the document's visibility state.
new IntersectionObserver(([entry])=>{
  battleFrameVisible=entry.isIntersecting;
  updateBattlePanelVisibility();
}).observe(document.documentElement);
document.documentElement.lang='ko';
window.orca?.plugin?.on('game.changed',()=>{ queueRefresh(); refreshMultiplayer(); });
setInterval(updateClock,500);
void loadJournalReadState();
updateBattlePanelVisibility();
if (!battlePanelVisible) void refresh();
refreshMultiplayer();
