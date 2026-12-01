'use strict';

let teamOpponent = null, selectedTeam = [], switching = false, logExpanded = false;
let autoTimer = 0, autoMatch = '';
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
const trainerImageData=new Map();
document.addEventListener('error',async event=>{
  const image=event.target;
  if (!(image instanceof HTMLImageElement) || !image.hasAttribute('data-trainer-art')) return;
  const url=image.getAttribute('src');
  if (url.startsWith('data:')) { image.remove(); return; }
  if (!trainerImageData.has(url)) {
    trainerImageData.set(url,fetch(url).then(async response=>{
      if (!response.ok) return '';
      const blob=await response.blob();
      return new Promise(resolve=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result); reader.onerror=()=>resolve('');
        reader.readAsDataURL(blob);
      });
    }).catch(()=>''));
  }
  const data=await trainerImageData.get(url);
  if (data && image.isConnected) image.src=data;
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
  return `<button type="button" class="${css}" data-action="battle-choose"${attr('id',row.id)}${attr('type',row.theme)}
    ${label ? 'aria-label="'+escapeHtml(label)+'"' : ''} ${disabled(!row.available)} title="${escapeHtml(row.reason || label)}">${body}</button>`;
}
function lossNotice(row) { return '패배 시 최대 '+row.lossCap+'코인을 잃어요.'; }
function ambushCard() {
  const a=game.state.ambush;
  if (!a) return '';
  const row=game.battleBoard?.opponents.find(r=>r.id===a.id);
  return `<section class="ambush-card">
    <div class="ambush-heading">${portrait({id:a.id,className:a.className,name:a.agent})}
      <div><h3>어나니머스가 나타났다!</h3>
        <p>요원 ${escapeHtml(a.agent)} <span data-ambush-clock>${clockText(a.expiresAt)} 남음</span></p></div>
    </div>
    <div class="ambush-response">
      <p>만료 시 잔액 −10% <span>(최대 150P)</span></p>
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
  const status={won:'승리',lost:'패배',exhausted:'패배'}[result];
  return opponentButton(row,`<span class="portrait-window">${portrait(row)}</span>
    <span class="trainer-card-copy"><small>${escapeHtml(row.className)}</small><strong>${escapeHtml(row.name)}</strong>
    <span class="trainer-rank"><i aria-hidden="true">${'★'.repeat(stars)+'☆'.repeat(3-stars)}</i> ${difficultyNames[row.difficulty]} · ${typeNames[row.theme]}</span>
    <small>Lv. ${row.levels.join(' / ')}</small><small>${lossNotice(row)}</small></span>
    <span class="prize"><b>${row.prize}<small>P</small></b>
    ${status ? '<em class="stamp '+(result==='won' ? 'win' : '')+'">'+status+'</em>' : ''}<small>${row.available ? (status ? '재도전 ›' : '도전 ›') : '도전 완료'}</small></span>`, 'opponent-row');
}
function charge(value,summary=false) {
  return `<div class="battle-charge ${value===100 ? 'ready' : ''}"><div><strong>ϟ 필살기 게이지</strong><b>${value}<small> / 100</small></b></div>
    <div class="charge-track" role="progressbar" aria-label="필살기 게이지" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${value}"><i style="width:${value}%"></i></div>
    ${summary ? '<small>코딩할 때 도구 호출과 토큰 사용으로 충전돼요.</small>' : ''}</div>`;
}
function legendCard(row) {
  const status=row.reason || '도전하기 ›';
  const record=row.defeated ? '<b class="legend-stamp">격파</b>' : '';
  return opponentButton(row,`<span class="legend-art">${portrait(row)}</span>
    <span class="legend-copy"><small>${escapeHtml(row.title)}</small><strong>${escapeHtml(row.name)} ${record}</strong>
    <span class="legend-theme">${mark(row.theme)} ${typeNames[row.theme]}${row.silhouette ? '' : ' · Lv. 100 · '+row.prize+'P'}</span>
    <span class="legend-status">${escapeHtml(status)}</span></span>`,
    'legend-card'+(row.silhouette ? ' silhouette' : ''));
}
function battleList(board) {
  const {opponents,league,results}=board;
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
  return `<header class="battle-head board-head"><h2>배틀 아레나</h2>${charge(board.gauge,true)}</header>
    ${ambushCard()}${hostageCards()}
    ${[...mp.battles].reverse().filter(([id])=>!mp.dismissed.has(id)).map(([id,f])=>
      mpButton((f.opponent?.name || '친구')+' · '+(f.type==='battle.end' ? '결과 보기' : '대전 이어가기'),'room',attr('kind','battle')+attr('room',id))).join('')}
    ${game.state.party.length<3 ? '<p class="battle-help">출전하려면 파티에 포켓몬 3마리가 필요해요. '+nav('파티 보기','party')+'</p>' : ''}
    <section class="battle-block">${titleRow('오늘의 트레이너',countTag(remainingDaily(board)+'명 남음'))}
    <div class="trainer-deck">${trainers.map(r=>trainerCard(r,results[r.difficulty])).join('')}</div></section>
    <section class="battle-block">${titleRow('체육관 배지',countTag(league.badges+' / 8'))}
    <div class="badge-case">${medals}</div>
    ${next ? opponentButton(next,`${portrait(next)}<span><small>다음 체육관 · ${typeNames[next.theme]}</small><strong>${escapeHtml(next.title)}</strong><small>관장 ${escapeHtml(next.name)} · Lv. ${next.level}</small><small>${lossNotice(next)}</small></span><b>›</b>`,'next-gym') : ''}</section>
    <section class="battle-block">${titleRow('사천왕과 챔피언',countTag(league.eliteWins+' / 5 연승'))}
    <div class="league-path">${path}</div><p class="battle-help">${league.badges<8 ? '배지 8개를 모으면 리그 5연전이 열려요.' : board.clearedThisWeek ? '이번 주 클리어 · 다음 주 월요일 재도전' : '리그 '+league.clears+'회 클리어 · 패배하면 첫 상대부터 다시 시작해요.'}</p></section>
    <section class="battle-block legend-section">${titleRow('전설의 트레이너',countTag('이번 주'))}
    <div class="legend-deck">${opponents.filter(row=>row.mode==='legend').map(legendCard).join('')}</div></section>`;
}
function trainerQuote(row,line,pose='idle') {
  return `<div class="battle-quote"${attr('type',row.theme)}>${portrait(row,pose)}<div><small>${jobIcon(row.className)} ${escapeHtml(row.className)}</small>
    <strong>${escapeHtml(row.name)}</strong><p>“${escapeHtml(line)}”</p></div></div>`;
}
function teamPicker(row) {
  selectedTeam=selectedTeam.filter(uid=>game.state.party.includes(uid) && !game.state.box[uid].encrypted);
  const choices=game.state.party.map(uid=>{
    const p=game.state.box[uid], order=selectedTeam.indexOf(uid);
    if(p.encrypted)return '<button class="team-choice" type="button" disabled>'+encryptedArt(p)+'<span>'+escapeHtml(p.encrypted.name)+'<small>Lv.?? · 암호화됨</small></span></button>';
    return `<button type="button" class="team-choice" data-action="battle-pick"${attr('uid',uid)} aria-pressed="${order>=0}"
      ${disabled(order<0 && selectedTeam.length===3 || pendingAction)}>${art(p.speciesId,'',p.shiny)}
      <span><strong>${escapeHtml(shinyName(sName(p.speciesId),p.shiny))}</strong><small>Lv. ${p.level}</small></span><b>${order<0 ? '＋' : order+1}</b></button>`;
  }).join('');
  const levels=row.mode==='trainer' ? selectedTeam.map(uid=>Math.max(1,Math.min(100,game.state.box[uid].level+row.levelOffset))).sort((a,b)=>a-b) : row.levels;
  const preview=row.mode==='trainer' && selectedTeam.length<3 ? '3마리를 고르면 상대 레벨이 정해져요.' : '상대 Lv. '+levels.join(' / ');
  const raid=row.mode==='anonymous';
  const enemies=raid ? '<ul class="ambush-roster">'+game.state.ambush.party.map(p=>'<li>'+art(p.speciesId,'',p.shiny)+'<span>'+
    escapeHtml(shinyName(p.name,p.shiny))+' · Lv. '+p.level+(p.hostage ? '<small>(원래 트레이너: 나)</small>' : '')+'</span></li>').join('')+'</ul>' : '';
  return titleRow('출전 팀 선택',countTag(selectedTeam.length+'/3'))+trainerQuote(row,row.greeting)+
    enemies+'<p class="battle-stakes"><strong>'+preview+'</strong><span>'+(raid ? '상금 없음 · 탈취한 좌표' : '승리 상금 '+row.prize+'P')+
    ' · 패배 시 잔액의 10%</span><span>'+lossNotice(row)+(raid ? ' 앞면이 나오면 동행을 포함한 출전 멤버 한 마리의 파일이 암호화돼요.' : '')+'</span></p>'+
    '<details class="battle-help"><summary>KO 경험치 안내</summary>상대를 쓰러뜨린 포켓몬은 경험치를 전부, 살아 있는 팀원은 절반을 받아요. 코딩 경험치가 쌓이면 오늘의 KO 보상이 커져요. 하루 4번째 KO부터 상한이 줄고, 10번째부터는 소량을 받아요.</details>'+
    '<p class="battle-help">파티에서 3마리를 고르세요. 먼저 고른 포켓몬이 선두에 서요.</p><div class="team-grid">'+choices+
    '</div><div class="battle-footer">'+btn('목록으로','battle-back','','',pendingAction)+btn('배틀 시작','battle-start','','primary',!row.available || selectedTeam.length!==3 || pendingAction)+'</div>';
}
function battleSprite(p) {
  const image=art(p.speciesId,'',p.shiny);
  return `<picture><source media="(prefers-reduced-motion: no-preference)" srcset="../sprites/battle${p.shiny ? '-shiny' : ''}/${Number(p.speciesId)}.webp">${image}</picture>`;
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
  return `<div class="fighter-plate ${side}"><div class="fighter-name"><strong>${escapeHtml(shinyName(p.name,p.shiny))}</strong><small>Lv.${p.level}</small></div>
    ${p.hostage ? '<small class="hostage-owner">(원래 트레이너: 나)</small>' : ''}
    <div class="fighter-types"><span class="fighter-affinity">${fighterAffinity(p)}</span><span class="team-balls" aria-label="남은 포켓몬 ${remaining}마리">${[1,2,3].map(i=>'<i class="pokeball '+(i>remaining ? 'spent' : '')+'"></i>').join('')}</span></div>
    <div class="hp-track" role="progressbar" aria-label="${escapeHtml(p.name)} HP" aria-valuemin="0" aria-valuemax="${p.maxHp}" aria-valuenow="${p.hp}" data-color="${hpColor(p.hp,p.maxHp)}" style="--hp:${p.hp/p.maxHp}"><i></i><b></b></div>
    <div class="plate-vitals">${p.abilityName ? '<span class="plate-ability" title="특성 · '+escapeHtml(p.abilityName)+'"><span class="sr-only">특성 </span>'+escapeHtml(p.abilityName)+'</span>' : ''}<span class="hp-number">HP <b>${p.hp}</b> / <span>${p.maxHp}</span></span></div>${xp}</div>`;
}
function battleLog(b) {
  return `<details class="battle-log" ${logExpanded ? 'open' : ''}><summary>배틀 기록 <small>${b.log.length}줄</small></summary>
    <ol>${b.log.slice().reverse().map(line=>'<li>'+escapeHtml(line)+'</li>').join('')}</ol></details>`;
}
function battleResult(b) {
  const won=b.phase==='won', {reward,opponent}=b, league=game.battleBoard.league;
  const progress=b.mode==='gym' && won ? opponent.badge+' 보유 · 배지 '+league.badges+'/8' :
    ['elite','champion'].includes(b.mode) ? '리그 '+league.clears+'회 클리어 · 현재 '+league.eliteWins+'연승' : '';
  const stats=reward ? [['팀 경험치',reward.totalExp ?? reward.expPerMember*b.members.length,'','+'],
    ...(reward.levelsGained===undefined ? [] : [['레벨 업',reward.levelsGained,'회','']]),['친밀도',reward.friendshipPerMember,'','+'],
    ...(won && b.mode==='anonymous' ? [] : [won ? ['상금',reward.coins,'P','+'] : ['잃은 돈',reward.coinsLost ?? 0,'P','−']])] : [];
  const raidLines=b.outcome ?? [];
  return `<header class="battle-result ${b.phase}"><div class="result-emblem" aria-hidden="true">${won ? '✦' : '❖'}</div>
    <h2>${won ? '배틀 승리!' : '배틀 패배'}</h2><p>${escapeHtml(opponent.title)} · ${escapeHtml(opponent.name)}</p>
    <div class="result-team">${b.members.map(p=>game.state.box[p.uid]?.encrypted ? encryptedArt(game.state.box[p.uid]) : art(p.speciesId,'',p.shiny)).join('')}</div></header>
    ${trainerQuote(opponent,won ? opponent.lines.defeat : opponent.lines.victory,won ? 'lose' : 'idle')}
    <section class="battle-payout">${titleRow(won ? '승리 보상' : '배틀 정산')}
    <dl class="battle-rewards">${stats.map(([k,v,s,sign])=>`<div class="${sign==='−' ? 'loss-amount' : ''}"><dt>${k}</dt><dd>${v ? sign : ''}<b data-total="${v}">${v}</b>${s}</dd></div>`).join('')}</dl>
    <small>${stats.length ? '경험치는 팀 합계예요. 친밀도는 참가한 3마리가 각각 얻었어요.' : escapeHtml(game.state.lastResult?.message)}</small>
    ${raidLines.map(line=>'<p>'+escapeHtml(line)+'</p>').join('')}
    ${won && b.mode==='anonymous' ? '<p>상금 없음 · 탈취한 좌표 · 남은 조우 '+game.state.coordinates+'회</p>' : ''}
    ${progress ? '<p>'+escapeHtml(progress)+'</p>' : ''}</section>${btn('결과 닫기','battle-dismiss','','primary dismiss-battle',pendingAction)}${battleLog(b)}`;
}
function switchMember(p,active) {
  return art(p.speciesId,'',p.shiny)+'<strong>'+escapeHtml(p.name)+'</strong><small>'+(active ? '출전 중 · ' : '')+'HP '+p.hp+'/'+p.maxHp+'</small>';
}
function battleControls(b,friend,locked) {
  if (!friend && b.replacementChoices?.length) {
    return '<p class="battle-help" id="replacement-prompt" role="status">다음에 내보낼 포켓몬을 골라 주세요.</p>'+
      '<div class="switch-team replacement-team" role="group" aria-labelledby="replacement-prompt">'+b.replacementChoices.map(p=>
        `<button type="button" data-action="battle-replace"${attr('slot',p.slot)}${disabled(locked)}>
          ${art(p.speciesId,'',p.shiny)}<strong>${escapeHtml(shinyName(p.name,p.shiny))}</strong>${tagList(p.types)}
          <small>Lv.${p.level} · HP ${p.hp}/${p.maxHp}</small></button>`).join('')+'</div>';
  }
  const manual=locked || b.auto || !!friend?.waiting;
  const chosen=b.ally.bestAttack;
  const moves=(chosen ? [chosen.moveType] : b.ally.types).map(type=>{
    const factor=chosen?.effectiveness ?? b.moveHints?.[type] ?? 1;
    const hint=factor===0 ? '효과 없음' : factor>1 ? '효과 굉장' : factor<1 ? '효과 별로' : '보통 효과';
    return `<button class="typed-move" type="button" data-action="battle-attack"${attr('type',type)}${attr('move',type)}${disabled(manual)}>
      ${mark(type)}<span>${chosen ? '심판의 기술' : typeNames[type]+' 기술'}<small>${chosen ? typeNames[type]+' · ' : ''}${hint} ×${Number(factor.toFixed(3))}</small></span>
      ${chosen ? poolIcons(b.ally.typePool,type) : ''}</button>`;
  }).join('');
  const reserve=switching && !b.auto && !friend?.waiting ? `<div class="switch-team">${b.members.map((p,i)=>`<button type="button" data-action="battle-slot"${attr('slot',i)}${disabled(locked || i===b.active || !p.hp)}>${switchMember(p,i===b.active)}</button>`).join('')}</div>` : '';
  const guards=b.guardsLeft, guardNote=guards ? '이번 배틀에 방어 '+guards+'회 남음' : '이번 배틀의 방어 2회를 모두 사용했어요.';
  return `<div class="battle-moves">${moves}</div>
    <div class="battle-support">${btn('✦ 필살기','battle-ultimate','',b.gauge===100 ? 'ready' : '',manual || b.gauge<100)}
      <button type="button" data-action="battle-guard" title="${guardNote}" aria-label="방어, ${guardNote}"${disabled(manual || !guards)}>방어 <span aria-hidden="true" class="guard-shields">${[1,2].map(i=>'<i class="'+(i>guards ? 'spent' : '')+'">🛡</i>').join('')}</span></button>${btn('⇄ 교체','battle-switch','','',manual)}</div>${reserve}`;
}
function activeBattle(b,friend) {
  const locked=!!battlePlayback || pendingAction || !!friend?.locked;
  const scene=fieldScene(game.state.environment,game.state.settings?.weather);
  const units=['foe','ally'].map(side=>`<div class="perch ${side}"></div><div class="fighter-art ${side}"${b[side].activeType ? attr('type',b[side].activeType) : ''}${b[side].hp ? '' : ' style="opacity:0"'}>${battleSprite(b[side])}</div>
    ${fighterPlate(side==='ally' ? {...b.ally,...b.members[b.active]} : b.foe,b[side+'Remaining'],side)}`).join('');
  return `<div class="battle-heading"><h2>${escapeHtml(b.title)}</h2><span title="${escapeHtml(b.opponent.name)}">${jobIcon(b.opponent.className)} ${escapeHtml(b.opponent.name)}</span></div>
    <div class="battle-field"><div class="battle-arena wild"${scene.attrs}>${scene.landscape}${units}<div class="fx-layer" aria-hidden="true"></div></div>
    <div class="battle-caption"><span aria-hidden="true">▸</span><span class="caption-text" aria-hidden="true">${escapeHtml(b.lastLine)}</span><span class="sr-only" role="status">${escapeHtml(b.lastLine)}</span></div></div>
    ${charge(b.gauge)}<div class="battle-controls">${battleControls(b,friend,locked)}</div>
    <div class="battle-settings"><button type="button" data-action="battle-toggle" aria-pressed="${b.auto}"${disabled(locked)}><i></i>자동 전투</button>
    <button type="button" data-action="battle-speed" aria-pressed="${battleFast}"${disabled(locked)}>연출 ${battleFast ? '빠르게' : '보통'}</button></div>${battleLog(b)}`;
}
function renderBattle() {
  const board=game.battleBoard;
  if (mp.battleId && mp.battles.has(mp.battleId)) { renderFriendBattle(); return; }
  if (battlePlayback && (battlePlayback.friend || game.battle?.id!==battlePlayback.after.id || game.battle.seq!==battlePlayback.after.seq)) stopBattlePlayback();
  if (battlePlayback?.mounted) return;
  if (!board) { replace('battle','<div class="empty">첫 파트너를 고르면 배틀이 열려요. '+nav('탐험으로','home')+'</div>'); return; }
  const replay=battlePlayback, b=replay?.before ?? game.battle;
  const selected=board.opponents.find(row=>row.id===teamOpponent);
  if (!selected?.available || (b && !['won','lost'].includes(b.phase))) teamOpponent=null;
  replace('battle',teamOpponent ? teamPicker(selected) : b ? (['won','lost'].includes(b.phase) ? battleResult(b) : activeBattle(b))+
    (replay ? '' : ambushCard()+hostageCards()+(mp.battles.size ? friendBattleLinks() : '')) : battleList(board));
  const log=$('battle').querySelector('.battle-log');
  if (log) log.ontoggle=()=>{ if (log.isConnected) logExpanded=log.open; };
  if (replay) { replay.mounted=true; void playBattleSequence(replay); }
}
function sendMove(action) {
  const b=game?.battle;
  if (b && !battlePlayback) void act({type:'battle.act',id:b.id,seq:b.seq,action});
}
function handleBattleButton(button) {
  if (mp.battleId && mp.battles.has(mp.battleId)) { void friendBattleButton(button); return; }
  if (pendingAction || battlePlayback || !game?.battleBoard || button.disabled) return;
  const {action,id,uid,move,slot}=button.dataset;
  switch (action) {
    case 'battle-choose': teamOpponent=id; selectedTeam=game.state.party.filter(uid=>!game.state.box[uid].encrypted).slice(0,3); switching=false; logExpanded=false;
      navigate('battle'); $('battle').focus({preventScroll:true}); break;
    case 'battle-ransom': void act({type:'anonymous.ransom',uid,expectedPurchaseSeq:game.shop.purchaseSeq}); break;
    case 'battle-back': teamOpponent=null; renderBattle(); break;
    case 'battle-pick':
      if (selectedTeam.includes(uid)) selectedTeam=selectedTeam.filter(u=>u!==uid);
      else if (selectedTeam.length<3) selectedTeam.push(uid);
      renderBattle(); break;
    case 'battle-start': void act({type:'battle.start',opponentId:teamOpponent,uids:selectedTeam.slice()}); break;
    case 'battle-dismiss': void act({type:'battle.dismiss',id:game.battle.id}); break;
    case 'battle-attack': sendMove({type:'attack',moveType:move}); break;
    case 'battle-guard': sendMove({type:'guard'}); break;
    case 'battle-ultimate': sendMove({type:'ultimate'}); break;
    case 'battle-switch': switching=!switching; renderBattle(); break;
    case 'battle-slot': switching=false; sendMove({type:'switch',slot:Number(slot)}); break;
    case 'battle-replace': switching=false; sendMove({type:'replace',slot:Number(slot)}); break;
    case 'battle-toggle': switching=false; sendMove({type:'setAuto',enabled:!game.battle.auto}); break;
    case 'battle-speed':
      battleFast=!battleFast;
      try { localStorage.setItem('battle-speed',battleFast ? 'fast' : 'normal'); } catch {}
      renderBattle(); break;
  }
}
function scheduleAutoBattle() {
  const b=game?.battle;
  const active=b?.auto && ['intro','turn'].includes(b.phase) && !pendingAction && !battlePlayback && !document.hidden;
  const key=active ? b.id+'/'+b.seq : '';
  if (autoTimer && autoMatch===key && active) return;
  clearTimeout(autoTimer); autoTimer=0; autoMatch=key;
  if (active) autoTimer=setTimeout(()=>{
    autoTimer=0;
    if (!pendingAction && !battlePlayback && !document.hidden && game?.battle?.auto && game.battle.id+'/'+game.battle.seq===key) sendMove({type:'auto'});
  },battleFast ? 350 : 850);
}
