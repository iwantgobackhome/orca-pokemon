'use strict';

let teamOpponent = null, selectedTeam = [], logExpanded = false;
let megaChoice=null;
// Artwork from https://www.pokemon.co.jp/ex/megaevolution/assets/img/top/symbol.svg
const megaMark='<img class="mega-mark" data-mega-art alt="" draggable="false" src="../sprites/mega/symbol.svg">';
let autoTimer = 0, autoMatch = '';
const battlePanelId=crypto.getRandomValues(new Uint32Array(4)).join('-');
let battleLeaseTimer=0, battlePanelVisible=null, battlePageAway=false, battleFrameVisible=true;
let battleRefreshGeneration=0, battleRefreshing=false;
const difficultyNames = { easy:'쉬움', normal:'보통', hard:'어려움' };

function jobIcon(job) {
  if (job==='어나니머스') return '🎭';
  const jobs = [
    [/정원|새싹/,'🌱'], [/보안|파수꾼/,'🛡️'], [/조립|정비|세공/,'🛠️'], [/디자이너|프론트/,'🎨'],
    [/분석|색인|데이터/,'📊'], [/작가|리뷰|연구/,'📚'], [/추적|테스트/,'🔍'], [/백업|레거시|복구/,'💾'],
    [/클라우드|데브옵스|라우터/,'☁️'], [/음향/,'🎧'], [/배달|뱃사공/,'📦'], [/열관리|빌더/,'🔥'],
    [/인턴/,'🌟'], [/기획/,'🎮'], [/스레드/,'🧶'], [/기사/,'⏱️'], [/출시/,'🍬'],
  ];
  return jobs.find(([pattern])=>pattern.test(job))?.[1] ?? '💻';
}

const typeMarks = {
  fire:'M12 1c2 6 8 8 8 14a8 8 0 1 1-16 0c0-4 3-8 5-10 0 5 2 6 2 6s3-5 1-10z',
  water:'M12 1C10 6 4 11 4 15a8 8 0 0 0 16 0c0-4-6-9-8-14z',
  grass:'M3 19C0 6 12 3 22 2c-1 12-5 20-16 18l10-12z',
  electric:'M13 1 3 14h8l-2 9L22 9h-9l4-8z',
  ice:'M10 1h4v7l6-4 2 3-7 5 7 5-2 3-6-4v7h-4v-7l-6 4-2-3 7-5-7-5 2-3 6 4z',
  psychic:'M1 12Q12-4 23 12 12 28 1 12zm5 0a6 6 0 1 0 12 0 6 6 0 1 0-12 0zm3 0a3 3 0 1 1 6 0 3 3 0 1 1-6 0z',
  ghost:'M3 22V11a9 9 0 1 1 18 0v11l-5-3-4 3-4-3zm4-11v4h3v-4zm7 0v4h3v-4z',
  fighting:'M2 9h4v5h2V5h3v8h2V3h3v10h2V6h3v11l-5 5H8l-6-8z',
  rock:'M2 17 6 7l10-4 6 9-3 8-12 1z', ground:'m1 19 6-11 4 6 5-10 7 15zm3 2h17v2H4z',
  poison:'M4 9a8 8 0 1 1 16 0v4l-4 3v4h-3v-3h-2v3H8v-4l-4-3zm3 0v3h3V9zm7 0v3h3V9z',
  flying:'M2 19C4 7 12 5 23 3l-4 6-9 4 7-1-4 5-7 1-2 4z',
  bug:'m5 2 5 4h4l5-4 1 2-4 4 3 4-1 7-5 3V12h-2v10l-5-3-1-7 3-4-4-4z',
  dragon:'M2 20 8 12l-3 1 2-6 8-5-1 5 5-2 3 6-7 3-5 7z',
  dark:'M18 2a10 10 0 1 0 4 16C11 21 8 8 18 2z',
  steel:'M6 3h12l5 9-5 9H6l-5-9zm2 9a4 4 0 1 0 8 0 4 4 0 1 0-8 0z',
  fairy:'m12 1 3 8 8 3-8 3-3 8-3-8-8-3 8-3z',
  normal:'m12 2 3 6 7-1-4 6 3 7-8-2-6 5v-8l-6-4 8-2z',
};
function mark(type) {
  return `<svg class="type-mark" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${typeMarks[type] ?? typeMarks.normal}"/></svg>`;
}
function portrait(row,pose='idle') {
  const url=trainerArtUrl(row,pose);
  const image=url ? `<img alt="" draggable="false" src="${escapeHtml(url)}" data-trainer-art>` : '';
  return `<span aria-hidden="true" class="trainer-portrait" data-pose="${pose}" data-icon="${jobIcon(row.className)}">${image}</span>`;
}
// Some isolated frames accept data: images only. Reuse the shipped PNG if the frame can read it.
const battleImageData=new Map();
document.addEventListener('error',async event=>{
  const image=event.target;
  if (!(image instanceof HTMLImageElement) || !image.matches('[data-trainer-art],[data-mega-art]')) return;
  const source=image.closest('picture')?.querySelector('source');
  const animated=source && matchMedia(source.media).matches;
  const url=animated ? source.getAttribute('srcset') : image.getAttribute('src');
  if (url.startsWith('data:')) { image.remove(); return; }
  if (!battleImageData.has(url)) {
    if (battleImageData.size>=48) battleImageData.delete(battleImageData.keys().next().value);
    const read=url==='../sprites/mega/symbol.svg'
      ? request('isekai.image',{kind:'symbol'}).then(result=>'data:image/svg+xml;base64,'+result.data)
      : fetch(url).then(async response=>{
      if (!response.ok) return '';
      const blob=await response.blob();
      return new Promise(resolve=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result); reader.onerror=()=>resolve('');
        reader.readAsDataURL(blob);
      });
    });
    battleImageData.set(url,read.catch(()=>''));
  }
  const data=await battleImageData.get(url);
  if (!image.isConnected) return;
  if (data && animated) source.srcset=data;
  else if (data) image.src=data;
  else if (animated) source.remove();
  else image.remove();
},true);
function remainingDaily(board) {
  return 3-Object.values(board.results).filter(result=>result==='won' || result==='exhausted').length;
}
function updateBattleBadge() {
  const node=$('battle-badge'), board=game?.battleBoard, b=game?.battle;
  const value=b ? (['won','lost'].includes(b.phase) ? '✓' : '•') : board && remainingDaily(board);
  node.hidden=!value;
  node.dataset.value=value || '';
  node.parentElement.setAttribute('aria-label','배틀'+(b ? (value==='✓' ? ', 결과 보기' : ', 진행 중') : value ? ', 오늘 남은 도전 '+value+'명' : ''));
}
function opponentButton(row,body,css,label='') {
  const description=[label,row.reason].filter(Boolean).join(' · ');
  return `<button type="button" class="${css}" data-action="battle-choose"${attr('id',row.id)}${attr('type',row.theme)}
    ${label ? 'aria-label="'+escapeHtml(description)+'"' : ''} ${disabled(!row.available)} title="${escapeHtml(description)}">${body}</button>`;
}
function lossNotice(row) { return '패배 시 최대 '+row.lossCap+'코인을 잃어요.'; }
function ambushCard() {
  const a=game.state.ambush;
  if (!a) return '';
  const row=game.battleBoard?.opponents.find(r=>r.id===a.id);
  return `<section class="ambush-card">
    <div class="ambush-heading">${portrait({id:a.id,className:a.className,name:a.agent})}
      <div><h3>어나니머스가 나타났다!</h3>
        <p>${escapeHtml(a.tierLabel)} ${escapeHtml(a.agent)} <span data-ambush-clock>${clockText(a.expiresAt)} 남음</span></p></div>
    </div>
    <div class="ambush-response">
      <p>승리 상금 ${a.prize}P<br>만료 시 잔액 −10% <span>(최대 ${a.tollCap}P)</span></p>
      ${btn('맞서기','battle-choose',attr('id',a.id),'primary',!row?.available || pendingAction)}
    </div>
    ${row?.reason ? '<p class="ambush-reason">'+escapeHtml(row.reason)+'</p>' : ''}</section>`;
}
function hostageCards() {
  const captives=Object.values(game.state.box).filter(p=>p.encrypted);
  if (!captives?.length) return '';
  return '<section class="battle-block hostage-list">'+titleRow('🔒 암호화된 포켓몬',countTag(captives.length+'마리'))+
    captives.map(p=>'<div>'+encryptedArt(p)+'<span><strong>'+escapeHtml(p.encrypted.name)+'</strong> · Lv.??'+lockDetails(p)+'</span></div>').join('')+'</section>';
}
function trainerCard(row,result) {
  const stars={easy:1,normal:2,hard:3}[row.difficulty];
  const status={won:'승리',lost:'재도전',exhausted:'패배'}[result];
  const label=[row.className+' '+row.name,difficultyNames[row.difficulty],typeNames[row.theme]+' 타입',
    '상대 Lv. '+row.levels.join(' / '),'상금 '+row.prize+'P',lossNotice(row),status].filter(Boolean).join(' · ');
  return opponentButton(row,`<span class="portrait-window">${portrait(row)}</span>
    <span class="trainer-card-copy"><small>${escapeHtml(row.className)}</small><strong>${escapeHtml(row.name)}</strong></span>
    ${status ? '<span class="card-status">'+status+'</span>' : ''}
    <span class="prize"><b>${row.prize}<small>P</small></b>
    <span class="trainer-rank" aria-hidden="true"><i>${'★'.repeat(stars)}</i>${mark(row.theme)}</span></span>`, 'opponent-row',label);
}
function charge(value) {
  return `<div class="battle-charge ${value===100 ? 'ready' : ''}"><div><strong>ϟ 필살기 게이지</strong><b>${value}<small> / 100</small></b></div>
    <div class="charge-track" role="progressbar" aria-label="필살기 게이지" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${value}"><i style="width:${value}%"></i></div>
    <small>코딩할 때 도구 호출과 토큰 사용으로 충전돼요.</small></div>`;
}
function legendCard(row) {
  const label=[row.title+' '+row.name,typeNames[row.theme]+' 타입',row.defeated && '격파',
    !row.silhouette && 'Lv. '+row.level,!row.silhouette && '상금 '+row.prize+'P',!row.silhouette && lossNotice(row)].filter(Boolean).join(' · ');
  return opponentButton(row,`<span class="legend-art">${portrait(row)}</span>
    <span class="legend-copy"><small>${escapeHtml(row.title)}</small><strong>${escapeHtml(row.name)}</strong></span>
    ${row.defeated ? '<span class="card-status">격파</span>' : ''}<span class="prize"><b>${row.silhouette ? '잠김' : row.prize+'<small>P</small>'}</b>
    ${mark(row.theme)}</span>`, 'legend-card'+(row.silhouette ? ' silhouette' : ''),label);
}
function leagueRosterCard(league) {
  if (!league.roster) return '';
  const sprites=league.roster.map(uid=>{
    const p=game.state.box[uid], name=p.encrypted?.name ?? shinyName(memberName(p),p.shiny);
    return '<li aria-label="'+escapeHtml(name)+'" title="'+escapeHtml(name)+'">'+(p.encrypted ? encryptedArt(p) : art(p.speciesId,'',p.shiny,p.appearance?.artId ?? p.artId))+'</li>';
  }).join('');
  const short=league.roster.filter(eligibleTeamMember).length<3;
  return '<div class="league-run-card"><strong>리그 도전 중 · '+league.eliteWins+'/5 연승</strong>'+
    '<ul aria-label="리그 명단">'+sprites+'</ul>'+
    (short ? '<p>출전 가능한 멤버가 3마리 미만이에요. 리그를 포기해 주세요.</p>' : '')+
    btn('리그 포기','battle-league-forfeit')+'</div>';
}
function battleList(board) {
  const {opponents,league,results}=board;
  const finalBoss=opponents.find(row=>row.finalBoss);
  const trainers=opponents.filter(r=>r.mode==='trainer'), gyms=opponents.filter(r=>r.mode==='gym');
  const next=gyms[league.badges], run=opponents.filter(r=>r.mode==='elite' || r.mode==='champion');
  const medals=gyms.map((row,i)=>{
    const earned=i<league.badges, status=earned ? '획득' : next===row ? '다음 도전' : '잠김';
    return opponentButton(row,`<span class="gym-medal">${mark(row.theme)}</span><small>${escapeHtml(row.badge.replace(/ 배지$/,''))}</small>`,
      'gym-card '+(earned ? 'earned' : next===row ? 'next' : 'locked'),row.title+' · '+row.badge+' · '+status+' · '+lossNotice(row));
  }).join('');
  const path=run.map((row,i)=>opponentButton(row,`<span class="league-face">${portrait(row)}</span><small>${escapeHtml(row.name)}</small>
    <b>${i<league.eliteWins ? '승리' : row.available ? '도전 ›' : 'Lv.'+row.level}</b>`,
    'league-row '+(i<league.eliteWins ? 'cleared' : ''),row.title+' '+row.name+' · Lv. '+row.level+' · '+lossNotice(row))).join('');
  return `<header class="battle-head board-head"><h2>배틀 아레나</h2>${charge(board.gauge)}</header>
    ${ambushCard()}${hostageCards()}
    ${friendBattleLinks()}
    ${game.state.party.length<3 ? '<p class="battle-help">출전하려면 파티에 포켓몬 3마리가 필요해요. '+nav('파티 보기','party')+'</p>' : ''}
    <section class="battle-block">${titleRow('오늘의 트레이너',countTag(remainingDaily(board)+'명 남음'))}
    <div class="trainer-deck">${trainers.map(r=>trainerCard(r,results[r.difficulty])).join('')}</div></section>
    <section class="battle-block">${titleRow('체육관 배지',countTag(league.badges+' / 8'))}
    <div class="badge-case">${medals}</div>
    ${next ? opponentButton(next,`<span class="portrait-window">${portrait(next)}</span><span class="trainer-card-copy"><small>다음 · ${escapeHtml(next.title)}</small><strong>관장 ${escapeHtml(next.name)}</strong></span>
      <span class="prize"><b>${next.prize}<small>P</small></b>${mark(next.theme)}</span>`,'next-gym',
      '다음 '+next.title+' · 관장 '+next.name+' · '+typeNames[next.theme]+' 타입 · Lv. '+next.level+' · 상금 '+next.prize+'P · '+lossNotice(next)) : ''}</section>
    <section class="battle-block" id="league-run">${titleRow('사천왕과 챔피언',league.roster ? '' : countTag(league.eliteWins+' / 5 연승'))}${leagueRosterCard(league)}
    <div class="league-path">${path}</div><p class="battle-help">${league.badges<8 ? '배지 8개를 모으면 리그 5연전이 열려요.' : board.clearedThisWeek ? '이번 주 클리어 · 다음 주 월요일 재도전' : '리그 '+league.clears+'회 클리어 · 패배하면 첫 상대부터 다시 시작해요.'}</p></section>
    <section class="battle-block" id="arena-hall" aria-label="명예의 전당"></section>
    <section class="battle-block legend-section">${titleRow('전설의 트레이너',countTag('이번 주'))}
    <div class="legend-deck">${opponents.filter(row=>row.mode==='legend' && !row.finalBoss).map(legendCard).join('')}</div></section>
    ${finalBoss ? `<section class="battle-block final-legend-section">${titleRow('마지막 도전',countTag(finalBoss.silhouette ? '잠김' : '상시'))}
    <div class="legend-deck">${legendCard(finalBoss)}</div><p class="battle-help">${escapeHtml(finalBoss.reason || '매주 첫 승리 상금 1,000코인')}</p></section>` : ''}`;
}
function trainerQuote(row,line,pose='idle',tierLabel=row.tierLabel) {
  return `<div class="battle-quote"${attr('type',row.theme)}>${portrait(row,pose)}<div><small>${jobIcon(row.className)} ${escapeHtml(row.className)}</small>
    <strong>${tierLabel ? escapeHtml(tierLabel)+' ' : ''}${escapeHtml(row.name)}${trainerTitle(row.trainerTitle,row.titleTier)}</strong><p>“${escapeHtml(line)}”</p></div></div>`;
}
function eligibleTeamMember(uid) {
  const member=game.state.box[uid];
  return !!member && !member.encrypted && !game.state.training?.runs.some(run=>run.uid===uid);
}
function teamPool(row) {
  return (row.mode==='elite' || row.mode==='champion' ? game.battleBoard.league.roster : null) ?? game.state.party;
}
function chooseBattleTeam(row) {
  if (!row) return;
  teamOpponent=row;
  selectedTeam=teamPool(row).filter(uid=>eligibleTeamMember(uid) && (row.mode!=='hall' || game.state.box[uid].multiplayerEligible)).slice(0,3);
  logExpanded=false;
  navigate('battle');
  $('battle').focus({preventScroll:true});
}
function teamPicker(row) {
  const pool=teamPool(row);
  selectedTeam=selectedTeam.filter(uid=>pool.includes(uid) && eligibleTeamMember(uid) && (row.mode!=='hall' || game.state.box[uid].multiplayerEligible));
  const choices=pool.map(uid=>{
    const p=game.state.box[uid], order=selectedTeam.indexOf(uid);
    if(p.encrypted)return '<button class="team-choice" type="button" disabled>'+encryptedArt(p)+'<span>'+escapeHtml(p.encrypted.name)+'<small>Lv.?? · 암호화됨</small></span></button>';
    const unsigned=row.mode==='hall' && !p.multiplayerEligible;
    const eligible=!unsigned && eligibleTeamMember(uid);
    return `<button type="button" class="team-choice" data-action="battle-pick"${attr('uid',uid)} aria-pressed="${order>=0}"
      ${disabled(!eligible || order<0 && selectedTeam.length===3 || pendingAction)}>${art(p.speciesId,'',p.shiny,p.appearance?.artId ?? p.artId)}
      <span><strong>${escapeHtml(memberName(p))}</strong><small>Lv. ${p.level}${p.shiny ? ' <span class="shiny-chip">이로치</span>' : ''}</small></span><b>${unsigned ? '교환·대전 불가' : !eligible ? '수련 중' : order<0 ? '＋' : order+1}</b></button>`;
  }).join('');
  return titleRow('출전 팀 선택',countTag(selectedTeam.length+'/3'))+teamOpponentPreview(row)+
    ((row.mode==='elite' || row.mode==='champion') && !game.battleBoard.league.roster ? '<p class="battle-help">이번 경기를 시작하면 현재 파티가 리그 5연전 명단으로 고정돼요.</p>' : '')+
    '<p class="battle-help">파티에서 3마리를 고르세요. 먼저 고른 포켓몬이 선두에 서요.</p><div class="team-grid">'+choices+
    '</div><div class="battle-footer">'+btn('목록으로','battle-back','','',pendingAction)+btn('배틀 시작','battle-start','','primary',!row.available || selectedTeam.length!==3 || pendingAction)+'</div>';
}
function teamOpponentPreview(row) {
  if (row.mode==='hall') {
    return '<section class="hall-team-preview" aria-label="전당 수비 파티">'+
      trainerQuote({...row,className:'전당 트레이너',trainerTitle:row.title},row.lines.greeting)+peerParty(row.party)+
      '<p class="battle-help">수비 출전 명단은 배틀을 시작하면 공개돼요.</p></section>'+
      '<p class="battle-stakes"><strong>각 파티에 처음 이기면 120P</strong><span>패배해도 코인은 줄지 않아요.</span></p>';
  }
  const levels=row.mode==='trainer' ? selectedTeam.map(uid=>Math.max(1,Math.min(100,game.state.box[uid].level+row.levelOffset))).sort((a,b)=>a-b) : row.levels;
  const preview=row.mode==='trainer' && selectedTeam.length<3 ? '3마리를 고르면 상대 레벨이 정해져요.' : '상대 Lv. '+levels.join(' / ');
  const raid=row.mode==='anonymous';
  const enemies=raid ? '<ul class="ambush-roster">'+game.state.ambush.party.map(p=>'<li>'+art(p.speciesId,'',p.shiny,p.appearance?.artId ?? p.artId)+'<span>'+
    escapeHtml(shinyName(p.name,p.shiny))+' · Lv. '+p.level+(p.hostage ? '<small>(원래 트레이너: 나)</small>' : '')+'</span></li>').join('')+'</ul>' : '';
  return trainerQuote(row,row.greeting)+
    enemies+'<p class="battle-stakes"><strong>'+preview+'</strong><span>승리 상금 '+row.prize+'P'+(raid ? ' · 탈취한 좌표' : '')+
    ' · 패배 시 잔액의 10%</span><span>'+lossNotice(row)+(raid ? ' 앞면이 나오면 동행을 포함한 출전 멤버 한 마리의 파일이 암호화돼요.' : '')+'</span></p>'+
    '<details class="battle-help"><summary>KO 경험치 안내</summary>상대를 쓰러뜨린 포켓몬은 경험치를 전부, 살아 있는 팀원은 절반을 받아요. 코딩 경험치가 쌓이면 오늘의 KO 보상이 커져요. 하루 4번째 KO부터 상한이 줄고, 10번째부터는 소량을 받아요.</details>';
}
function battleSprite(p,side,still=false) {
  const image=art(p.speciesId,'',p.shiny,p.appearance?.artId ?? p.artId);
  const formArt=p.battleForm ?? p.artId;
  const megaKey=p.megaArtId ?? Number(p.speciesId)+'-'+p.mega;
  const mega=Object.hasOwn(battleMegaSpan,megaKey);
  const span=battleMegaSpan[megaKey] ?? battleFormSpan[formArt] ?? battleSpeciesSpan[p.speciesId] ?? 100;
  const picture='<picture style="--battle-span:'+span+'cqmin">';
  if (mega || Number.isInteger(formArt)) {
    const back=side==='ally', facing=back ? 'back' : 'front';
    const directory='battle'+(back ? '-back' : '')+(p.shiny ? '-shiny' : '');
    const path=mega ? '../sprites/mega/'+(back ? 'back/' : '')+(p.shiny ? 'shiny/' : 'normal/')+megaKey
      : '../sprites/'+directory+'/forms/'+formArt;
    const source=(poster,media)=>`<source data-form-art="${mega ? (p.megaArtId ?? p.mega) : formArt}" data-facing="${facing}" ${back ? 'data-battle-back ' : ''}data-still="${poster}" media="${media}" srcset="${path}${poster ? '-still' : ''}.webp">`;
    return picture+(still ? source(true,'all') : source(false,'(prefers-reduced-motion: no-preference)')+source(true,'(prefers-reduced-motion: reduce)'))+image+'</picture>';
  }
  if (side==='ally') {
    const path='../sprites/battle-back'+(p.shiny ? '-shiny' : '')+'/'+Number(p.speciesId);
    const rear=(poster,media)=>`<source data-battle-back data-still="${poster}" media="${media}" srcset="${path}${poster ? '-still' : ''}.webp">`;
    return picture+(still ? '' : rear(false,'(prefers-reduced-motion: no-preference)'))+rear(true,'all')+image+'</picture>';
  }
  if (still) return image;
  return picture+`<source media="(prefers-reduced-motion: no-preference)" srcset="../sprites/battle${p.shiny ? '-shiny' : ''}/${Number(p.speciesId)}.webp">`+image+'</picture>';
}
function hpColor(hp,max) { return hp/max>.5 ? 'green' : hp/max>.2 ? 'yellow' : 'red'; }
function poolIcons(pool,selected) {
  return '<span class="type-pool" role="img" aria-label="타입 목록 '+pool.map(t=>typeNames[t]).join(', ')+'">'+pool.map(type=>
    '<span class="pool-icon'+(type===selected ? ' selected' : '')+'"'+attr('type',type)+' title="'+typeNames[type]+'">'+mark(type)+'</span>'
  ).join('')+'</span>';
}
function fighterAffinity(p) {
  return tagList(p.types)+(p.typePool ? poolIcons(p.typePool,p.activeType) : '');
}
function fighterPlate(p,remaining,side) {
  const xp=side==='ally' && p.exp!==undefined ? `<div class="plate-exp"><span>EXP</span><div role="progressbar" aria-label="${escapeHtml(p.name)} 경험치" aria-valuemin="0" aria-valuemax="${p.nextLevelExp ?? 1}" aria-valuenow="${p.nextLevelExp ? p.exp : 1}" class="exp-track"><i style="transform:scaleX(${p.nextLevelExp ? p.exp/p.nextLevelExp : 1})"></i></div></div>` : '';
  return `<div class="fighter-plate ${side}"><div class="fighter-name${p.mega ? ' mega-name' : ''}"><strong${p.abilityName ? ' title="특성 · '+escapeHtml(p.abilityName)+'"' : ''}>${escapeHtml(shinyName(p.name,p.shiny))}</strong><small>Lv.${p.level}</small></div>
    ${p.hostage ? '<small class="hostage-owner">(원래 트레이너: 나)</small>' : ''}
    <div class="fighter-types"><span class="fighter-affinity">${fighterAffinity(p)}</span><span class="team-balls" aria-label="남은 포켓몬 ${remaining}마리">${[1,2,3].map(i=>'<i class="pokeball '+(i>remaining ? 'spent' : '')+'"></i>').join('')}</span></div>
    <div class="hp-track" role="progressbar" aria-label="${escapeHtml(p.name)} HP" aria-valuemin="0" aria-valuemax="${p.maxHp}" aria-valuenow="${p.hp}" data-color="${hpColor(p.hp,p.maxHp)}" style="--hp:${p.hp/p.maxHp}"><i></i><b></b></div>
    ${side==='ally' ? '<span class="hp-number">HP <b>'+p.hp+'</b> / <span>'+p.maxHp+'</span></span>' : ''}${xp}</div>`;
}
function battleLog(b) {
  return `<details class="battle-log" ${logExpanded ? 'open' : ''}><summary>배틀 기록 <small>${b.log.length}줄</small></summary>
    <ol>${b.log.slice().reverse().map(line=>'<li>'+escapeHtml(line)+'</li>').join('')}</ol></details>`;
}
function battleResult(b) {
  const won=b.phase==='won', {reward,opponent}=b, league=game.battleBoard.league;
  const progress=b.mode==='gym' && won ? opponent.badge+' 보유 · 배지 '+league.badges+'/8' :
    ['elite','champion'].includes(b.mode) ? '리그 '+league.clears+'회 클리어 · 현재 '+league.eliteWins+'연승' : '';
  const stats=reward ? [['팀 경험치',reward.totalExp,'','+'],
    ['레벨 업',reward.levelsGained,'회',''],['친밀도',reward.friendshipPerMember,'','+'],
    won ? ['상금',reward.coins,'P','+'] : ['잃은 돈',reward.coinsLost,'P','−']].filter(([,value])=>value>0) : [];
  const raidLines=b.outcome ?? [];
  return `<header class="battle-result ${b.phase}"><div class="result-emblem" aria-hidden="true">${won ? '✦' : '❖'}</div>
    <h2>${won ? '배틀 승리!' : '배틀 패배'}</h2><p>${escapeHtml(opponent.title)} · ${escapeHtml(opponent.name)}</p>
    <div class="result-team">${b.members.map(p=>game.state.box[p.uid]?.encrypted ? encryptedArt(game.state.box[p.uid]) : art(p.speciesId,'',p.shiny,p.appearance?.artId ?? p.artId)).join('')}</div></header>
    ${trainerQuote(opponent,won ? opponent.lines.defeat : opponent.lines.victory,won ? 'lose' : 'idle',b.tierLabel)}
    <section class="battle-payout">${titleRow(won ? '승리 보상' : '배틀 정산')}
    ${stats.length ? '<dl class="battle-rewards">'+stats.map(([k,v,s,sign])=>`<div class="${sign==='−' ? 'loss-amount' : ''}"><dt${k==='친밀도' ? ' title="참가한 포켓몬 한 마리당"' : ''}>${k}</dt><dd>${sign}<b data-total="${v}">${v}</b>${s}</dd></div>`).join('')+'</dl>' : '<small>'+escapeHtml(b.mode==='hall' ? (reward ? '전당 도전 기록을 확인했어요.' : '전당 기록 전송 대기 · 연결되면 첫 승리 상금을 정산해요.') : game.state.lastResult?.message ?? '획득한 보상이 없어요.')+'</small>'}
    ${b.mode==='champion' && won ? hallRegisterButton() : ''}
    ${raidLines.map(line=>'<p>'+escapeHtml(line)+'</p>').join('')}
    ${won && b.mode==='anonymous' ? '<p>탈취한 좌표 · 남은 조우 '+game.state.coordinates+'회</p>' : ''}
    ${progress ? '<p>'+escapeHtml(progress)+'</p>' : ''}</section>${btn('결과 닫기','battle-dismiss','','primary dismiss-battle',pendingAction)}${battleLog(b)}`;
}
function benchMember(p,choice) {
  const level=choice?.level ?? p.level;
  return battleSprite(p,'ally',true)+'<span class="bench-copy"><strong>'+escapeHtml(p.name)+'</strong><span class="sr-only"> 교체</span>'+
    (p.shiny ? '<span class="shiny-chip">이로치</span>' : '')+(choice ? tagList(choice.types) : '')+'</span>'+
    '<small>'+(level!=null ? 'Lv.'+level+' · ' : '')+(p.hp ? 'HP '+p.hp+'/'+p.maxHp : '기절')+'</small>';
}
function battleBench(members,active,locked,choices) {
  const cards=members.map((p,slot)=>{
    if (slot===active) return '';
    const choice=choices?.find(candidate=>candidate.slot===slot);
    return `<button type="button" data-action="battle-${choices ? 'replace' : 'slot'}"${attr('slot',slot)}${disabled(locked || !p.hp || (choices && !choice))}>
      ${benchMember(p,choice)}</button>`;
  }).join('');
  return `<div class="battle-bench${choices ? ' choosing' : ''}">
    ${choices ? '<p class="battle-help" id="replacement-prompt" role="status">다음에 내보낼 포켓몬을 골라 주세요.</p>' : ''}
    <div class="switch-team${choices ? ' replacement-team' : ''}" role="group" ${choices ? 'aria-labelledby="replacement-prompt"' : 'aria-label="대기 포켓몬"'}>${cards}</div></div>`;
}
function matchupHint(factor) {
  return factor===0 ? '없음' : factor>1 ? '굉장' : factor<1 ? '별로' : '보통';
}
function ultimateButton(b,manual) {
  const ready=b.gauge===100, hint=b.ultimateHint;
  const name=ready && !manual ? '필살기 사용' : '필살기';
  const factor=hint && matchupHint(hint.effectiveness);
  const info=hint ? ', '+typeNames[hint.moveType]+' 타입, 효과 '+factor+(hint.resonant ? ', 공명' : '') : '';
  const title=hint ? typeNames[hint.moveType]+' 필살기 · 유리한 내 타입을 고르고 방어 중에도 절반의 피해를 줘요.'+
    (b.mode==='friend' ? '' : '\n✦ 평소보다 사용 비중이 가장 많이 늘어난 도구의 공명 타입과 맞으면 피해가 1.2배예요.') : name;
  const icon=hint ? '<span class="ultimate-type'+(hint.resonant ? ' resonant' : '')+'"'+attr('type',hint.moveType)+'>'+mark(hint.moveType)+'</span>' : '';
  return `<button class="ultimate-button${ready ? ' ready' : ''}" type="button" data-action="battle-ultimate" style="--charge:${b.gauge}%"
    title="${title}" aria-label="${name}, 게이지 ${b.gauge}/100${info}"${disabled(manual || !ready)}>
    <span class="ultimate-label">${icon}필살기${hint ? '<span class="ultimate-hint">'+factor+'</span>' : ''} <small>${b.gauge}/100</small></span></button>`;
}
function battleControls(b,friend,locked) {
  if (b.replacementChoices?.length) return battleBench(b.members,b.active,locked,b.replacementChoices);
  const manual=locked || b.auto || !!friend?.waiting;
  const chosen=b.ally.bestAttack;
  const form=selectedMega(b);
  const hints=form?.moveHints ?? b.moveHints;
  const moves=(chosen ? [chosen.moveType] : hints ? Object.keys(hints) : form?.types ?? b.ally.types).map(type=>{
    const factor=chosen?.effectiveness ?? (form?.moveHints ?? b.moveHints)?.[type] ?? 1;
    const hint=matchupHint(factor);
    const ability=form ? form.ability : b.ally.ability;
    const actual=type==='normal' && ability==='dragonize' ? 'dragon' : type==='normal' && ability==='mega-sol' ? 'fire' : type;
    return `<button class="typed-move" type="button" data-action="battle-attack"${attr('type',actual)}${attr('move',type)}${disabled(manual)}>
      ${mark(actual)}<span>${chosen ? '심판의 기술' : actual!==type ? (ability==='mega-sol' ? '웨더볼' : '노말 → 드래곤') : typeNames[type]+' 기술'}<small>${chosen ? typeNames[type]+' · ' : ''}<span class="sr-only">효과 </span>${hint}</small></span>
      ${chosen ? poolIcons(b.ally.typePool,type) : ''}</button>`;
  }).join('');
  const guards=b.guardsLeft ?? 0, guardNote=guards ? '이번 배틀에 방어 '+guards+'회 남음' : '이번 배틀의 방어 2회를 모두 사용했어요.';
  const choices=b.megaOptions?.map(option=>`<button type="button" title="메가진화 가능" aria-label="${escapeHtml(option.name)} 선택" aria-pressed="${option===form}" data-action="battle-mega"${attr('stone',option.stone)}${disabled(manual)}>
    ${megaMark}메가진화${option.stone==='mega' ? (b.megaOptions.length>1 ? ' 일반' : '') : ' '+option.stone.toUpperCase()}</button>`).join('') ||
    (b.megaUsed ? '<button type="button" disabled>'+megaMark+'메가진화 사용 완료</button>' : '');
  return `${choices ? '<div class="mega-choices" role="group" aria-label="이번 턴 메가진화">'+choices+'</div>' : ''}<div class="battle-moves">${moves}</div>
    <div class="battle-support">${ultimateButton(form ? {...b,ultimateHint:form.ultimateHint} : b,manual)}
      <button type="button" data-action="battle-guard" title="${guardNote}" aria-label="방어, ${guardNote}"${disabled(manual || !guards)}>방어 <small>${guards}회 남음</small></button></div>
    ${battleBench(b.members,b.active,manual)}`;
}
function activeBattle(b,friend) {
  const locked=!!battlePlayback || pendingAction || !!friend?.locked;
  const environment=game.state.environment;
  const scene=fieldScene(b.weather ? {...environment,weather:b.weather} : environment,game.state.settings?.weather);
  const units=['foe','ally'].map(side=>`<div class="perch ${side}"></div><div class="fighter-art ${side}"${b[side].activeType ? attr('type',b[side].activeType) : ''}${b[side].hp ? '' : ' style="opacity:0"'}>${battleSprite(b[side],side)}</div>
    ${fighterPlate(side==='ally' ? {...b.ally,...b.members[b.active]} : b.foe,b[side+'Remaining'],side)}`).join('');
  return `<div class="battle-heading"><h2>${escapeHtml(b.title)}</h2><span title="${escapeHtml(b.opponent.name)}">${jobIcon(b.opponent.className)} ${b.tierLabel ? escapeHtml(b.tierLabel)+' ' : ''}${escapeHtml(b.opponent.name)}${trainerTitle(b.opponent.trainerTitle,b.opponent.titleTier)}</span></div>
    ${b.defenders ? '<section class="hall-picked"><strong>수비 출전 명단</strong>'+peerParty(b.defenders)+'</section>' : ''}
    <div class="battle-field"><div class="battle-arena wild"${scene.attrs}>${scene.landscape}${units}<div class="fx-layer" aria-hidden="true"></div></div>
    <div class="battle-caption"><span aria-hidden="true">▸</span><span class="caption-text" aria-hidden="true">${escapeHtml(b.lastLine)}</span><span class="sr-only" role="status">${escapeHtml(b.lastLine)}</span></div></div>
    <div class="battle-controls">${battleControls(b,friend,locked)}</div>
    <div class="battle-tools"><div class="battle-settings"><button type="button" data-action="battle-toggle" aria-pressed="${b.auto}"${disabled(locked)}><i></i>자동 전투</button>
    <button type="button" data-action="battle-speed" aria-pressed="${battleFast}"${disabled(locked)}>연출 ${battleFast ? '빠르게' : '보통'}</button></div>${battleLog(b)}</div>`;
}
// Keep the original release time when a snapshot, tab visit or control remounts the arena.
const visibleFighters=new Map();
function showFighterGlint(id,side,identity,fighter,unit,entering=false) {
  if (!visibleFighters.has(id)) {
    visibleFighters.set(id,{});
    if (visibleFighters.size>16) visibleFighters.delete(visibleFighters.keys().next().value);
  }
  const sides=visibleFighters.get(id), previous=sides[side], now=performance.now();
  const shiny=!!fighter.shiny && fighter.hp>0;
  if (entering || previous?.identity!==identity || previous?.shiny!==shiny)
    sides[side]={identity,shiny,at:now};
  const elapsed=now-sides[side].at;
  if (shiny && elapsed<shinyCueMs && !unit.querySelector('.shiny-fx')) playShinyCue(unit,false,elapsed);
}
function showBattleGlints(b) {
  for (const side of ['foe','ally'])
    showFighterGlint(b.id,side,side==='ally' ? b.active : b.foe.speciesId,b[side],$('battle').querySelector('.fighter-art.'+side));
}
function renderBattle() {
  const board=game.battleBoard;
  if (mp.battleId && mp.battles.has(mp.battleId)) { renderFriendBattle(); return; }
  if (battlePlayback && (battlePlayback.friend || game.battle?.id!==battlePlayback.after.id || game.battle.seq!==battlePlayback.after.seq)) stopBattlePlayback();
  if (battlePlayback?.mounted) return;
  if (!board) { replace('battle','<div class="empty">첫 파트너를 고르면 배틀이 열려요. '+nav('탐험으로','home')+'</div>'); return; }
  const replay=battlePlayback, b=replay?.before ?? game.battle;
  if (teamOpponent?.mode==='hall') {
    if (teamOpponent.viewer!==mp.account?.uid || !hallAvailable()) teamOpponent=null;
  } else if (teamOpponent) {
    teamOpponent=board.opponents.find(row=>row.id===teamOpponent.id && row.available) ?? null;
  }
  if (b && !['won','lost'].includes(b.phase)) teamOpponent=null;
  replace('battle',teamOpponent ? teamPicker(teamOpponent) : b ? (['won','lost'].includes(b.phase) ? battleResult(b) : activeBattle(b))+
    (replay ? '' : leagueRosterCard(board.league)+ambushCard()+hostageCards()+friendBattleLinks()) : battleList(board));
  if (teamOpponent?.mode==='hall' && mp.busy) multiplayerBusyControls();
  if (!teamOpponent && !b) renderArenaHall();
  const log=$('battle').querySelector('.battle-log');
  if (log) log.ontoggle=()=>{ if (log.isConnected) logExpanded=log.open; };
  if (replay) { replay.mounted=true; void playBattleSequence(replay); }
  else if (b && !teamOpponent && ['intro','turn'].includes(b.phase)) showBattleGlints(b);
}
function selectedMega(b) {
  if (megaChoice?.id===b.id && megaChoice.seq===b.seq && megaChoice.active===b.active)
    return b.megaOptions?.find(option=>option.stone===megaChoice.stone);
}
function toggleMega(b,stone) {
  if (!b?.megaOptions?.some(option=>option.stone===stone)) return;
  megaChoice=selectedMega(b)?.stone===stone ? null : {id:b.id,seq:b.seq,active:b.active,stone};
  renderBattle();
}
function withSelectedMega(b,action) {
  const form=selectedMega(b);
  return form && ['attack','guard','ultimate'].includes(action.type) ? {...action,mega:form.stone} : action;
}
function sendMove(action) {
  const b=game?.battle;
  if (!b || battlePlayback) return;
  void act({type:'battle.act',id:b.id,seq:b.seq,action:withSelectedMega(b,action)});
}
function handleBattleButton(button) {
  if (mp.battleId && mp.battles.has(mp.battleId)) { void friendBattleButton(button); return; }
  if (pendingAction || battlePlayback || !game?.battleBoard || button.disabled) return;
  const {action,id,uid,move,slot}=button.dataset;
  switch (action) {
    case 'battle-league-forfeit':
      confirmModal('리그 도전을 포기할까요?','현재 연승 기록이 초기화되고 파티를 다시 편성할 수 있어요.','battle-league-forfeit-confirm','','리그 포기',{kind:'league-forfeit'}); break;
    case 'battle-league-forfeit-confirm':
      if (modal?.kind==='league-forfeit') void act({type:'league.forfeit'});
      break;
    case 'battle-choose': chooseBattleTeam(game.battleBoard.opponents.find(row=>row.id===id && row.available)); break;
    case 'battle-ransom': void act({type:'anonymous.ransom',uid,expectedPurchaseSeq:game.shop.purchaseSeq}); break;
    case 'battle-back':
      if (teamOpponent?.mode==='hall') leaveHallPicker(teamOpponent);
      else { teamOpponent=null; renderBattle(); }
      break;
    case 'battle-pick':
      if (selectedTeam.includes(uid)) selectedTeam=selectedTeam.filter(u=>u!==uid);
      else if (selectedTeam.length<3) selectedTeam.push(uid);
      renderBattle(); break;
    case 'battle-start':
      if (teamOpponent?.mode==='hall') void startPickedHall(teamOpponent,selectedTeam.slice());
      else if (teamOpponent) void act({type:'battle.start',opponentId:teamOpponent.id,uids:selectedTeam.slice()});
      break;
    case 'battle-dismiss': void act({type:'battle.dismiss',id:game.battle.id}); break;
    case 'battle-mega': toggleMega(game.battle,button.dataset.stone); break;
    case 'battle-attack': sendMove({type:'attack',moveType:move}); break;
    case 'battle-guard': sendMove({type:'guard'}); break;
    case 'battle-ultimate': sendMove({type:'ultimate'}); break;
    case 'battle-slot': sendMove({type:'switch',slot:Number(slot)}); break;
    case 'battle-replace': sendMove({type:'replace',slot:Number(slot)}); break;
    case 'battle-toggle': sendMove({type:'setAuto',enabled:!game.battle.auto}); break;
    case 'battle-speed':
      battleFast=!battleFast;
      try { localStorage.setItem('battle-speed',battleFast ? 'fast' : 'normal'); } catch {}
      renderBattle(); break;
  }
}
function signalBattlePanel(visible) {
  // The frame bridge can already be gone on pagehide. The worker expires this panel's lease.
  return request('battle.panelPresence',{panel:battlePanelId,visible}).catch(()=>{});
}
function updateBattlePanelVisibility() {
  const visible=!document.hidden && !battlePageAway && battleFrameVisible;
  if (visible===battlePanelVisible) return;
  battlePanelVisible=visible;
  const generation=++battleRefreshGeneration;
  battleRefreshing=visible;
  if (visible) {
    // Acquire foreground pacing before reading. An already committed worker turn is in this snapshot.
    void signalBattlePanel(true).then(()=>{
      if (generation===battleRefreshGeneration) return refresh();
    }).finally(()=>{
      if (generation===battleRefreshGeneration) { battleRefreshing=false; scheduleAutoBattle(); }
    });
  } else {
    void signalBattlePanel(false);
    stopBattlePlayback();
  }
  scheduleAutoBattle();
}
function scheduleAutoBattle() {
  const b=game?.battle;
  const watching=battlePanelVisible && !document.hidden && b && b.mode!=='friend' && ['intro','turn'].includes(b.phase);
  if (watching && !battleLeaseTimer) {
    void signalBattlePanel(true);
    // Renew independently of the turn timer, even during a long attack animation.
    battleLeaseTimer=setInterval(()=>{
      if (document.hidden) updateBattlePanelVisibility();
      else void signalBattlePanel(true);
    },1500);
  } else if (!watching && battleLeaseTimer) {
    clearInterval(battleLeaseTimer); battleLeaseTimer=0;
  }
  const active=watching && b.auto && !sync?.progressPaused && !battleRefreshing && !pendingAction && !battlePlayback;
  const key=active ? b.id+'/'+b.seq : '';
  if (autoTimer && autoMatch===key && active) return;
  clearTimeout(autoTimer); autoTimer=0; autoMatch=key;
  if (active) autoTimer=setTimeout(()=>{
    autoTimer=0;
    if (battlePanelVisible && !document.hidden && !battleRefreshing && !sync?.progressPaused && !pendingAction &&
        !battlePlayback && game?.battle?.auto && game.battle.id+'/'+game.battle.seq===key) sendMove({type:'auto'});
  },battleFast ? 350 : 850);
}
