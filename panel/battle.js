'use strict';

let teamOpponent = null, selectedTeam = [], switching = false, logExpanded = false;
let autoTimer = 0, autoMatch = '';
const difficultyNames = { easy:'쉬움', normal:'보통', hard:'어려움' };
const badgeIcons = ['🌱','⚡','🪨','💧','🔥','🧶','❄️','⚙️'];

function jobIcon(job) {
  const jobs = [
    [/정원|새싹/,'🌱'], [/보안|파수꾼/,'🛡️'], [/조립|정비|세공/,'🛠️'], [/디자이너|프론트/,'🎨'],
    [/분석|색인|데이터/,'📊'], [/작가|리뷰|연구/,'📚'], [/추적|테스트/,'🔍'], [/백업|레거시|복구/,'💾'],
    [/클라우드|데브옵스|라우터/,'☁️'], [/음향/,'🎧'], [/배달|뱃사공/,'📦'], [/열관리|빌더/,'🔥'],
    [/인턴/,'🌟'], [/기획/,'🎮'], [/스레드/,'🧶'], [/기사/,'⏱️'], [/출시/,'🍬'],
  ];
  return jobs.find(([pattern])=>pattern.test(job))?.[1] ?? '💻';
}

function trainerBattleLink() {
  if (!game.battleBoard) return '';
  const {results} = game.battleBoard;
  const done = Object.values(results).filter(result=>result==='won' || result==='exhausted').length;
  const resume = game.battle && (['won','lost'].includes(game.battle.phase) ? '결과 보기' : '배틀 이어보기');
  return '<button type="button" class="trainer-battle-link" data-nav="battle"><strong>오늘의 트레이너</strong>'+
    (resume ? '<small>'+resume+'</small>' : '')+'<span>'+done+'/3</span><span aria-hidden="true">›</span></button>';
}

function nameplate(row, subtitle) {
  return '<span class="job-icon" aria-hidden="true">'+jobIcon(row.className)+'</span><span class="nameplate">'+
    '<small>'+escapeHtml(row.className)+'</small><strong>'+escapeHtml(row.name)+'</strong></span>'+subtitle;
}

function opponentButton(row, content, css) {
  return '<button type="button" class="'+css+'"'+attr('action','battle-choose')+attr('id',row.id)+
    disabled(!row.available)+(row.reason ? ' title="'+escapeHtml(row.reason)+'"' : '')+'>'+content+'</button>';
}

function battleList(board) {
  const { opponents, league, results } = board;
  const trainers = opponents.filter(row=>row.mode==='trainer');
  const gyms = opponents.filter(row=>row.mode==='gym');
  const run = opponents.filter(row=>row.mode==='elite' || row.mode==='champion');
  const done = trainers.filter(row=>['won','exhausted'].includes(results[row.difficulty])).length;
  const rows = trainers.map(row=>{
    const result = results[row.difficulty];
    const status = result==='won' ? '승리' : result==='exhausted' ? '도전 완료' : result==='lost' ? '재도전' : row.prize+'P';
    return opponentButton(row,nameplate(row,'<span class="opponent-meta"><b>'+difficultyNames[row.difficulty]+
      ' · '+escapeHtml(typeNames[row.theme])+'</b><small>'+status+'</small></span>'),'opponent-row');
  }).join('');
  const gymCards = gyms.map((row,i)=>{
    const obtained = i<league.badges;
    const status = obtained ? '획득' : i===league.badges ? '도전' : '잠김';
    return opponentButton(row,'<span class="gym-medal" aria-hidden="true">'+badgeIcons[i]+'</span><span><strong>'+
      escapeHtml(row.title)+'</strong><small>'+escapeHtml(row.badge)+' · '+status+'</small><small>'+
      escapeHtml(row.name)+' · Lv. '+row.level+'</small></span>','gym-card'+(obtained ? ' earned' : i===league.badges ? ' next' : ''));
  }).join('');
  const leagueRows = run.map((row,i)=>opponentButton(row,'<span class="run-step">'+(i+1)+'</span><span><strong>'+
    escapeHtml(row.title)+'</strong><small>'+escapeHtml(row.name)+' · Lv. '+row.level+'</small></span><b>'+
    (i<league.eliteWins ? '승리' : row.available ? '도전 ›' : '잠김')+'</b>','league-row')).join('');
  const weekly = board.clearedThisWeek ? '이번 주 클리어 · 다음 주 월요일 재도전' :
    '챔피언 격파 후 매주 월요일 재도전';
  return titleRow('배틀', countTag('필살기 '+board.gauge+'%'))+
    (game.state.party.length<3 ? '<p class="battle-help">출전하려면 파티에 포켓몬 3마리가 필요해요. '+nav('파티 보기','party')+'</p>' : '')+
    '<div class="battle-block">'+titleRow('오늘의 트레이너',countTag(done+'/3'))+
    '<div class="opponent-list">'+rows+'</div></div>'+
    '<div class="battle-block">'+titleRow('체육관 배지',countTag(league.badges+'/8'))+
    '<p class="battle-help">앞 체육관의 배지를 모으면 다음 관장에게 도전할 수 있어요.</p>'+
    '<div class="gym-grid">'+gymCards+'</div></div>'+
    '<div class="battle-block">'+titleRow('사천왕과 챔피언',countTag(league.eliteWins+'/5 연승'))+
    '<p class="battle-help">배지 8개로 5연전 해금 · 패배하면 첫 상대부터 다시 시작해요.</p>'+
    '<div class="opponent-list">'+leagueRows+'</div><p class="battle-help">리그 '+league.clears+'회 클리어 · '+weekly+'</p></div>';
}

function teamPicker(row) {
  selectedTeam = selectedTeam.filter(uid=>game.state.party.includes(uid));
  const choices = game.state.party.map(uid=>{
    const p = game.state.box[uid], order = selectedTeam.indexOf(uid);
    return '<button type="button" class="team-choice" data-action="battle-pick"'+attr('uid',uid)+
      ' aria-pressed="'+(order>=0)+'"'+disabled(order<0 && selectedTeam.length===3)+'>'+art(p.speciesId,'',p.shiny)+
      '<span><strong>'+escapeHtml(shinyName(sName(p.speciesId),p.shiny))+'</strong><small>Lv. '+p.level+'</small></span>'+
      '<b>'+(order<0 ? '＋' : order+1)+'</b></button>';
  }).join('');
  return titleRow('출전 팀 선택',countTag(selectedTeam.length+'/3'))+
    '<div class="battle-quote"><div>'+nameplate(row,tagList([row.theme]))+'</div><p>“'+escapeHtml(row.greeting)+'”</p></div>'+
    '<p class="battle-help">파티에서 3마리를 고르세요. 먼저 고른 포켓몬이 선두에 서요.</p>'+
    '<div class="team-grid">'+choices+'</div><div class="battle-footer">'+btn('목록으로','battle-back')+
    btn('배틀 시작','battle-start','','primary',!row.available || selectedTeam.length!==3 || pendingAction)+'</div>';
}

function meterBar(label,value,max,css) {
  return '<progress class="'+css+'" aria-label="'+escapeHtml(label)+'" value="'+value+'" max="'+max+'"></progress>';
}

function fighterPanel(p, remaining, side) {
  const mine = side==='ally', team = mine ? '내 팀' : '상대 팀';
  return '<div class="fighter '+side+'"><div class="fighter-heading"><small>'+team+'</small><span aria-label="남은 포켓몬 '+remaining+'마리">'+
    [1,2,3].map(i=>'<i class="team-dot'+(i<=remaining ? ' alive' : '')+'"></i>').join('')+'</span></div>'+
    '<div class="fighter-art">'+art(p.speciesId,'',p.shiny)+'</div><strong>'+escapeHtml(shinyName(p.name,p.shiny))+'</strong>'+
    '<small>Lv. '+p.level+'</small>'+meterBar(p.name+' HP',p.hp,p.maxHp,'hp-bar'+(p.hp/p.maxHp<0.3 ? ' low' : ''))+
    '<small class="hp-number">HP '+p.hp+' / '+p.maxHp+'</small></div>';
}

function battleLog(b) {
  return '<details class="battle-log"'+(logExpanded ? ' open' : '')+'><summary>배틀 기록 <small>최근 '+b.log.length+'줄</small></summary><ol>'+
    b.log.slice().reverse().map(line=>'<li>'+escapeHtml(line)+'</li>').join('')+'</ol></details>';
}

function battleResult(b) {
  const won = b.phase==='won', {reward, opponent} = b;
  const league = game.battleBoard.league;
  let progress = '';
  if (b.mode==='gym' && won) progress=opponent.badge+' 보유 · 체육관 배지 '+league.badges+'/8';
  if (b.mode==='elite' || b.mode==='champion') progress=b.mode==='champion' && won ?
    '리그 '+league.clears+'회 클리어 · 다음 주 월요일에 다시 만나요.' : '리그 5연전 · 현재 '+league.eliteWins+'승';
  const stats = reward ? [['경험치','+'+reward.expPerMember],['친밀도','+'+reward.friendshipPerMember],
    ...(reward.coins ? [['포켓머니','+'+reward.coins+'P']] : [])] : [];
  const earning = stats.length ? '<dl class="battle-rewards">'+stats.map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+v+'</dd></div>').join('')+
    '</dl><small>경험치와 친밀도는 참가한 3마리에게 각각 지급했어요.</small>' :
    '<p>'+escapeHtml(game.state.lastResult?.kind==='battle' ? game.state.lastResult.message : '참가한 포켓몬의 성장이 저장됐어요.')+'</p>';
  return '<div class="battle-result '+b.phase+'"><div class="result-emblem" aria-hidden="true">'+(won ? '🏆' : '🌿')+
    '</div><h2>'+(won ? '배틀 승리!' : '배틀 패배')+'</h2><p>'+escapeHtml(opponent.title)+' · '+escapeHtml(opponent.name)+
    '</p><div class="result-team">'+b.members.map(p=>art(p.speciesId,'',p.shiny)).join('')+
    '</div></div><div class="battle-quote"><div>'+nameplate(opponent,'')+'</div><p>“'+
    escapeHtml(won ? opponent.lines.defeat : opponent.lines.victory)+'”</p></div>'+
    '<div class="battle-payout">'+titleRow(won ? '승리 보상' : '참가 보상')+earning+
    (progress ? '<p>'+escapeHtml(progress)+'</p>' : '')+'</div>'+
    btn('결과 닫기','battle-dismiss','','primary dismiss-battle')+battleLog(b);
}

function activeBattle(b) {
  const move = (text,key,attrs='',off=false) => btn(text,'battle-'+key,attrs,'',off || b.auto || pendingAction);
  const moves = b.ally.types.map(type=>move(typeNames[type]+' 기술','attack',attr('move',type))).join('');
  const reserve = switching && !b.auto ? '<div class="switch-team">'+b.members.map((member,slot)=>move(
    member.name+' · HP '+member.hp,'slot',attr('slot',slot),slot===b.active || !member.hp)).join('')+'</div>' : '';
  const spoken = b.phase==='intro' ? '“'+escapeHtml(b.opponent.lines.greeting)+'”' : escapeHtml(b.lastLine);
  return titleRow(escapeHtml(b.title),tagList([b.opponent.theme]))+'<div class="battle-quote"><div>'+nameplate(b.opponent,'')+
    '</div><p aria-live="polite">'+spoken+'</p></div><div class="battle-arena">'+fighterPanel(b.ally,b.allyRemaining,'ally')+
    '<span class="arena-vs" aria-hidden="true">VS</span>'+fighterPanel(b.foe,b.foeRemaining,'foe')+'</div>'+
    '<div class="battle-charge"><div><strong>필살기 게이지</strong><b>'+b.gauge+' / 100</b></div>'+
    meterBar('필살기 게이지',b.gauge,100,'gauge-bar')+'<small>코딩할 때 도구 호출과 토큰 사용으로 충전돼요.</small></div>'+
    '<div class="battle-controls"><div class="battle-moves">'+moves+move('필살기','ultimate','',b.gauge<100)+
    move('방어','guard')+move('교체','switch')+'</div>'+reserve+
    '<button type="button" class="auto-toggle" data-action="battle-toggle" aria-pressed="'+b.auto+'"><i aria-hidden="true"></i>자동 전투</button></div>'+battleLog(b);
}

function renderBattle() {
  const b = game.battle, board = game.battleBoard;
  if (!board) return;
  const selected = board.opponents.find(row=>row.id===teamOpponent);
  if (b || !selected?.available) teamOpponent=null;
  const terminal = b && ['won','lost'].includes(b.phase);
  replace('battle',b ? (terminal ? battleResult(b) : activeBattle(b)) : teamOpponent ? teamPicker(selected) : battleList(board));
  const log = $('battle').querySelector('.battle-log');
  if (log) log.ontoggle=()=>{ if (log.isConnected) logExpanded=log.open; };
}

function sendMove(action) {
  const b = game?.battle;
  if (b) void act({type:'battle.act',id:b.id,seq:b.seq,action});
}

function handleBattleButton(button) {
  if (pendingAction || !game?.battleBoard) return;
  const {action,id,uid,move,slot} = button.dataset;
  switch (action) {
    case 'battle-choose':
      teamOpponent=id; selectedTeam=game.state.party.slice(0,3); switching=false; logExpanded=false;
      renderBattle(); $('battle').focus({preventScroll:true}); break;
    case 'battle-back': teamOpponent=null; renderBattle(); break;
    case 'battle-pick':
      if (selectedTeam.includes(uid)) selectedTeam=selectedTeam.filter(p=>p!==uid);
      else if (selectedTeam.length<3) selectedTeam.push(uid);
      renderBattle(); break;
    case 'battle-start': void act({type:'battle.start',opponentId:teamOpponent,uids:selectedTeam.slice()}); break;
    case 'battle-dismiss': void act({type:'battle.dismiss',id:game.battle.id}); break;
    case 'battle-attack': sendMove({type:'attack',moveType:move}); break;
    case 'battle-guard': sendMove({type:'guard'}); break;
    case 'battle-ultimate': sendMove({type:'ultimate'}); break;
    case 'battle-switch': switching=!switching; renderBattle(); break;
    case 'battle-slot': switching=false; sendMove({type:'switch',slot:Number(slot)}); break;
    case 'battle-toggle': switching=false; sendMove({type:'setAuto',enabled:!game.battle.auto}); break;
  }
}

function scheduleAutoBattle() {
  const b = game?.battle;
  const active = b?.auto && (b.phase==='intro' || b.phase==='turn') && !pendingAction;
  if (autoTimer && active && autoMatch===b.id) return;
  clearTimeout(autoTimer); autoTimer=0;
  if (!active) return;
  autoMatch=b.id;
  autoTimer=setTimeout(()=>{
    autoTimer=0;
    if (!pendingAction && game?.battle?.id===autoMatch && game.battle.auto) sendMove({type:'auto'});
  },1000);
}
