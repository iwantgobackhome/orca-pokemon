'use strict';

const mpRules={free:'자유',fifty:'Lv.50 맞춤'};
const mpResults={win:'승리',lose:'패배',draw:'무승부'};
const mpReasons={ko:'상대 팀 전멸',forfeit:'기권',timeout:'시간 초과',disconnect:'연결 종료',time:'제한 시간 종료'};
const mpLineNames={greeting:'인사',victory:'승리',defeat:'패배'};
const mpOffline='인터넷 연결 후 멀티플레이를 이용해 주세요.';
const mpUnknown='알 수 없는 트레이너';
const hallTabs={friends:'친구',today:'오늘의 도전자',ranking:'랭킹',recent:'최근'};
const hallToday=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
const hallEmpty={friends:'아직 등록된 친구 파티가 없어요.',today:'오늘은 도전할 파티가 아직 없어요.',
  ranking:'방어 5회 이상인 파티가 아직 없어요.',recent:'최근 등록된 우승 파티가 없어요.'};
function multiplayerState() {
  return {account:null, profile:undefined, friends:[], incoming:[], online:[], invites:[], battles:new Map(), trades:new Map(),
    section:'friends', battleId:null, tradeId:null, waitingRoom:null, picks:[], peers:new Map(), loadingPeers:new Set(), directoryError:'', statusError:'', lastProblem:'',
    hallTab:'friends',hallPages:{}, viewedTrades:new Map(),
    hallNotices:[], hallNoticeRead:false, dismissed:new Set(), busy:false, editing:null};
}
let mp=multiplayerState(), mpRefreshJob=null, mpRefreshAgain=false, mpDirectoryDue=false;
const mpHere=()=>!$('multiplayer').hidden;
const mpButton=(label,action,attrs='',css='',off=false)=>btn(label,'mp-'+action,attrs,css,off);
const mpClock=(deadline,label)=>deadline ? '<span class="counter mp-clock"'+attr('deadline',deadline)+'>'+escapeHtml(label)+' <b></b></span>' : '';
const mpProblem=error=>/[가-힣]/u.test(error?.message) ? error.message : '요청을 마치지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요.';
const mpIsOffline=()=>sync?.offline || mp.account?.error?.code==='OFFLINE';
const mpUnavailable=()=>!!(mpIsOffline() || sync?.progressPaused || mp.account?.replaced);
const mpName=(id,name)=>mp.peers.get(id)?.name || name || mpUnknown;
function roomLink(kind,id,name,title,tier,label) {
  return '<button type="button"'+attr('action','mp-room')+attr('kind',kind)+attr('room',id)+'>'+
    escapeHtml(name)+trainerTitle(title,tier)+' · '+label+'</button>';
}
function rememberPeer(state,uid,name,look,title,tier) {
  if (!uid) return;
  const prior=state.peers.get(uid);
  state.peers.set(uid,{name:name || prior?.name || mpUnknown,look:look===undefined ? prior?.look : look,
    title:title===undefined ? prior?.title : title,titleTier:title===undefined ? prior?.titleTier : tier});
}
function peerLabel(uid,label=mpName(uid),status='') {
  const look=mp.peers.get(uid)?.look;
  const image=look ? portrait({mode:'friend',look,className:trainerJobs.get(look.job)}) : '';
  const peer=mp.peers.get(uid);
  return '<span class="mp-trainer">'+image+'<span class="mp-identity"><span><span>'+escapeHtml(label)+'</span>'+trainerTitle(peer?.title,peer?.titleTier)+'</span>'+status+'</span></span>';
}
const mpPresence=(label,online)=>'<small class="mp-presence"'+attr('online',online)+'>'+label+'</small>';
const mpHint=label=>' aria-label="'+escapeHtml(label)+'" title="'+escapeHtml(label)+'"';
// An invitation can arrive on any tab, before the friend directory has been opened.
function loadRoomProfiles(state) {
  if (state.directoryJob || mpUnavailable()) return;
  const ids=new Set(state.invites.map(i=>i.from===state.account.uid ? i.to : i.from));
  const trade=mpHere() && state.section==='trade' && state.trades.get(state.tradeId);
  if (trade?.peer) ids.add(trade.peer.uid);
  for (const uid of ids) {
    if (state.peers.get(uid)?.look!==undefined || state.loadingPeers.has(uid)) continue;
    state.loadingPeers.add(uid);
    void request('profile.get',{uid}).then(profile=>{
      rememberPeer(state,uid,profile?.name,profile?.look ?? null,profile?.title ?? null,profile?.titleTier);
      if (mp===state) {
        renderInvites();
        if (mpHere()) renderMultiplayer();
      }
    }).catch(()=>{
      // Keep the relay's name if this optional portrait read failed.
      rememberPeer(state,uid,undefined,null);
    }).finally(()=>state.loadingPeers.delete(uid));
  }
}
const mpSpecies=id=>game?.boxSpecies?.[id]?.name ?? sName(id);
function renderPcBanner() {
  const displaced=sync?.status==='displaced' || mp.account?.replaced;
  const node=$('pc-banner');
  node.hidden=!displaced;
  if (!displaced) return;
  const inPicker=page==='trainer' && trainerSection==='sync';
  const reclaim=sync?.canReclaim || mp.account?.replaced && !sync?.conflict;
  const control=inPicker && sync?.canReclaim ? '' : reclaim ? btn('이 PC에서 계속','sync-reclaim','','',pendingSync) :
    sync?.conflict && !inPicker ? nav('저장본 선택','sync') : '';
  replace('pc-banner','<div><strong>다른 PC에서 플레이 중</strong>'+
    (mp.account?.replaced ? '<p>이 기기의 연결이 종료됐어요.</p>' : '')+'</div>'+control);
}
function updateMultiplayerClocks() {
  const arena=page==='battle' && $('arena-hall');
  if (arena && arena.dataset.day!==hallToday()) renderArenaHall();
  for (const clock of document.querySelectorAll('.mp-clock[data-deadline]')) {
    const deadline=Number(clock.dataset.deadline), left=Math.ceil((deadline-Date.now())/1000);
    const value=left>0 ? clockText(deadline) : '마감';
    if (clock.lastElementChild.textContent!==value) clock.lastElementChild.textContent=value;
    clock.classList.toggle('urgent',left<=10);
    if (left<=0 && clock.closest('.mp-invite')) clock.closest('.mp-invite').hidden=true;
  }
  for (const area of document.querySelectorAll('[data-mp-until]')) {
    if (Number(area.dataset.mpUntil)<=Date.now())
      for (const b of area.querySelectorAll('[data-timed], [data-action^="battle-"]:not([data-action="battle-speed"])')) b.disabled=true;
  }
}
function mpTimed(label,action,attrs='',css='',off=false) {
  return mpButton(label,action,attrs+' data-timed',css,off);
}
function refreshMultiplayer(directory=false) {
  mpDirectoryDue ||= directory;
  mpRefreshAgain=true;
  if (!mpRefreshJob) mpRefreshJob=(async()=>{
    while (mpRefreshAgain) {
      mpRefreshAgain=false;
      const readDirectory=mpDirectoryDue;
      mpDirectoryDue=false;
      try { await readMultiplayer(readDirectory); }
      catch (error) { mp.statusError=mpProblem(error); }
      renderPcBanner();
      renderInvites();
      if (game && mpHere()) renderMultiplayer();
      if (modal?.kind==='mp-peer') renderPeerProfile(modal);
      if (game && page==='battle') renderBattle();
      updateMultiplayerClocks();
    }
  })().finally(()=>{ mpRefreshJob=null; });
  return mpRefreshJob;
}
async function readMultiplayer(readDirectory) {
  const account=await request('account.status');
  if (mp.account?.uid!==account.uid) {
    if (battlePlayback?.friend) stopBattlePlayback();
    if (modal?.kind?.startsWith('mp-')) closeModal();
    mp=multiplayerState();
  }
  mp.account=account;
  mp.statusError='';
  if (!account.verified || account.replaced || mpIsOffline()) {
    mp.invites=[]; mp.online=[]; mp.battles.clear(); mp.trades.clear(); mp.battleId=null;
    if (battlePlayback?.friend) stopBattlePlayback();
    return;
  }
  loadHallNotices();
  const [invites,rooms,online]=await Promise.all([request('multiplayer.invites'),request('multiplayer.rooms'),request('friends.presence')]);
  mp.invites=invites; mp.online=online;
  for (const i of invites) if (i.fromName && !mp.peers.has(i.from)) rememberPeer(mp,i.from,i.fromName);
  const readRooms=async(kind,ids,prior)=>{
    const entries=await Promise.all(ids.map(async id=>{
      const old=prior.get(id);
      if (old?.type==='battle.end' || old?.applied || old?.status==='cancelled') return [id,old];
      return [id,await request(kind+'.current',{roomId:id})];
    }));
    return new Map(entries.filter(([,frame])=>frame));
  };
  const [battles,trades]=await Promise.all([readRooms('battle',rooms.battle,mp.battles),readRooms('trade',rooms.trade,mp.trades)]);
  // The relay can deliver the commit before this PC has received the Pokémon.
  // Read once per applied trade, including rooms restored by a later claim.
  await Promise.all([...trades.values()].filter(f=>f.applied && f.tradeId && !mp.viewedTrades.has(f.tradeId)).map(async f=>{
    const key=tradeViewKey(account.uid,f.tradeId);
    let seen=false;
    try { seen=sessionStorage.getItem(key)==='1'; } catch {}
    try { seen ||= await window.orca.storage.get(key)===true; } catch {}
    mp.viewedTrades.set(f.tradeId,seen);
  }));
  const selected=mp.battleId;
  const old=mp.battles.get(selected);
  mp.battles=battles; mp.trades=trades;
  for (const f of battles.values()) if (f.opponent?.name && !mp.peers.has(f.opponent.id))
    rememberPeer(mp,f.opponent.id,f.opponent.name,f.opponent.look,f.opponent.trainerTitle,f.opponent.titleTier);
  for (const f of trades.values()) if (f.peer?.name && !mp.peers.has(f.peer.uid)) rememberPeer(mp,f.peer.uid,f.peer.name);
  if (mp.waitingRoom?.until<Date.now()) mp.waitingRoom=null;
  if (mp.waitingRoom) {
    const {kind,id,to}=mp.waitingRoom, collection=kind==='battle' ? battles : trades;
    const arrived=id ? collection.has(id) && id : [...collection].find(([key,f])=>
      !mp.waitingRoom.known.has(key) && (f.opponent?.id ?? f.peer?.uid)===to)?.[0];
    if (arrived) { mp.waitingRoom=null; openMpRoom(kind,arrived); }
    else if (!id) {
      const invitation=invites.find(i=>i.from===account.uid && i.to===to && i.kind===kind);
      if (invitation) mp.waitingRoom.id=invitation.roomId;
    }
  }
  if (page==='battle' && mp.battleId) prepareFriendPlayback(selected===mp.battleId ? old : null,battles.get(mp.battleId));
  const problem=account.error;
  const key=JSON.stringify(problem);
  if (problem && key!==mp.lastProblem) {
    const messages={protocol_mismatch:'멀티플레이 버전이 맞지 않아요. 플러그인과 릴레이를 업데이트한 뒤 다시 연결해 주세요.',
      invalid_seq:'이미 지나간 턴이에요.',illegal_move:'지금은 그 기술을 쓸 수 없어요.',
      invalid_offer:'제시할 포켓몬을 다시 골라 주세요.',stale_offer:'교환 제안이 바뀌었어요. 다시 확인해 주세요.',
      reconnect_expired:'재접속 유예 시간이 지났어요.',POKEMON_UNAVAILABLE:'교환할 포켓몬을 확인한 뒤 다시 받아 주세요.'};
    showNotice(messages[problem.code] ?? '멀티플레이 요청을 처리하지 못했어요. 연결과 현재 상태를 확인해 주세요.');
  }
  mp.lastProblem=key;
  if ((mpHere() || page==='trainer') && (readDirectory || mp.profile===undefined && !mp.directoryError && !mp.directoryJob))
    loadFriendDirectory(mp,mpHere());
  loadRoomProfiles(mp);
  if (mpHere() && mp.section==='trade') {
    const f=trades.get(mp.tradeId);
    if (f) await Promise.all([...new Set([f.offers.ally?.speciesId,f.offers.foe?.speciesId,...f.evolutionOptions])]
      .filter(Boolean).map(id=>loadSpecies(id).catch(()=>null)));
  }
}
// Firestore reads can outlast a turn. Lobby and Room updates keep flowing while the list loads.
function loadFriendDirectory(state,withFriends=true) {
  const load=(async()=>{
    try {
      const profile=await request('profile.get');
      const [friends,incoming]=profile && withFriends ? await Promise.all([request('friends.list'),request('friends.incoming')]) : [state.friends,state.incoming];
      if (state.directoryJob===load) {
        Object.assign(state,{profile,friends,incoming,directoryError:''});
        if (withFriends && profile) state.friendsLoaded=true;
        for (const f of friends) rememberPeer(state,f.uid,f.name,f.look,f.title ?? null,f.titleTier);
        for (const r of incoming) rememberPeer(state,r.from,r.name,r.look,r.title ?? null,r.titleTier);
      }
    } catch (error) { if (state.directoryJob===load) state.directoryError=mpProblem(error); }
    finally {
      if (state.directoryJob===load) {
        state.directoryJob=null;
        if (mp===state) {
          loadRoomProfiles(state);
          renderInvites();
          if (mpHere()) renderMultiplayer();
          if (page==='trainer' && game) trainerView();
        }
      }
    }
  })();
  state.directoryJob=load;
}
function renderInvites() {
  const cards=(mpUnavailable() ? [] : mp.invites).map(i=>{
    const incoming=i.to===mp.account.uid, battle=i.kind==='battle';
    const peer=incoming ? i.from : i.to;
    const who=peerLabel(peer,mpName(peer,incoming ? i.fromName : undefined));
    const attrs=attr('room',i.roomId)+attr('kind',i.kind);
    return `<article class="mp-banner mp-invite"><div class="section-head"><h3>${battle ? '친구 대전' : '포켓몬 교환'} 신청</h3>${mpClock(i.deadline,'남은 시간')}</div>
      <div class="row-between">${who}${battle ? badge('3 대 3 · '+mpRules[i.rules.levelRule]) : ''}</div>
      ${incoming ? '<div class="mp-actions">'+mpButton('수락','answer',attrs+attr('accept','yes'),'primary')+mpButton('거절','answer',attrs)+'</div>' : '<p class="minor">수락 대기 중</p>'}</article>`;
  });
  if (mp.account?.verified && !mpUnavailable() && mp.hallNotices.length) {
    const rows=mp.hallNotices, wins=rows.filter(r=>r.defended).length;
    cards.push('<article class="mp-banner hall-notice"><div class="section-head"><h3>전당 방어 기록</h3>'+
      mpButton('확인','hall-seen',attr('seq',rows.at(-1).seq))+'</div><strong>새 도전 '+rows.length+'건 · '+wins+'승 '+(rows.length-wins)+'패</strong>'+
      '<ul>'+rows.map(r=>'<li>'+escapeHtml(r.name)+' · 방어 '+(r.defended ? '승리' : '패배')+'</li>').join('')+'</ul></article>');
  }
  replace('mp-invites',cards.join(''));
}
function accountView() {
  const a=mp.account;
  if (!a) return '<div class="mp-banner" role="status">'+escapeHtml(mp.statusError || '계정 확인 중…')+' '+mpButton('새로고침','refresh')+'</div>';
  if (!a.uid) return `<form class="card mp-form" id="mp-login">
    <h3 class="mp-login-heading">${ballIcon('ball')}트레이너 계정</h3><label>이메일<input name="email" type="email" autocomplete="username" required maxlength="320"></label>
    <label>비밀번호<input name="password" type="password" autocomplete="current-password" required></label>
    <button class="primary" type="submit" value="signIn">로그인</button><button class="text-button" type="submit" value="signUp">가입하기</button></form>`;
  if (!a.verified) return '<div class="card stack mp-verification"><div class="section-head"><h3>이메일 인증</h3>'+mpButton('로그아웃','signout','','text-button')+
    '</div><p class="minor">가입 메일의 인증 링크를 열어 주세요.</p><div class="mp-actions">'+
    mpButton('인증했어요','verified','','primary')+mpButton('메일 다시 보내기','verify')+'</div></div>';
  const state=mpIsOffline() ? '오프라인' : a.replaced ? '다른 PC에서 접속 중' : a.online ? '온라인' : '서버 연결 끊김';
  const look=mp.profile?.look;
  const title=game?.state.title===undefined ? mp.profile?.title : game.state.title;
  return '<div class="mp-account-bar">'+(look ? portrait({mode:'friend',look,className:trainerJobs.get(look.job)}) : '')+
    '<div class="mp-identity"><strong>'+escapeHtml(mp.profile?.name ?? '트레이너 계정')+'</strong>'+trainerTitle(title,game?.state.titleTier)+
    mpPresence(state,a.online&&!mpUnavailable())+'</div><div class="mp-account-actions">'+
    (!a.online && mp.profile && !mpUnavailable() ? mpButton('다시 연결','connect') : '')+mpButton('로그아웃','signout','','text-button')+'</div></div>';
}
function renderMultiplayer() {
  const hallFocus=document.activeElement?.dataset.hallTab;
  const hallScroll=$('hall-tabs')?.scrollLeft;
  const codeInput=$('mp-add')?.elements.code;
  const codeFocus=codeInput && document.activeElement===codeInput;
  replace('mp-account',accountView());
  const a=mp.account, sections=mp.profile ? [['friends','친구'],['hall','명예의 전당'],['profile','내 프로필'],['trade','교환']] : [];
  replace('mp-menu',a?.verified && sections.length && !mpUnavailable() ? '<div class="trainer-links mp-menu" role="group" aria-label="멀티플레이 메뉴">'+sections.map(([key,name])=>
    mpButton(name,'section',attr('section',key)+' aria-pressed="'+(mp.section===key)+'"')).join('')+'</div>' : '');
  const offlineBanner='<p class="mp-banner mp-warning" role="status">'+mpOffline+'</p>';
  let content=!a?.verified && mpIsOffline() ? offlineBanner : '';
  if (a?.verified) {
    if (mp.statusError || mp.directoryError) content='<div class="mp-banner mp-warning" role="status">'+escapeHtml(mp.statusError || mp.directoryError)+' '+mpButton('다시 시도','refresh')+'</div>';
    if (mpUnavailable()) {
      if (mpIsOffline()) content+=offlineBanner;
      else if (!a.replaced && sync?.status!=='displaced') content+='<div class="mp-banner mp-warning">이어갈 기록을 확인해 주세요.'+nav(sync?.conflict ? '저장본 선택' : '저장 상태','sync')+'</div>';
    } else if (mp.profile===null) content+='<form class="card stack mp-form" id="mp-register"><h3>트레이너 등록</h3><label>트레이너 이름<input name="name" required placeholder="2~12자" autocomplete="nickname"></label><button class="primary">등록하기</button></form>';
    else if (mp.profile===undefined) content+=mp.directoryError ? '' : '<p class="minor">프로필을 불러오는 중…</p>';
    else content+=mp.section==='hall' ? hallView() : mp.section==='profile' ? profileView() : mp.section==='trade' ? tradeView() : friendsView();
  }
  const focusedInContent=$('mp-content').contains(document.activeElement);
  replace('mp-content',content);
  syncTradeScene(focusedInContent);
  if (hallScroll!==undefined && $('hall-tabs')) $('hall-tabs').scrollLeft=hallScroll;
  if (hallFocus && $('hall-tabs')) {
    const tab=$('hall-tab-'+mp.hallTab);
    tab.focus({preventScroll:true});
    tab.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  const newCode=$('mp-add')?.elements.code;
  if (codeInput && newCode && newCode!==codeInput) {
    newCode.value=codeInput.value;
    if (codeFocus) { newCode.focus({preventScroll:true}); newCode.setSelectionRange(codeInput.selectionStart,codeInput.selectionEnd); }
  }
  const offer=$('mp-offer-select');
  if (offer && mp.proposal?.room===mp.tradeId && [...offer.options].some(o=>o.value===mp.proposal.uid && !o.disabled))
    offer.value=mp.proposal.uid;
  multiplayerBusyControls();
  updateMultiplayerClocks();
}
function profileView() {
  void loadHall('own');
  const p=mp.profile, draft=mp.editing ?? p;
  const looks=[0,1,2].map(variant=>`<button type="button" class="mp-look" data-action="mp-look" data-variant="${variant}" aria-pressed="${variant===draft.look.variant}">
    ${portrait({mode:'friend',look:{job:draft.look.job,variant},className:trainerJobs.get(draft.look.job)})}<small>의상 ${variant+1}</small></button>`).join('');
  const lines=Object.entries(mpLineNames).map(([key,label])=>`<label><span>${label} 대사 <small data-count="${key}">${[...draft.lines[key]].length}/30</small></span>
    <input name="${key}" required value="${escapeHtml(draft.lines[key])}"></label>`).join('');
  return `<form class="card mp-form" id="mp-profile"><h3>트레이너 프로필</h3>
    <div class="mp-code-line row-between"><div><small>친구 코드</small><strong class="mp-code">${escapeHtml(p.friendCode)}</strong></div>${mpButton('복사','copy')}</div>
    <div class="mp-profile-fields"><label>트레이너 이름<input name="name" value="${escapeHtml(draft.name ?? p.name)}" required autocomplete="nickname"></label><label>직업<span class="mp-select"><select name="job">
    ${[...trainerJobs].map(([id,name])=>'<option value="'+id+'"'+(id===draft.look.job ? ' selected' : '')+'>'+escapeHtml(name)+'</option>').join('')}</select></span></label></div>
    <div class="mp-looks" role="group" aria-label="의상">${looks}</div><div class="mp-divider mp-lines">${lines}</div><button class="primary">프로필 저장</button></form>`+
    (mp.hallPages.own?.rows[0] ? hallCard(mp.hallPages.own.rows[0],true) : '');
}
function snapshotDraft() {
  const form=$('mp-profile');
  if (!form) return;
  mp.editing={name:form.elements.name.value,look:{job:form.elements.job.value,variant:Number(form.querySelector('[aria-pressed="true"]').dataset.variant)},
    lines:Object.fromEntries(Object.keys(mpLineNames).map(k=>[k,form.elements[k].value]))};
}
function profileButton(uid,status='') {
  const name=mpName(uid);
  return '<button type="button" class="mp-profile-link"'+attr('action','mp-peer')+attr('uid',uid)+
    ' aria-haspopup="dialog"'+mpHint(name+' 프로필 보기')+'>'+peerLabel(uid,name,status)+'</button>';
}
function friendOnline(uid) {
  return !!mp.account?.online && !mpUnavailable() && mp.online.includes(uid);
}
function friendActions(uid,compact=false) {
  const args=attr('uid',uid), name=mpName(uid), off=!friendOnline(uid);
  return mpButton('대전 신청','challenge',args+mpHint(name+' · 대전 신청'),'primary',off)+
    mpButton(compact ? '⇄' : '교환 신청','invite-trade',args+mpHint(name+' · 교환 신청'),compact ? 'mp-icon' : '',off);
}
function friendsView() {
  const incoming=mp.incoming.map(r=>'<li>'+profileButton(r.from)+'<div class="mp-row-actions">'+
    mpButton('수락','friend-answer',attr('from',r.from)+attr('accept','yes'))+mpButton('거절','friend-answer',attr('from',r.from),'text-button')+'</div></li>').join('');
  const friends=mp.friends.map(f=>{
    const online=friendOnline(f.uid);
    return `<li>${profileButton(f.uid,mpPresence(online ? '온라인' : '오프라인',online))}
      <div class="mp-row-actions">${friendActions(f.uid,true)}${mpButton('전적','records',attr('uid',f.uid)+mpHint(mpName(f.uid)+' · 전적'),'mp-icon mp-records-icon')}</div></li>`;
  }).join('');
  return `<section class="card mp-directory"><div class="section-head"><h3>친구 목록 ${countTag(mp.friends.length)}</h3>${mpButton('새로고침','refresh','','text-button')}</div>
    ${friends ? '<ul class="mp-list">'+friends+'</ul>' : '<p class="minor">아직 등록한 친구가 없어요.</p>'}
    ${incoming ? '<div class="mp-divider">'+titleRow('받은 친구 요청',countTag(mp.incoming.length))+'<ul class="mp-list">'+incoming+'</ul></div>' : ''}
    <form id="mp-add" class="mp-form mp-divider"><label>친구 코드<input name="code" placeholder="K7QM-2XPA" autocapitalize="characters" spellcheck="false" required maxlength="9"></label>
    <button>친구 찾기</button></form></section>`;
}
function megaHistory(megas) {
  if (!megas?.length) return '';
  return '<ul class="mp-mega-history">'+megas.map(({side,fighter})=>'<li>'+battleSprite(fighter,side,true)+
    '<span><small>'+(side==='ally' ? '나' : '친구')+' · 메가진화</small><strong>'+escapeHtml(fighter.name)+'</strong>'+
    tagList(fighter.types)+(fighter.abilityName ? '<small>특성 · '+escapeHtml(fighter.abilityName)+'</small>' : '')+'</span></li>').join('')+'</ul>';
}
function recordCard(uid,r,compact=false) {
  const totals=Object.entries(mpRules).map(([key,label])=>{
    const n=r.totals[key];
    return '<div><dt>'+label+'</dt><dd>'+n.win+'승 '+n.lose+'패 '+n.draw+'무</dd></div>';
  }).join('');
  const recent=r.recent.slice(0,10).map(g=>'<li><span>'+new Date(g.at).toLocaleDateString('ko-KR')+' · '+mpRules[g.rule]+'</span><strong class="badge"'+attr('result',g.result)+'>'+mpResults[g.result]+'</strong>'+megaHistory(g.megas)+'</li>').join('');
  const history=recent ? '<ol class="mp-history">'+recent+'</ol>' : '<p class="minor">아직 함께한 배틀이 없어요.</p>';
  return (compact ? '' : '<h3>'+peerLabel(uid)+'</h3>')+'<dl class="mp-totals">'+totals+'</dl>'+
    (compact && recent ? '<details data-detail="peer-record"><summary>최근 10경기</summary>'+history+'</details>' : titleRow('최근 10경기')+history);
}
const unpublished='<p class="minor">아직 공개된 정보가 없어요.</p>';
function peerStats(stats) {
  if (!stats) return unpublished;
  const gyms=game?.battleBoard?.opponents.filter(row=>row.mode==='gym') ?? [];
  const slots=Array.from({length:8},(_,i)=>'<span class="'+(i<stats.badges ? 'earned' : '')+'">'+mark(gyms[i]?.theme)+'</span>').join('');
  const tiles=[['챔피언 승리',stats.championWins+'회'],['전설 격파',stats.legendsDefeated+'명'],['도감 포획',num(stats.dexCaught)+'종'],
    ['이로치 포획',num(stats.shinyCaught)+'종'],['업적 달성',stats.achievementsEarned+'개'],['어나니머스 승리',num(stats.anonymousWins)+'회']];
  return '<div class="mp-profile-badges"><strong>체육관 배지 <b>'+stats.badges+'/8</b></strong><div aria-hidden="true">'+slots+'</div></div>'+
    '<dl class="mp-profile-stats">'+tiles.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+value+'</dd></div>').join('')+'</dl>';
}
function publicPartyArt(p) {
  // A peer's shiny appearance is public even when the viewer hasn't discovered it.
  const key=p.artId ? 'forms/'+Number(p.artId) : Number(p.speciesId);
  const shiny=p.shiny ? '<source srcset="../sprites/dex-shiny/'+key+'.png">' : '';
  return '<picture>'+shiny+art(p.speciesId,'',false,p.artId)+'</picture>';
}
function peerParty(party) {
  if (!party) return unpublished;
  if (!party.length) return '<p class="minor">공개된 파티원이 없어요.</p>';
  return '<ol class="mp-profile-party">'+party.map(p=>'<li>'+publicPartyArt(p)+
    '<strong>'+escapeHtml(p.name ?? mpSpecies(p.speciesId))+'</strong><small>Lv.'+p.level+'</small>'+
    (p.form ? '<small>'+escapeHtml(p.form)+'</small>' : '')+
    '<div class="mp-party-marks">'+(p.buddy ? '<span>동행</span>' : '')+(p.shiny ? '<span>✦ 이로치</span>' : '')+
    (p.megaCapable ? '<span>메가 가능</span>' : '')+'</div></li>').join('')+'</ol>';
}
function renderPeerProfile(info) {
  if (modal!==info) return;
  const {uid,profile,friend}=info, online=friendOnline(uid);
  const presence=friend ? mpPresence(online ? '온라인' : '오프라인',online) : '<small class="minor">친구 요청 중</small>';
  const date=new Date(friend ? info.since : info.createdAt);
  const since=Number.isFinite(date.getTime()) ? '<p class="minor">'+(friend ? '친구가 된 날' : '요청을 받은 날')+' · '+date.toLocaleDateString('ko-KR')+'</p>' : '';
  const records=info.records ? recordCard(uid,info.records,true) : '<p class="minor">'+escapeHtml(info.recordMessage)+'</p>';
  replaceDialogContent('<header class="mp-profile-head">'+peerLabel(uid,mpName(uid),presence)+since+'</header>'+
    (friend ? '<div class="mp-actions">'+friendActions(uid)+'</div>' : '')+
    '<section><h3>트레이너 기록</h3>'+peerStats(profile?.stats)+'</section>'+
    '<section><h3>현재 파티</h3>'+peerParty(profile?.party)+'</section>'+(info.hall ? hallCard(info.hall,true) : '')+
    '<section><h3>나와의 전적</h3>'+records+'</section>',true);
}
async function openPeerProfile(uid) {
  const friend=mp.friends.find(row=>row.uid===uid), sender=mp.incoming.find(row=>row.from===uid);
  if (!friend && !sender) return;
  const info={kind:'mp-peer',uid,friend:!!friend,since:friend?.since,createdAt:sender?.createdAt,profile:friend ?? sender,
    recordMessage:friend ? '전적을 불러오는 중…' : '친구가 되면 함께한 전적을 볼 수 있어요.'};
  showModal('트레이너 프로필','',info);
  renderPeerProfile(info);
  async function readProfile() {
    try {
      const profile=await request('profile.get',{uid});
      if (modal!==info) return;
      if (profile) {
        info.profile=profile;
        rememberPeer(mp,uid,profile.name,profile.look,profile.title ?? null,profile.titleTier);
      }
    } catch { /* The directory already contains the last public snapshot. */ }
    if (modal!==info) return;
    renderPeerProfile(info);
    const ids=new Set(info.profile?.party?.map(p=>p.speciesId));
    await Promise.allSettled([...ids].map(id=>loadSpecies(id)));
    renderPeerProfile(info);
  }
  async function readRecords() {
    if (!friend) return;
    try { info.records=await request('records.get',{friendUid:uid}); }
    catch (error) { info.recordMessage=mpProblem(error); }
    renderPeerProfile(info);
  }
  await Promise.all([readProfile(),readRecords(),request('hall.entry',{uid}).then(entry=>{
    if (modal===info) { info.hall=entry; renderPeerProfile(info); }
  }).catch(()=>{})]);
}
function hallRegisterButton() {
  const candidate=game?.battleBoard?.hallCandidate;
  return candidate && mp.account?.verified && candidate.account===mp.account.uid ?
    mpButton(candidate.eligible ? '전당 등록' : '교환·대전 불가','hall-confirm','','primary',mpUnavailable() || !candidate.eligible) : '';
}
const arenaHallTabs=['today','own','ranking'];
const hallAvailable=()=>!!(game && mp.account?.uid && mp.account.verified && !mpUnavailable());
function loadHallNotices() {
  if (!hallAvailable() || mp.hallNoticeRead) return;
  const state=mp;
  state.hallNoticeRead=true;
  void request('hall.notices').then(rows=>{
    if (mp===state) { state.hallNotices=rows; renderInvites(); }
  }).catch(()=>{state.hallNoticeRead=false;});
}
const hallRecord=entry=>'방어 '+entry.wins+'승 '+entry.losses+'패';
function hallChallengeButton(entry) {
  return mpButton(entry.receiptsVersion===1 ? '도전하기' : '교환·대전 불가','hall-challenge',attr('uid',entry.uid)+attr('version',entry.version)+
    mpHint(entry.name+' 파티에 도전하기'),'primary',entry.receiptsVersion!==1);
}
function openHallPicker(uid,version) {
  if (!hallAvailable()) return;
  if (['intro','turn'].includes(game.battle?.phase)) { showNotice('진행 중인 배틀을 먼저 마쳐 주세요.'); return; }
  const rows=page==='battle' ? mp.hallPages.today?.rows : mp.hallPages[mp.hallTab]?.rows;
  const entry=[modal?.hall,...(rows ?? [])].find(e=>e?.uid===uid && e.version===version);
  if (!entry) { showNotice('전당 등록이 바뀌었어요. 목록을 새로고침해 주세요.'); return; }
  const row={...entry,mode:'hall',available:true,viewer:mp.account.uid,source:page,peer:modal?.kind==='mp-peer' && uid};
  closeModal();
  mp.battleId=null;
  chooseBattleTeam(row);
}
function leaveHallPicker(row) {
  teamOpponent=null;
  if (row.source==='multiplayer') navigate('multiplayer');
  else renderBattle();
  if (row.peer) { void openPeerProfile(row.peer); return; }
  const list=row.source==='multiplayer' ? $('mp-content') : $('arena-hall');
  (list?.querySelector('[data-action="mp-hall-challenge"][data-uid="'+CSS.escape(row.uid)+'"]') ?? $(page)).focus({preventScroll:true});
}
async function startPickedHall(row,uids) {
  if (mp.busy || !hallAvailable() || row.viewer!==mp.account.uid) return;
  await mpCommand('hall.challenge',{uid:row.uid,version:row.version,uids},{account:true,onError:async()=>{
    if (teamOpponent!==row || !hallAvailable() || row.viewer!==mp.account.uid) return;
    const latest=await request('hall.entry',{uid:row.uid}).catch(()=>undefined);
    if (teamOpponent!==row || row.viewer!==mp.account?.uid) return;
    if (latest!==undefined && latest?.version!==row.version) {
      // Today's published snapshot can still contain the superseded registration.
      const today=mp.hallPages.today;
      mp.hallPages={};
      if (today?.loaded) {
        today.rows=today.rows.flatMap(e=>e.uid!==row.uid ? [e] : latest ? [latest] : []);
        mp.hallPages.today=today;
      }
      if (latest) Object.assign(row,latest);
      else if (page==='battle') leaveHallPicker(row);
      else teamOpponent=null;
    }
    await refresh();
  }});
}
function hallSpotlight(entry) {
  return '<article class="hall-spotlight"><header>'+portrait({mode:'friend',look:entry.look})+
    '<div><h4>오늘의 도전자</h4><strong>'+escapeHtml(entry.name)+'</strong>'+trainerTitle(entry.title,entry.titleTier)+'</div></header>'+
    peerParty(entry.party)+'<footer><b>'+hallRecord(entry)+'</b>'+hallChallengeButton(entry)+'</footer></article>';
}
function hallPodium(rows) {
  const label=rows.map((e,i)=>(i+1)+'위 '+e.name).join(', ');
  return '<button type="button" class="hall-podium" data-action="mp-hall-open" data-tab="ranking"'+mpHint('전당 랭킹 전체 보기 · '+label)+'>'+
    rows.map((e,i)=>'<span class="hall-place"><strong>'+escapeHtml(e.name)+'</strong><span class="hall-podium-party" aria-hidden="true">'+
      e.party.map(publicPartyArt).join('')+'</span><b>'+(i+1)+'위</b></span>').join('')+'</button>';
}
function renderArenaHall() {
  const arena=$('arena-hall');
  if (page!=='battle' || !arena) return;
  arena.dataset.day=hallToday();
  const available=hallAvailable();
  const head=titleRow('<span aria-hidden="true">🏆</span> 명예의 전당',available ?
    mpButton('전체 보기 ›','hall-open',mpHint('명예의 전당 전체 보기'),'text-button') : '');
  let content;
  if (!available) {
    const hint=mpUnavailable() ? '멀티플레이 연결 상태를 확인해 주세요.' : '이메일 인증을 마치면 우승 파티에 도전할 수 있어요.';
    content='<div class="hall-teaser"><span class="hall-silhouette" aria-hidden="true"><i></i><i></i><i></i></span>'+
      '<p>'+hint+'</p>'+nav('멀티플레이 계정 보기','multiplayer')+'</div>';
  } else {
    for (const tab of arenaHallTabs) void loadHall(tab);
    const {today,own,ranking}=mp.hallPages;
    if (arenaHallTabs.some(tab=>mp.hallPages[tab].error && !mp.hallPages[tab].loaded)) {
      content='<div class="hall-teaser" role="status"><p>전당 정보를 불러오지 못했어요.</p>'+mpButton('다시 시도','hall-retry')+'</div>';
    } else if (!today.loaded || !own.loaded || !ranking.loaded) {
      content='<div class="hall-skeleton" role="status"><span class="sr-only">전당 정보를 불러오는 중…</span></div>';
    } else {
      const opponents=today.rows.filter(e=>e.uid!==mp.account.uid);
      const spotlight=opponents.find(e=>e.similar) ?? opponents[0];
      const ownLine=own.rows.length ? '<b>'+hallRecord(own.rows[0])+'</b>' :
        hallRegisterButton() || '<span>리그를 우승하면 우승 파티를 전당에 올릴 수 있어요.</span>';
      content=(spotlight ? hallSpotlight(spotlight) : '<h4>오늘의 도전자</h4><p class="battle-help">'+hallEmpty.today+'</p>')+
        '<div class="hall-own"><h4>내 전당 파티</h4>'+ownLine+'</div>'+
        '<h4 class="hall-podium-title">랭킹 TOP 3</h4>'+(ranking.rows.length ? hallPodium(ranking.rows.slice(0,3)) : '<p class="battle-help">'+hallEmpty.ranking+'</p>');
    }
  }
  replace('arena-hall',head+content);
  if (mp.busy) multiplayerBusyControls();
}
function updateHallCache(previous,next) {
  const b=next.battle, prior=previous?.battle;
  const result=b?.mode==='hall' && ['won','lost'].includes(b.phase) &&
    (prior?.id!==b.id || prior.phase!==b.phase || !!prior.reward!==!!b.reward);
  const registered=previous?.battleBoard?.hallCandidate && !next.battleBoard?.hallCandidate;
  if (result || registered) mp.hallPages={};
}
function hallCard(entry,profile=false,tab='',rank=0) {
  const own=entry.uid===mp.account.uid;
  const friend=mp.friends.some(f=>f.uid===entry.uid);
  return '<article class="card hall-card"><header>'+portrait({mode:'friend',look:entry.look})+
    '<div><small>'+(tab==='ranking' ? '<b class="hall-rank">'+rank+'위</b> · ' : '')+
    (profile ? '명예의 전당' : own ? '내 등록 파티' : friend ? '친구' : '전당 트레이너')+'</small>'+
    '<h3>'+escapeHtml(entry.name)+'</h3>'+trainerTitle(entry.title)+'</div></header>'+peerParty(entry.party)+
    (tab==='today' ? '<div class="hall-badges"><span>오늘의 도전자</span>'+(entry.similar ? '<span>비슷한 전력</span>' : '')+'</div>' : '')+
    '<footer><div><strong>'+hallRecord(entry)+(tab==='ranking' ? ' · 승률 '+Math.round(entry.wins*100/(entry.wins+entry.losses))+'%' : '')+'</strong><small>리그 '+entry.clears+'회 우승 · 등록 '+entry.version+'회</small></div>'+
    (own ? '' : hallChallengeButton(entry))+'</footer></article>';
}
function hallView() {
  void loadHall(mp.hallTab);
  const tab=mp.hallTab, data=mp.hallPages[tab];
  const tabs=Object.entries(hallTabs).map(([id,name])=>'<button type="button" role="tab" id="hall-tab-'+id+
    '" data-action="mp-hall-tab" data-hall-tab="'+id+'" aria-controls="hall-results" aria-selected="'+(tab===id)+
    '" tabindex="'+(tab===id?'0':'-1')+'">'+name+'</button>').join('');
  return '<section class="card"><div class="section-head"><h3>명예의 전당</h3>'+mpButton('새로고침','hall-refresh','','text-button')+
    '</div><p>우승 파티는 우승 당시 레벨로, 내 포켓몬은 현재 레벨로 출전해요. 각 파티에 처음 이기면 120P를 받아요.</p>'+hallRegisterButton()+
    '<div class="hall-tabs" id="hall-tabs" role="tablist" aria-label="전당 탐색">'+tabs+'</div></section>'+
    '<section class="hall-results" id="hall-results" role="tabpanel" aria-labelledby="hall-tab-'+tab+'" aria-busy="'+!!data?.loading+'">'+
    (data?.rows ?? []).map((e,i)=>hallCard(e,false,tab,i+1)).join('')+
    (data?.error ? '<p role="status">'+escapeHtml(data.error)+'</p>' :
      data?.loaded && !data.rows.length ? '<p class="card hall-empty" role="status">'+hallEmpty[tab]+'</p>' : '')+
    (data?.more ? mpButton(data.loading ? '불러오는 중…' : '더 보기','hall-more','','',data.loading) : '')+'</section>';
}
async function loadHall(tab,{reset=false,more=false}={}) {
  if (!hallAvailable()) return;
  const state=mp, day=hallToday();
  let data=state.hallPages[tab];
  if (data?.loading && data.day===day) return;
  if (!data || reset || day!==data.day)
    data=state.hallPages[tab]={rows:[],day,cursor:null,friends:0,more:false,loaded:false};
  if ((data.loaded || data.error) && !more) return;
  data.loading=true; data.error='';
  try {
    let rows=[],limit=8,friendOffset=data.friends;
    if (tab==='friends') {
      await state.directoryJob;
      if (!state.friendsLoaded) {
        loadFriendDirectory(state,true); await state.directoryJob;
        if (!state.friendsLoaded) throw new Error(state.directoryError || '친구 목록을 불러오지 못했어요.');
      }
      const group=state.friends.slice(friendOffset,friendOffset+limit);
      rows=await Promise.all(group.map(f=>request('hall.entry',{uid:f.uid})));
      friendOffset+=group.length; limit-=group.length;
    }
    if (tab==='own') rows=[await request('hall.entry',{uid:state.account.uid})];
    else if (tab==='today') rows=await request('hall.today');
    else if (limit) {
      const ranking=tab==='ranking';
      const page=ranking ? await request('hall.ranking',data.cursor ?? undefined) :
        await request('hall.recent',{...data.cursor,limit});
      rows.push(...page);
      const last=page.at(-1);
      if (last) data.cursor={uid:last.uid,registeredAt:last.registeredAt,...(ranking && {rankScore:last.rankScore,wins:last.wins})};
      data.more=page.length===limit;
    } else data.more=true;
    data.friends=friendOffset;
    for (const row of rows) if (row && !data.rows.some(e=>e.uid===row.uid)) data.rows.push(row);
    data.loaded=true;
  } catch(error) {data.error=mpProblem(error);}
  finally {
    data.loading=false;
    if (mp===state && state.hallPages[tab]===data) {
      if (mpHere() && (state.section==='hall' && state.hallTab===tab || state.section==='profile' && tab==='own')) renderMultiplayer();
      else if (arenaHallTabs.includes(tab)) renderArenaHall();
    }
  }
}
document.addEventListener('keydown',event=>{
  const tab=event.target.closest?.('[data-hall-tab]');
  if (!tab || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
  event.preventDefault();
  const tabs=[...tab.parentNode.children], i=tabs.indexOf(tab);
  const next=event.key==='Home' ? tabs[0] : event.key==='End' ? tabs.at(-1) :
    tabs[(i+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length];
  next.focus({preventScroll:true}); next.click();
});
function openMpRoom(kind,id) {
  if (kind==='battle') {
    if (mp.battleId!==id) { stopBattlePlayback(); mp.picks=[]; logExpanded=false; }
    mp.battleId=id; mp.dismissed.delete(id); navigate('battle');
  } else { mp.tradeId=id; mp.section='trade'; navigate('multiplayer'); }
}
function friendBattleLinks() {
  const links=[...mp.battles].reverse().filter(([id])=>!mp.dismissed.has(id)).map(([id,f])=>
    roomLink('battle',id,f.opponent?.name || '친구',f.opponent?.trainerTitle,f.opponent?.titleTier,f.type==='battle.end' ? '결과 보기' : '대전 이어가기'));
  if (!links.length) return '';
  return '<section class="battle-block card mp-rooms">'+titleRow('친구 배틀')+'<div class="mp-room-links">'+links.join('')+'</div></section>';
}

function memberLabel(p) {
  return shinyName(p.appearance?.name ?? p.name ?? mpSpecies(p.speciesId),p.shiny)+' · Lv.'+p.level;
}
function tradeRestriction(p) {
  const {party,buddy}=game.state;
  const reasons=[];
  if (game.battleBoard?.league.roster?.includes(p.uid)) reasons.push('리그 도전 중');
  if (!p.multiplayerEligible) reasons.push('교환·대전 불가');
  if (p.encrypted) reasons.push('암호화됨');
  if (buddy===p.uid) reasons.push('동행 중');
  if (party.length===1 && party[0]===p.uid) reasons.push('마지막 파티원');
  if (game.battle?.members.some(m=>m.uid===p.uid)) reasons.push('배틀 참가 중');
  return reasons.join(' · ');
}
function offerAppraisal(ivs) {
  if (!ivs) return '';
  // Relay offers carry the six IVs. Use the same star boundaries as engine/stats.ts.
  const total=ivs.reduce((sum,value)=>sum+value,0);
  const stars=total>=155 ? 3 : total>=124 ? 2 : total>=93 ? 1 : 0;
  const label='개체치 평가 · '+ratingNames[stars]+' (별 3개 중 '+stars+'개)';
  return '<span class="mp-appraisal" role="img"'+mpHint(label)+'><span class="iv-stars">'+'★'.repeat(stars)+'☆'.repeat(3-stars)+'</span> '+ratingNames[stars]+'</span>';
}
function offerCard(side,f) {
  const p=f.offers[side], confirmed=f.confirmed[side];
  const label=side==='ally' ? '내 포켓몬' : '친구의 포켓몬';
  return `<div class="mp-offer"><small>${label}</small><div class="mp-specimen">${p ? publicPartyArt(p) : ballIcon('ball')}</div>
    <strong>${p ? escapeHtml(shinyName(p.name ?? mpSpecies(p.speciesId),p.shiny)) : '제안 대기 중'}</strong>
    <small>${p ? escapeHtml(['Lv.'+p.level,p.form,ballNames[p.ball]].filter(Boolean).join(' · ')) : ''}</small>
    <div>${p ? offerAppraisal(p.ivs) : ''}</div><div>${p ? '<span class="badge"'+attr('confirmed',confirmed)+'>'+(confirmed ? '확정 완료' : '확정 전')+'</span>' : ''}</div></div>`;
}
const tradeViewKey=(uid,id)=>'pokemon.panel.tradeSeen.'+uid+'.'+id;
let tradePlayback=null;
function syncTradeScene(focusSkip) {
  const f=mp.trades.get(mp.tradeId);
  const result=$('mp-content').querySelector('.mp-trade-result');
  const ready=mpHere() && !document.hidden && result && f?.applied && f.received && f.offers.ally;
  if (tradePlayback && (!ready || tradePlayback.frame!==f)) tradePlayback.finish();
  if (!ready || tradePlayback || mp.viewedTrades.get(f.tradeId)!==false) return;
  mp.viewedTrades.set(f.tradeId,true);
  const key=tradeViewKey(mp.account.uid,f.tradeId);
  // The frame can reload mid-scene. Mark the start, including a skipped scene.
  try { sessionStorage.setItem(key,'1'); } catch {}
  void window.orca.storage?.set(key,true).catch(()=>{});
  playTradeScene(f,focusSkip);
}
function playTradeScene(f,focusSkip) {
  const sent=f.offers.ally, received=f.received;
  const name=p=>shinyName(p.name ?? mpSpecies(p.speciesId),p.shiny);
  const ball=p=>Object.hasOwn(ballNames,p.ball) ? p.ball : 'ball';
  const peer=received.origin.trainer;
  const scene=document.createElement('section');
  scene.className='card mp-trade-scene';
  // These members have been caught locally. The worker can supply their shiny pixels
  // in installed panels whose image policy only permits data URLs.
  const picture=p=>'<picture>'+art(p.speciesId,'',p.shiny,p.artId)+'</picture>';
  const traveler=(p,side)=>'<span class="mp-traveler '+side+'">'+picture(p)+ballIcon(ball(p))+'</span>';
  const label=(p,owner)=>'<span><small>'+escapeHtml(owner)+'</small><strong>'+escapeHtml(name(p))+'</strong>'+
    '<small>'+ballNames[ball(p)]+'</small></span>';
  scene.innerHTML='<div class="section-head"><h3>포켓몬 교환</h3><button type="button" class="text-button">건너뛰기</button></div>'+
    '<div class="mp-transfer"><div class="mp-transfer-line"></div>'+traveler(sent,'outgoing')+traveler(received,'incoming')+
    '<div class="mp-arrival">'+picture(received)+'<span class="mp-opening">'+ballIcon(ball(received)).repeat(2)+'</span></div></div>'+
    '<div class="mp-transfer-labels">'+label(sent,'나')+label(received,peer)+'</div>'+
    '<p class="mp-transfer-caption" role="status"></p>';
  const content=$('mp-content');
  content.before(scene);
  content.hidden=true;
  for (const img of scene.querySelectorAll('img[data-shiny]')) void showShinySprite(img);
  if (focusSkip) scene.querySelector('button').focus({preventScroll:true});
  const caption=scene.querySelector('.mp-transfer-caption');
  const appearance=scene.querySelector('.mp-arrival');
  const target=f.resultMember ?? {...received,speciesId:f.evolvesTo,name:mpSpecies(f.evolvesTo),artId:null};
  const evolution=f.evolvesTo && evolutionFigure({from:received.speciesId,to:f.evolvesTo},
    name(received)+' → '+name(target),received,target).catch(()=>null);
  let timer;
  function finish() {
    if (tradePlayback?.frame!==f) return;
    clearTimeout(timer);
    buddyMotion.removeEventListener('change',motionChanged);
    document.removeEventListener('visibilitychange',visibilityChanged);
    const focused=scene.contains(document.activeElement);
    scene.remove();
    content.hidden=false;
    tradePlayback=null;
    if (focused && mpHere()) content.querySelector('[data-action="mp-trade-back"]')?.focus({preventScroll:true});
  }
  function phase(key,text) {
    scene.dataset.phase=key;
    caption.textContent=text;
  }
  async function evolve() {
    if (!evolution) { finish(); return; }
    buddyMotion.removeEventListener('change',motionChanged);
    // Keep the result reachable even if the image bridge stalls.
    timer=setTimeout(finish,2200);
    const figure=await evolution;
    if (tradePlayback?.frame!==f) return;
    if (!figure || !mpHere() || document.hidden) { finish(); return; }
    const cue=newEvolutionScene();
    cue.append(figure);
    scene.querySelector('.mp-transfer').replaceChildren(cue);
    phase('evolution','교환 진화');
    clearTimeout(timer);
    timer=setTimeout(finish,buddyMotion.matches ? 850 : 2200);
  }
  function arrive() {
    phase(buddyMotion.matches ? 'fade' : 'arrival',name(received)+' 등장!');
    if (received.shiny) playShinyCue(appearance);
    timer=setTimeout(evolve,buddyMotion.matches ? 520 : 1400);
  }
  function motionChanged() {
    if (buddyMotion.matches && scene.dataset.phase!=='evolution') {
      clearTimeout(timer);
      arrive();
    }
  }
  function visibilityChanged() { if (document.hidden) finish(); }
  tradePlayback={frame:f,finish};
  scene.onclick=finish;
  buddyMotion.addEventListener('change',motionChanged);
  document.addEventListener('visibilitychange',visibilityChanged);
  if (buddyMotion.matches) { arrive(); return; }
  phase('recall','각자의 볼로 돌아가요');
  timer=setTimeout(()=>{
    phase('cross','두 포켓몬이 자리를 바꿔요');
    timer=setTimeout(arrive,1100);
  },950);
}
function tradeView() {
  const id=mp.tradeId, f=mp.trades.get(id);
  const recovery='<section class="card stack"><h3>미수령 교환</h3><div class="mp-actions">'+
    mpButton('다시 확인','pending')+mpButton('이 기기에서 받기','claim',' title="완료한 교환을 이 기기의 보관함에서 받아요."')+'</div></section>';
  if (!f) {
    const links=[...mp.trades].reverse().map(([room,frame])=>{
      const peer=mp.peers.get(frame.peer?.uid);
      return roomLink('trade',room,frame.peer?.name || frame.received?.origin.trainer || '친구',peer?.title,peer?.titleTier,
        frame.status==='cancelled' ? '취소된 교환' : frame.status==='committed' ? '교환 결과' : '교환 이어가기');
    }).join('');
    return '<section class="card mp-rooms">'+titleRow('포켓몬 교환',mpButton('친구 목록','friends','','text-button'))+
      (links ? '<div class="mp-room-links">'+links+'</div>' : '<p class="minor">진행 중인 교환이 없어요.</p>')+'</section>'+recovery;
  }
  const back=mpButton('교환 목록','trade-back');
  if (f.status==='cancelled') return '<div class="card stack"><h3>교환이 취소됐어요</h3>'+back+'</div>'+recovery;
  if (f.status==='committed') {
    const p=f.received, target=f.evolvesTo || p?.speciesId;
    const result=f.resultMember ?? (p && {...p,speciesId:target});
    return '<div class="card mp-trade-result"><h3>'+(f.applied ? '교환을 마쳤어요!' : '교환이 확정됐어요')+'</h3>'+
      (p ? (f.applied ? art(target,'',p.shiny,result.artId) : publicPartyArt(result))+'<strong>'+escapeHtml(shinyName(result.name ?? mpSpecies(target),p.shiny))+'</strong><p>'+
        trainerTitle(mp.peers.get(f.peer?.uid)?.title,mp.peers.get(f.peer?.uid)?.titleTier)+' '+escapeHtml(p.origin.trainer)+' 님에게 받았어요.</p>' : '')+
      '<p class="minor">'+(f.applied ? '보관함에서 만날 수 있어요.' : '이 기기에 저장하고 있어요.')+'</p>'+back+'</div>'+(!f.applied ? recovery : '');
  }
  const opts=Object.values(game.state.box).map(p=>{
    const reason=tradeRestriction(p);
    return '<option value="'+escapeHtml(p.uid)+'"'+disabled(!!reason)+(p.uid===f.offers.ally?.sourceUid ? ' selected' : '')+'>'+
      escapeHtml((p.encrypted ? p.encrypted.name : memberLabel(p))+(reason ? ' · '+reason : ''))+'</option>';
  }).join('');
  const preview=f.evolutionOptions.map(mpSpecies).join(' 또는 ');
  const final=(preview.charCodeAt(preview.length-1)-0xac00)%28;
  return `<section class="card stack mp-trade"${attr('mp-until',f.deadline)}><div class="section-head"><h3>${peerLabel(f.peer?.uid,particleWord(mpName(f.peer?.uid,f.peer?.name),'과','와')+' 교환')}</h3>${mpClock(f.deadline,'교환')}</div>
    <div class="mp-offers">${offerCard('ally',f)}${offerCard('foe',f)}</div>
    ${preview ? '<p class="mp-highlight">받으면 '+escapeHtml(preview)+(final && final!==8 ? '으로' : '로')+' 진화해요.</p>' : ''}
    <label class="mp-form">제시할 포켓몬<span class="mp-select"><select id="mp-offer-select"><option value="">포켓몬 선택</option>${opts}</select></span></label>
    <div class="mp-actions mp-trade-actions">${mpTimed('제시하기','offer',attr('room',id))}${mpTimed('교환 확정','confirm-trade',attr('room',id)+attr('revision',f.revision),'primary',f.status!=='offered' || f.confirmed.ally)}${mpButton('취소','cancel-trade',attr('room',id)+mpHint('교환 취소'),'text-button mp-cancel')}</div></section>`;
}
function friendView(f) {
  const replacementChoices=f.phase==='replace' ? f.replacementSlots.map(slot=>
    f.view.replacementChoices?.find(choice=>choice.slot===slot) ?? {slot,level:f.members[slot].level}) : [];
  return {...f.view,opponent:f.opponent,active:f.active,members:f.members,log:f.log ?? [],auto:f.auto,replacementChoices};
}
function prepareFriendPlayback(old,f) {
  if (f?.type==='battle.end' && f.finalTurn) f=f.finalTurn;
  if (!game || document.hidden || !f?.view || !f.opponent || !f.members) return;
  const intro=f.type==='battle.start' && f.seq===0 && !old?.view;
  const turn=f.type==='battle.turn' && old?.view && old.seq+1===f.seq && f.events.length;
  if (!intro && !turn) return;
  stopBattlePlayback();
  const after=friendView(f);
  battlePlayback={friend:true,before:intro ? after : friendView(old),after,
    events:intro ? [] : f.events.filter(e=>e.kind!=='timeout' && e.line),intro,mounted:false,reduced:buddyMotion.matches,controller:new AbortController()};
}
function graceNotice(f) {
  return ['ally','foe'].filter(s=>f.reconnectDeadline?.[s]).map(s=>
    '<p class="mp-banner mp-warning">'+(s==='ally' ? '다시 연결 중' : '친구 연결 대기 중')+' '+mpClock(f.reconnectDeadline[s],'재접속 유예')+'</p>').join('');
}
function teamView(f) {
  mp.picks=mp.picks.filter(id=>game.state.box[id]?.multiplayerEligible && !game.state.box[id].encrypted);
  const choices=[...new Set([...game.state.party,...mp.picks])].filter(uid=>!game.state.box[uid].encrypted).map(uid=>{
    const p=game.state.box[uid], n=mp.picks.indexOf(uid);
    return `<button class="team-choice" type="button" data-timed data-action="mp-pick" ${attr('uid',uid)} aria-pressed="${n>=0}"${disabled(!p.multiplayerEligible || f.submitted || n<0 && mp.picks.length===3)}>
      ${art(p.speciesId,'',p.shiny)}<span>${escapeHtml(memberLabel(p))}${p.multiplayerEligible ? '' : '<small>교환·대전 불가</small>'}</span><b>${n<0 ? '＋' : n+1}</b></button>`;
  }).join('');
  const boxed=Object.values(game.state.box).filter(p=>!p.encrypted && !game.state.party.includes(p.uid) && !mp.picks.includes(p.uid));
  return (f.opponent ? trainerQuote(f.opponent,f.opponent.lines.greeting) : '')+
    '<section class="card stack"'+attr('mp-until',f.deadline)+'>'+titleRow('출전 팀 선택',countTag(mp.picks.length+' / 3'))+
    '<div class="mp-banner"><span title="먼저 고른 포켓몬이 선두에 서요.">'+(mpRules[f.levelRule] || '친구 대전')+'</span>'+mpClock(f.deadline,'팀 등록')+'</div>'+
    (f.submitted ? '<p>팀을 등록했어요. 친구를 기다려요.</p>' : f.reconnectDeadline?.ally ? '<p>다시 연결되면 팀을 등록할 수 있어요.</p>' : '<div class="team-grid">'+choices+'</div>'+
    (boxed.length ? '<label class="mp-form">보관함에서 추가<span class="mp-select"><select id="mp-box-pick"'+disabled(mp.picks.length===3)+'><option value="">포켓몬 선택</option>'+
      boxed.map(p=>'<option value="'+escapeHtml(p.uid)+'"'+disabled(!p.multiplayerEligible)+'>'+escapeHtml(memberLabel(p))+(p.multiplayerEligible?'':' · 교환·대전 불가')+'</option>').join('')+'</select></span></label>' : '')+
    mpTimed('팀 등록','team','','primary',mp.picks.length!==3))+'</section>';
}
function renderFriendBattle() {
  const id=mp.battleId, latest=mp.battles.get(id);
  const f=battlePlayback?.friend && battlePlayback.after.id===id && latest.finalTurn?.seq===battlePlayback.after.seq ? latest.finalTurn : latest;
  if (battlePlayback && (!battlePlayback.friend || battlePlayback.after.id!==f.view?.id || battlePlayback.after.seq!==f.seq)) stopBattlePlayback();
  if (battlePlayback?.mounted) return;
  const back=mpButton('아레나 목록','battle-back');
  let html='';
  if (f.type==='battle.end') {
    const line=f.result==='win' ? f.opponent.lines.defeat : f.result==='lose' ? f.opponent.lines.victory : f.opponent.lines.greeting;
    const reason=f.reason==='ko' && f.result!=='win' ? '우리 팀 전멸' : mpReasons[f.reason];
    html=`<header class="battle-result ${f.result==='win' ? 'won' : 'lost'}"><div class="result-emblem">${f.result==='win' ? '✦' : '❖'}</div>
      <h2>친구 대전 ${mpResults[f.result]}</h2><p>${reason} · 보상 없음</p></header>${trainerQuote(f.opponent,line,f.result==='win' ? 'lose' : 'idle')}
      ${megaHistory(f.megas)}${battleLog({log:f.log ?? []})}${back}`;
  } else if (f.type==='team.state') html=graceNotice(f)+teamView(f)+back;
  else if (f.view && f.opponent && f.members) {
    const b=battlePlayback?.before ?? friendView(f), replacePhase=f.phase==='replace';
    const unavailable=mpUnavailable() || !!f.reconnectDeadline?.ally;
    const line=replacePhase ? f.replacementSlots.length ? '교체할 포켓몬 선택' : '친구의 교체 대기 중' :
      f.submitted ? '친구의 행동 대기 중' : f.auto ? '자동 전투 중' : '이번 턴의 행동 선택';
    html=graceNotice(f)+'<div class="mp-banner mp-turn"><strong>'+line+'</strong>'+mpClock(f.deadline,replacePhase ? '교체' : '턴')+'</div>'+
      '<div'+attr('mp-until',f.deadline)+'>'+activeBattle(b,{waiting:f.submitted || replacePhase,locked:unavailable || Date.now()>=f.deadline})+'</div>'+
      '<div class="battle-footer">'+back+mpButton('기권','forfeit',attr('room',id),'',unavailable)+'</div>';
  } else html='<p class="empty">친구의 배틀 정보를 기다리고 있어요.</p>'+back;
  replace('battle',html);
  multiplayerBusyControls();
  const log=$('battle').querySelector('.battle-log');
  if (log) log.ontoggle=()=>{ if (log.isConnected) logExpanded=log.open; };
  updateMultiplayerClocks();
  if (battlePlayback) { battlePlayback.mounted=true; void playBattleSequence(battlePlayback); }
  else if (f.view && f.members && f.opponent && f.type!=='battle.end') showBattleGlints(friendView(f));
}
function multiplayerBusyControls() {
  for (const button of document.querySelectorAll('[data-mp-busy]')) {
    button.disabled=false;
    delete button.dataset.mpBusy;
  }
  if (!mp.busy) return;
  const selector='#multiplayer button, #mp-invites button, #arena-hall [data-action], #detail[data-view^="mp-"] button, '+(mp.battleId || teamOpponent?.mode==='hall' ? '#battle button' : '[data-action="mp-room"]');
  for (const b of document.querySelectorAll(selector)) if (!b.disabled && !b.closest('.mp-trade-scene')) {
    b.disabled=true;
    b.dataset.mpBusy='';
  }
}
async function mpCommand(name,input,options={}) {
  if (mp.busy) return false;
  const state=mp;
  state.busy=true;
  multiplayerBusyControls();
  try {
    await request(name,input);
    if (options.close) closeModal();
    if (options.saved) mp.editing=null;
    await refreshMultiplayer(!!options.directory);
    if (options.directory) await mp.directoryJob;
    if (options.account) await refresh();
    if (options.message) showNotice(options.message);
    return true;
  } catch (error) {
    if (mp===state) await options.onError?.(error);
    showNotice(mpProblem(error)); return false;
  }
  finally { state.busy=false; multiplayerBusyControls(); updateMultiplayerClocks(); }
}
async function friendBattleButton(button) {
  const f=mp.battles.get(mp.battleId);
  if (mpUnavailable() || mp.busy || battlePlayback || !f?.view || f.reconnectDeadline.ally) return;
  const {action,slot,move}=button.dataset, roomId=mp.battleId;
  if (action==='battle-speed') { battleFast=!battleFast; renderBattle(); return; }
  if (Date.now()>=f.deadline) return;
  if (action==='battle-toggle') { await mpCommand('battle.auto',{roomId,enabled:!f.auto}); return; }
  if (action==='battle-replace' && f.phase==='replace' && f.replacementSlots.includes(Number(slot))) {
    await mpCommand('battle.replace',{roomId,slot:Number(slot)}); return;
  }
  if (f.submitted || f.phase!=='turn' || f.auto) return;
  const view=friendView(f);
  if (action==='battle-mega') { toggleMega(view,button.dataset.stone); return; }
  const chosen={'battle-attack':{type:'attack',moveType:move},'battle-slot':{type:'switch',slot:Number(slot)},
    'battle-guard':{type:'guard'},'battle-ultimate':{type:'ultimate'}}[action];
  if (chosen) await mpCommand('battle.move',{roomId,seq:f.seq,move:withSelectedMega(view,chosen)});
}
async function copyFriendCode() {
  const code=mp.profile.friendCode;
  try { await navigator.clipboard.writeText(code); }
  catch {
    const input=document.createElement('input'); input.value=code; input.readOnly=true;
    $('mp-content').prepend(input); input.select();
    let copied=false;
    try { copied=document.execCommand('copy'); } catch {} finally { input.remove(); }
    if (!copied) { showNotice('친구 코드를 길게 눌러 복사해 주세요.'); return; }
  }
  showNotice('친구 코드를 복사했어요.');
}
async function findFriend(code) {
  const state=mp;
  state.busy=true;
  multiplayerBusyControls();
  try {
    const uid=await request('friends.lookup',{code});
    if (uid===state.account.uid) throw Error('자신에게는 친구 요청을 보낼 수 없습니다.');
    const profile=await request('profile.get',{uid});
    if (mp!==state || !mpHere() || mpUnavailable()) return;
    rememberPeer(state,uid,profile?.name || mpUnknown,profile?.look ?? null,profile?.title ?? null,profile?.titleTier);
    showModal('친구 요청', '<p>'+peerLabel(uid)+' 님에게 친구 요청을 보낼까요?</p>'+
      '<div class="actions">'+btn('취소','close')+mpButton('친구 요청 보내기','send-request','','primary')+'</div>',
      {kind:'mp-request',code});
  } catch (error) { if (mp===state) showNotice(mpProblem(error)); }
  finally { state.busy=false; multiplayerBusyControls(); }
}
async function sendInvite(kind,uid,rule) {
  mp.waitingRoom={kind,to:uid,until:Date.now()+60000,known:new Set((kind==='battle' ? mp.battles : mp.trades).keys())};
  const ok=await mpCommand(kind+'.invite',kind==='battle' ? {to:uid,levelRule:rule} : {to:uid},{close:true,message:'친구에게 신청을 보냈어요.'});
  if (!ok) mp.waitingRoom=null;
}
async function handleMultiplayer(button) {
  const {action,uid,room:roomId,kind,from,accept,section,variant,revision}=button.dataset;
  if (mp.busy) return;
  if (action==='mp-friends') { mp.section='friends'; navigate('multiplayer'); if (mpIsOffline()) showNotice(mpOffline); return; }
  if (action==='mp-section') {
    mp.section=section; renderMultiplayer();
    if (section==='trade') await refreshMultiplayer();
    return;
  }
  if (action==='mp-refresh') { await refreshMultiplayer(true); return; }
  if (action==='mp-signout') { await mpCommand('account.signOut',undefined,{account:true}); return; }
  if (action==='mp-battle-back') {
    if (mp.battles.get(mp.battleId)?.type==='battle.end') mp.dismissed.add(mp.battleId);
    mp.battleId=null; stopBattlePlayback(); renderBattle(); return;
  }
  if (action==='mp-trade-back') { mp.tradeId=null; renderMultiplayer(); return; }
  if (mpIsOffline()) { showNotice(mpOffline); return; }
  if (action==='mp-verify') { await mpCommand('account.verify',undefined,{message:'인증 메일을 다시 보냈어요.'}); return; }
  if (action==='mp-verified') { await mpCommand('account.refresh',undefined,{directory:true,account:true}); return; }
  if (mpUnavailable()) { showNotice('저장 상태에서 이 PC의 진행을 확인해 주세요.'); return; }
  switch (action) {
    case 'mp-hall-open':
      mp.section='hall';
      if (button.dataset.tab==='ranking') mp.hallTab='ranking';
      navigate('multiplayer'); break;
    case 'mp-hall-retry':
      if (document.activeElement===button) $('arena-hall').querySelector('[data-action="mp-hall-open"]').focus({preventScroll:true});
      for (const tab of arenaHallTabs) if (mp.hallPages[tab]?.error) void loadHall(tab,{reset:true});
      renderArenaHall(); break;
    case 'mp-hall-tab': mp.hallTab=button.dataset.hallTab; renderMultiplayer(); break;
    case 'mp-hall-more': case 'mp-hall-refresh':
      void loadHall(mp.hallTab,{reset:action==='mp-hall-refresh',more:action==='mp-hall-more'});
      renderMultiplayer(); break;
    case 'mp-hall-confirm': {
      const c=game.battleBoard?.hallCandidate;
      if (!c?.eligible || c.account!==mp.account.uid) break;
      showModal('우승 파티 전당 등록',peerParty(c.party)+'<p>다른 트레이너가 이 파티에 도전할 수 있어요. 다음 우승 때 파티를 바꿀 수 있어요.</p>'+
        mpButton('전당 등록하기','hall-register',attr('clears',c.clears),'primary'),{kind:'mp-hall-register'});
      break;
    }
    case 'mp-hall-register':
      await mpCommand('hall.register',{clears:Number(button.dataset.clears)},{close:true,account:true,message:'우승 파티를 전당에 등록했어요.'});
      break;
    case 'mp-hall-challenge': openHallPicker(uid,Number(button.dataset.version)); break;
    case 'mp-hall-seen':
      if (await mpCommand('hall.seen',{seq:Number(button.dataset.seq)})) {
        mp.hallNotices=[]; mp.hallNoticeRead=false; renderInvites(); await refreshMultiplayer();
      }
      break;
    case 'mp-connect': await mpCommand('multiplayer.connect'); break;
    case 'mp-peer': await openPeerProfile(uid); break;
    case 'mp-copy': await copyFriendCode(); break;
    case 'mp-look': snapshotDraft(); mp.editing.look.variant=Number(variant); renderMultiplayer(); break;
    case 'mp-send-request':
      if (modal?.kind==='mp-request' && await mpCommand('friends.request',{code:modal.code},
        {close:true,directory:true,message:'친구 요청을 보냈어요.'})) $('mp-add')?.reset();
      break;
    case 'mp-friend-answer': await mpCommand('friends.'+(accept==='yes' ? 'accept' : 'decline'),{from},{directory:true}); break;
    case 'mp-challenge':
      showModal('대전 규칙',`<div class="mp-form"><strong>${peerLabel(uid)}</strong><label>레벨 규칙<span class="mp-select"><select id="mp-rule" title="자유는 원래 레벨로, Lv.50 맞춤은 레벨 50으로 겨뤄요.">
        ${Object.entries(mpRules).map(([id,name])=>'<option value="'+id+'"'+(id===mp.account.levelRule ? ' selected' : '')+'>'+name+'</option>').join('')}</select></span></label>
        ${mpButton('대전 신청','invite-battle',attr('uid',uid),'primary')}</div>`,{kind:'mp-rule'}); break;
    case 'mp-invite-battle': await sendInvite('battle',uid,$('mp-rule').value); break;
    case 'mp-invite-trade': await sendInvite('trade',uid); break;
    case 'mp-records': {
      const account=mp.account.uid;
      showModal('친구 전적','<p class="minor">전적을 불러오는 중…</p>',{kind:'mp-record',uid});
      try {
        const r=await request('records.get',{friendUid:uid});
        if (account===mp.account.uid && modal?.kind==='mp-record' && modal.uid===uid) replace('dialog-content',recordCard(uid,r));
      } catch (error) { if (modal?.kind==='mp-record' && modal.uid===uid) replace('dialog-content','<p>'+escapeHtml(mpProblem(error))+'</p>'); }
      break;
    }
    case 'mp-answer': {
      if (!mp.invites.some(i=>i.roomId===roomId && i.to===mp.account.uid && i.deadline>Date.now())) return;
      if (accept==='yes') mp.waitingRoom={kind,id:roomId,until:Date.now()+60000};
      if (!await mpCommand(kind+'.answer',{roomId,accept:accept==='yes'})) mp.waitingRoom=null;
      break;
    }
    case 'mp-room': openMpRoom(kind,roomId); break;
    case 'mp-pick':
      if (mp.picks.includes(uid)) mp.picks=mp.picks.filter(id=>id!==uid);
      else if (mp.picks.length<3) mp.picks.push(uid);
      renderBattle(); break;
    case 'mp-team': await mpCommand('battle.team',{roomId:mp.battleId,uids:[...mp.picks]}); break;
    case 'mp-forfeit': confirmModal('대전을 기권할까요?','기권패로 기록돼요.','mp-end',attr('room',roomId),'기권하기',{kind:'mp-forfeit'}); break;
    case 'mp-end': await mpCommand('battle.forfeit',{roomId},{close:true}); break;
    case 'mp-offer': {
      const chosen=$('mp-offer-select').value;
      if (!chosen) { showNotice('교환할 포켓몬을 골라 주세요.'); return; }
      await mpCommand('trade.offer',{roomId,uid:chosen}); break;
    }
    case 'mp-confirm-trade': await mpCommand('trade.confirm',{roomId,revision:Number(revision)}); break;
    case 'mp-cancel-trade': await mpCommand('trade.cancel',{roomId}); break;
    case 'mp-pending': await mpCommand('trade.pending',undefined,{message:'이 기기의 미수령 교환을 확인했어요.'}); break;
    case 'mp-claim':
      confirmModal('이 기기에서 받을까요?','다른 PC에서 아직 받지 않은 교환도 이 기기로 옮겨요.','mp-claim-confirm','','이 기기에서 받기',{kind:'mp-claim'}); break;
    case 'mp-claim-confirm': await mpCommand('trade.claim',{confirm:true},{close:true,message:'교환 수령을 요청했어요.'}); break;
  }
}
document.addEventListener('input',event=>{
  const form=event.target.form;
  if (form?.id!=='mp-profile' || !Object.hasOwn(mpLineNames,event.target.name)) return;
  const field=event.target;
  if (!event.isComposing) field.value=[...field.value].slice(0,30).join('');
  form.querySelector('[data-count="'+field.name+'"]').textContent=[...field.value].length+'/30';
});
document.addEventListener('change',event=>{
  const el=event.target;
  if (el.id==='mp-offer-select') mp.proposal={room:mp.tradeId,uid:el.value};
  if (el.form?.id==='mp-profile' && el.name==='job') { snapshotDraft(); renderMultiplayer(); }
  if (el.id==='mp-box-pick' && el.value && mp.picks.length<3) { mp.picks.push(el.value); renderBattle(); }
});
document.addEventListener('submit',async event=>{
  const form=event.target;
  if (!form.id.startsWith('mp-')) return;
  event.preventDefault();
  if (mp.busy || !form.reportValidity()) return;
  if (form.id!=='mp-login' && mpIsOffline()) { showNotice(mpOffline); return; }
  const data=Object.fromEntries(new FormData(form));
  switch (form.id) {
    case 'mp-login':
      await mpCommand('account.'+(event.submitter?.value==='signUp' ? 'signUp' : 'signIn'),data,{directory:true,account:true}); break;
    case 'mp-register': await mpCommand('profile.create',{name:data.name},{directory:true}); break;
    case 'mp-profile':
      snapshotDraft();
      await mpCommand('profile.update',{look:mp.editing.look,lines:mp.editing.lines,...(mp.editing.name!==mp.profile.name && {name:mp.editing.name})},
        {directory:true,saved:true,message:'프로필을 저장했어요.'}); break;
    case 'mp-add':
      await findFriend(data.code);
      break;
  }
});
