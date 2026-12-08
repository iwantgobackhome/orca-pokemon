'use strict';

// The authoritative snapshot is installed immediately. This detached view lasts one accepted turn.
let battlePlayback=null, battleViewGeneration=0, battleFast=false;
try { battleFast=localStorage.getItem('battle-speed')==='fast'; } catch {}
function stopBattlePlayback() {
  battleViewGeneration++;
  if (!battlePlayback) return;
  battlePlayback.controller.abort();
  battlePlayback=null;
  const board=$('battle');
  board.removeAttribute('aria-busy');
  previousHtml.delete(board);
  // Release even looping images when the arena goes off screen.
  board.replaceChildren();
}
function prepareBattlePlayback(event,previous,next) {
  if (page!=='battle' || !battlePanelVisible || document.hidden || !next.battle) return;
  const intro=event.type==='battle.start' && !previous && next.battle.phase==='intro';
  if (!intro && !(previous?.id===next.battle.id && next.battle.seq===previous.seq+1 && next.battleEvents?.length)) return;
  battlePlayback={before:intro ? next.battle : previous, after:next.battle, events:next.battleEvents ?? [], intro,
    mounted:false, reduced:buddyMotion.matches, controller:new AbortController()};
}
function particleWord(name,closed,open) {
  const code=name.charCodeAt(name.length-1)-0xac00;
  return name+(code>=0 && code<=11171 && code%28 ? closed : open);
}
function fxNode(parent,klass,html='') {
  const el=document.createElement('div');
  el.className=klass; el.innerHTML=html; parent.append(el);
  return el;
}
function scenePlayer(replay) {
  const board=$('battle'), arena=board.querySelector('.battle-arena'), layer=arena.querySelector('.fx-layer');
  const textNode=board.querySelector('.caption-text'), status=board.querySelector('.battle-caption [role=status]');
  const reduced=replay.reduced, signal=replay.controller.signal;
  let advance=null;
  const duration=ms=>reduced ? Math.min(65,ms) : Math.round(ms*(battleFast ? .52 : 1));
  function pause(ms) {
    signal.throwIfAborted();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(done,duration(ms));
      function done() {
        clearTimeout(timer); signal.removeEventListener('abort',done); advance=null;
        if (signal.aborted) reject(signal.reason); else resolve();
      }
      advance=done;
      signal.addEventListener('abort',done,{once:true});
    });
  }
  function animate(el,frames,ms,options={}) {
    if (!el || reduced) return;
    return el.animate(frames,{duration:duration(ms),easing:'ease-out',...options});
  }
  function caption(line,trainer) {
    textNode.textContent=line;
    if (trainer?.trainerTitle) textNode.innerHTML=trainerTitle(trainer.trainerTitle,trainer.titleTier)+escapeHtml(line.slice(trainer.trainerTitle.length));
    textNode.title=line; status.textContent=line;
    for (const a of textNode.getAnimations()) a.cancel();
    animate(textNode,[{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 0 0 0)'}],Math.min(410,line.length*17),{easing:'steps('+Math.max(1,line.length)+', end)'});
  }
  function point(side) {
    const node=arena.querySelector('.fighter-art.'+side);
    const picture=node.querySelector('picture'), image=picture?.querySelector('img');
    if (image?.naturalWidth) {
      const height=Math.min(picture.offsetHeight,picture.offsetWidth*image.naturalHeight/image.naturalWidth);
      return {x:node.offsetLeft+picture.offsetLeft+picture.offsetWidth/2,
        y:node.offsetTop+picture.offsetTop+picture.offsetHeight-height/2};
    }
    return {x:node.offsetLeft+node.offsetWidth/2,y:node.offsetTop+node.offsetHeight*.52};
  }
  function at(side,klass,html='') {
    const el=fxNode(layer,klass,html), {x,y}=point(side);
    el.style.left=x+'px'; el.style.top=y+'px';
    return el;
  }
  return {id:replay.before.id,board,arena,layer,reduced,signal,animate,caption,pause,at,point,skip:()=>advance?.(),
    active:replay.before.active,party:replay.before.members.map(p=>({...p})),
    lastAllySwitch:replay.events.findLast(e=>e.kind==='switch' && e.side==='ally'),
    art:side=>arena.querySelector('.fighter-art.'+side)};
}
async function releaseFighter(s,side,fighter,thrower) {
  const unit=s.art(side);
  const ball=s.at(side,'fx-ball',ballIcon('ball'));
  unit.style.opacity='0';
  const origin=s.point(side);
  const x=thrower ? thrower.offsetLeft+thrower.offsetWidth*.32-origin.x : side==='ally' ? -42 : 32;
  const y=thrower ? thrower.offsetTop+thrower.offsetHeight*.5-origin.y : -30;
  s.animate(ball,[{transform:`translate(${x}px,${y}px) rotate(-135deg) scale(.65)`},
    {transform:`translate(${x*.5}px,${y*.5-28}px) rotate(-32deg) scale(.95)`,offset:.48},
    {transform:'rotate(22deg) scale(1.15)'}],260);
  if (thrower) s.animate(thrower,[{transform:'translateX(0)',opacity:1,offset:.45},
    {transform:'translateX(-36px)',opacity:0}],260,{fill:'forwards'});
  await s.pause(260);
  ball.remove();
  thrower?.remove();
  unit.style.opacity='';
  if (s.arena.dataset.intro) {
    s.arena.dataset.intro=side;
    const plate=s.arena.querySelector('.fighter-plate.'+side);
    s.animate(plate,[{transform:'translateX('+(side==='foe' ? '-110%' : '110%')+')'},
      {transform:'translateX(0)'}],300);
  }
  const ring=fighter.shiny ? null : s.at(side,'fx-burst');
  s.animate(ring,[{transform:'translate(-50%,-50%) scale(.15)',opacity:1},{transform:'translate(-50%,-50%) scale(1.8)',opacity:0}],275);
  s.animate(unit,[{transform:'scale(.12)',filter:'brightness(3)'},{transform:'scale(1.12)',offset:.7},{transform:'scale(1)',filter:'none'}],300);
  showFighterGlint(s.id,side,side==='ally' ? s.active : fighter.speciesId,fighter,unit,true);
  await s.pause(300);
  ring?.remove();
}
async function introBattle(s,b) {
  const trainer=b.opponent, title=trainer.trainerTitle ?? ({gym:'관장',elite:'사천왕',champion:'챔피언'}[trainer.mode]) ?? trainer.className;
  s.arena.dataset.intro='trainer';
  const skip=document.createElement('button');
  skip.type='button'; skip.className='intro-skip'; skip.textContent='넘기기 ›';
  s.board.querySelector('.battle-caption').append(skip);
  const advance=()=>s.skip();
  s.board.querySelector('.battle-field').addEventListener('click',advance,{signal:s.signal});
  const wipe=fxNode(s.layer,'intro-wipe');
  s.animate(wipe,[{transform:'translateX(-110%)'},{transform:'translateX(0)',offset:.45},{transform:'translateX(110%)'}],300);
  await s.pause(300); wipe.remove();
  const actor=fxNode(s.layer,'intro-trainer',portrait(trainer));
  s.animate(actor,[{transform:'translateX(105%)',opacity:.1},{transform:'translateX(0)',opacity:1}],330);
  s.caption(b.mode==='anonymous' ? '어나니머스 '+b.tierLabel+' '+trainer.name+' 등장!' : title+' '+particleWord(trainer.name,'이','가')+' 승부를 걸어왔다!',
    trainer.mode==='friend' ? trainer : undefined);
  await s.pause(1150);
  const bubble=fxNode(s.layer,'intro-bubble');
  bubble.textContent='“'+trainer.lines.greeting+'”'; s.caption(trainer.lines.greeting);
  await s.pause(1050); bubble.remove();
  actor.innerHTML=portrait(trainer,'throw');
  s.caption((b.mode==='anonymous' ? '요원이' : particleWord(trainer.name,'은','는'))+' '+particleWord(b.foe.name,'을','를')+' 내보냈다!');
  async function enter(side,thrower) {
    const fighter=b[side], line=b.openingForms?.[side];
    if (line) s.art(side).innerHTML=battleSprite({...fighter,battleForm:undefined},side);
    await releaseFighter(s,side,fighter,thrower);
    if (line) {
      s.caption(line);
      await formEffect(s,side,fighter);
    }
  }
  await enter('foe',actor);
  s.caption('가랏, '+b.ally.name+'!');
  await enter('ally');
  await s.pause(360);
}
function badgeEffect(s,side,css,label) {
  const el=s.at(side,'fx-message '+css,escapeHtml(label));
  const from=css==='resisted' ? .9 : 1.22;
  s.animate(el,[{scale:String(from),opacity:.4},{scale:'1',opacity:1,offset:.26},{scale:'1',opacity:1}],380);
  return el;
}
function shake(s,el,power,ms) {
  s.animate(el,[0,-1,.8,-.6,.35,0].map(v=>({transform:`translate(${v*power}px,${v*power*.4}px)`})),ms);
}
function projectile(s,side,target,type,ultimate) {
  const a=s.point(side), b=s.point(target);
  const shot=s.at(target,'fx-shot'+(ultimate ? ' ultimate-shot' : ''),`<div class="shot-core">${mark(type)}</div>`);
  shot.dataset.type=type;
  const core=shot.firstElementChild;
  const dx=a.x-b.x, dy=a.y-b.y;
  if (!s.reduced) {
    const trail=fxNode(shot,'shot-trail');
    const angle=Math.atan2(-dy,-dx);
    trail.style.cssText=`left:${dx*.85}px;top:${dy*.85}px;width:${Math.hypot(dx,dy)*.85}px;rotate:${angle}rad`;
    s.animate(trail,[{transform:'scaleX(.08)',opacity:.2},{transform:'scaleX(.93)',opacity:.94,offset:.57},
      {transform:'scaleX(1)',opacity:0}],340,{fill:'both'});
  }
  s.animate(core,[{transform:`translate(${dx}px,${dy}px) scale(.22)`,opacity:.2},
    {transform:`translate(${dx*.43}px,${dy*.43-10}px) scale(.83)`,opacity:.98,offset:.5},
    {transform:'scale(1.18)',opacity:1}],260);
  const count=s.reduced ? 0 : ultimate ? 15 : 10;
  for (let i=0;i<count;i++) {
    const spark=fxNode(shot,'type-particle'), angle=i/count*Math.PI*2, r=(ultimate ? 49 : 33)+(i%3)*8;
    const end=`translate(${Math.cos(angle)*r}px,${Math.sin(angle)*r}px) rotate(${i*38}deg)`;
    s.animate(spark,[{transform:`translate(${dx*(.15+(i%4)/7)}px,${dy*.3}px) scale(.3)`,opacity:0},
      {transform:'scale(.8)',opacity:.95,offset:.42},{transform:end,opacity:0}],510,{fill:'both'});
  }
  return shot;
}
function updateHp(s,fighter,side) {
  const plate=s.arena.querySelector('.fighter-plate.'+side), track=plate.querySelector('.hp-track');
  track.setAttribute('aria-valuenow',fighter.hp); track.style.setProperty('--hp',fighter.hp/fighter.maxHp);
  track.dataset.color=hpColor(fighter.hp,fighter.maxHp);
  if (side==='ally') plate.querySelector('.hp-number b').textContent=fighter.hp;
}
function hpNumber(s,side,change) {
  const pop=s.at(side,change>0 ? 'fx-damage fx-heal' : 'fx-damage',(change>0 ? '+' : '−')+Math.abs(change));
  s.animate(pop,[{translate:'0 9px',scale:'.65'},{translate:'0 -4px',scale:'1.18',offset:.35},{translate:'0 -8px',scale:'1'}],340);
  return pop;
}
async function attackEffect(s,event,fighters) {
  const {side,moveType,damage,effectiveness,critical}=event, target=side==='foe' ? 'ally' : 'foe';
  const ultimate=event.kind==='ultimate', dir=side==='ally' ? 1 : -1;
  const actor=s.art(side), victim=s.art(target);
  if (ultimate) {
    const veil=fxNode(s.layer,'ultimate-veil');
    const cut=fxNode(veil,'ultimate-cut',`<div><small>${escapeHtml(fighters[side].name)}</small><strong>필살기!</strong></div>${battleSprite(fighters[side],side)}`);
    cut.dataset.type=moveType;
    s.animate(cut,[{transform:'translateX(-108%) skewY(-8deg)'},{transform:'translateX(0) skewY(-8deg)'}],240);
    await s.pause(670); veil.remove();
  }
  s.animate(actor,[{transform:'translate(0)'},{transform:`translate(${dir*-6}px,${dir*3}px)`,offset:.25},
    {transform:`translate(${dir*27}px,${dir*-13}px)`,offset:.58},{transform:'translate(0)'}],310);
  await s.pause(125);
  const shot=projectile(s,side,target,moveType ?? 'normal',ultimate);
  await s.pause(245);
  if (effectiveness>0) s.animate(victim,[{filter:'brightness(3)',transform:'translateX(-5px)'},{filter:'none',transform:'translateX(6px)'},
    {filter:'brightness(2.5)',transform:'translateX(-4px)'},{filter:'none',transform:'none'}],260);
  if (effectiveness>1 || ultimate) shake(s,s.arena,ultimate ? 6 : 3,300);
  const pop=effectiveness===0 ? null : hpNumber(s,target,-damage);
  const callouts=[];
  if (effectiveness===0) callouts.push(badgeEffect(s,target,'resisted','효과가 없어요'));
  else if (effectiveness>1) callouts.push(badgeEffect(s,target,'effective','효과가 굉장했다!'));
  else if (effectiveness<1) callouts.push(badgeEffect(s,target,'resisted','효과가 별로였다…'));
  if (critical) callouts.push(badgeEffect(s,target,'critical','급소!'));
  await s.pause(100);
  fighters[target].hp=Math.max(0,fighters[target].hp-damage);
  updateHp(s,fighters[target],target);
  await s.pause(235); shot.remove();
  await s.pause(185); pop?.remove(); callouts.forEach(el=>el.remove());
}
async function experienceEffect(s,e,ally) {
  const plate=s.arena.querySelector('.fighter-plate.ally'), active=e.uid===ally.uid;
  const track=plate.querySelector('.exp-track'), fill=track.firstElementChild;
  const progress=e.nextLevelExp ? e.exp/e.nextLevelExp : 1;
  const gain=active ? fxNode(plate,'exp-gain','+'+e.amount+' EXP') : null;
  if (active) {
    const before=ally.nextLevelExp ? ally.exp/ally.nextLevelExp : 1;
    const scale=n=>'scaleX('+n+')';
    const frames=[{transform:scale(before)},...(e.leveledUp ? [{transform:scale(1),offset:.45},{transform:scale(0),offset:.46}] : []),{transform:scale(progress)}];
    s.animate(fill,frames,560);
    fill.style.transform=scale(progress);
    track.setAttribute('aria-valuemax',e.nextLevelExp ?? 1);
    track.setAttribute('aria-valuenow',e.nextLevelExp ? e.exp : 1);
    Object.assign(ally,{exp:e.exp,nextLevelExp:e.nextLevelExp,level:e.level});
  } else {
    const reserve=s.party.find(member=>member.uid===e.uid);
    Object.assign(reserve,{exp:e.exp,nextLevelExp:e.nextLevelExp});
  }
  await s.pause(active ? 700 : 520);
  if (e.leveledUp) {
    s.caption(e.levelLine);
    if (active) {
      plate.querySelector('.fighter-name small').textContent='Lv.'+e.level;
      Object.assign(ally,{hp:e.hp,maxHp:e.maxHp});
      plate.querySelector('.hp-number span').textContent=e.maxHp;
      plate.querySelector('.hp-track').setAttribute('aria-valuemax',e.maxHp);
      updateHp(s,ally,'ally');
    } else {
      const slot=s.party.findIndex(p=>p.uid===e.uid);
      Object.assign(s.party[slot],{level:e.level,hp:e.hp,maxHp:e.maxHp});
      const strip=s.board.querySelector('.battle-bench [data-slot="'+slot+'"]');
      if (strip) strip.innerHTML=benchMember(s.party[slot]);
    }
    const badge=badgeEffect(s,'ally','level-up',active ? '✦ 레벨 업!' : '✦ '+e.name+' 레벨 업!');
    if (active) s.animate(plate,[{boxShadow:'0 0 0 transparent'},{boxShadow:'0 0 14px 4px #f2d16b',offset:.4},{boxShadow:'0 0 0 transparent'}],650);
    await s.pause(920); badge.remove();
  }
  gain?.remove();
}
async function evolutionEffect(s,e,ally,remaining) {
  const slot=s.party.findIndex(p=>p.uid===e.uid), member=s.party[slot];
  const active=ally.uid===e.uid, strip=s.board.querySelector('.battle-bench [data-slot="'+slot+'"]');
  const sprite=()=>active ? s.art('ally') : strip?.querySelector('.art');
  strip?.setAttribute('data-evolving','');
  s.animate(sprite(),[{filter:'none',opacity:1},{filter:'brightness(3)',opacity:.2}],220);
  await s.pause(220);
  Object.assign(member,e.incoming);
  if (strip) strip.innerHTML=benchMember(member);
  if (active) {
    // Evolution can change the growth group and the EXP bar's scale.
    delete ally.abilityName;
    Object.assign(ally,e.incoming);
    if (!e.incoming.form) delete ally.form;
    s.art('ally').innerHTML=battleSprite(ally,'ally');
    s.arena.querySelector('.fighter-plate.ally').outerHTML=fighterPlate(ally,remaining.ally,'ally');
  }
  s.animate(sprite(),[{filter:'brightness(3)',opacity:.3},{filter:'none',opacity:1}],340);
  await s.pause(1000);
  strip?.removeAttribute('data-evolving');
}
async function formEffect(s,side,fighter) {
  const unit=s.art(side);
  unit.innerHTML=battleSprite(fighter,side);
  s.animate(unit,[{filter:'brightness(1)'},{filter:'brightness(2.8)',offset:.32},{filter:'brightness(1)'}],340);
  await s.pause(850);
}
async function playEvent(s,e,fighters,remaining,after) {
  s.caption(e.line);
  const {side,kind}=e, unit=s.art(side);
  if (kind==='exp') return experienceEffect(s,e,fighters.ally);
  if (kind==='mega') {
    const sigil=s.at(side,'fx-mega',megaMark);
    s.animate(sigil,[{scale:'.6',opacity:0},{scale:'1.15',opacity:1},{scale:'1',opacity:1}],240);
    s.animate(unit,[{filter:'none'},{filter:'brightness(2.2)',opacity:.45}],240);
    await s.pause(240);
    if (side==='ally') {
      const {uid,exp,nextLevelExp}=fighters.ally;
      fighters.ally={...e.incoming,uid,exp,nextLevelExp};
      s.party[s.active]={...s.party[s.active],...fighters.ally};
    } else fighters.foe={...e.incoming};
    unit.innerHTML=battleSprite(fighters[side],side);
    s.arena.querySelector('.fighter-plate.'+side).outerHTML=fighterPlate(fighters[side],remaining[side],side);
    s.animate(unit,[{opacity:.55,scale:'.9'},{opacity:1,scale:'1'}],290);
    s.animate(sigil,[{opacity:1},{opacity:0,translate:'0 -12px'}],290);
    await s.pause(290); sigil.remove(); return;
  }
  if (kind==='evolve') return evolutionEffect(s,e,fighters.ally,remaining);
  if (kind==='form') {
    const fighter=fighters[side];
    delete fighter.battleForm;
    Object.assign(fighter,e.incoming);
    s.arena.querySelector('.fighter-plate.'+side).outerHTML=fighterPlate(fighter,remaining[side],side);
    return formEffect(s,side,fighter);
  }
  if (kind==='ability' || kind==='status') {
    if (e.hp!=null || e.heal>0) {
      const fighter=fighters[side];
      fighter.hp=e.hp ?? Math.min(fighter.maxHp,fighter.hp+e.heal);
      updateHp(s,fighter,side);
    }
    return s.pause(650);
  }
  if (kind==='rescued') { s.animate(s.art('foe'),[{filter:'contrast(2) invert(.7)'},{filter:'none'}],480); return s.pause(650); }
  if (['coinsLost','hesitate','coin','stolen','coordinates'].includes(kind)) return s.pause(800);
  if (kind==='attack' || kind==='ultimate') return attackEffect(s,e,fighters);
  if (kind==='shift') {
    const fighter=fighters[side];
    fighter.activeType=e.type; fighter.types=[e.type];
    unit.dataset.type=e.type;
    s.arena.querySelector('.fighter-plate.'+side+' .fighter-affinity').innerHTML=fighterAffinity(fighter);
    return s.pause(500);
  }
  if (kind==='switch') {
    if (fighters[side].hp) {
      s.animate(unit,[{transform:'scale(1)'},{transform:'scale(.06)',filter:'brightness(3)'}],210);
      const ball=s.at(side,'fx-ball',ballIcon('ball')); await s.pause(210); ball.remove();
    }
    if (side==='ally') {
      Object.assign(s.party[s.active],fighters.ally);
      // A voluntary switch can be followed by a forced switch in the same turn.
      s.active=e===s.lastAllySwitch ? after.active : s.party.findIndex((p,i)=>
        i!==s.active && p.hp>0 && after.members[i].hp===0 && p.speciesId===e.incoming.speciesId);
      const {uid,exp,nextLevelExp}=s.party[s.active];
      fighters.ally={...e.incoming,uid,exp,nextLevelExp};
      s.board.querySelector('.battle-bench').outerHTML=battleBench(s.party,s.active,true);
    } else {
      fighters.foe={...e.incoming};
    }
    unit.innerHTML=battleSprite(e.incoming,side);
    if (e.incoming.activeType) unit.dataset.type=e.incoming.activeType;
    else delete unit.dataset.type;
    s.arena.querySelector('.fighter-plate.'+side).outerHTML=fighterPlate(fighters[side],remaining[side],side);
    return releaseFighter(s,side,e.incoming);
  }
  if (kind==='faint') {
    s.animate(unit,[{transform:'translateY(0)',opacity:1},{transform:'translateY(25px) scale(.8)',opacity:0}],350);
    await s.pause(350); unit.style.opacity='0'; remaining[side]--;
    const alive=s.arena.querySelectorAll('.fighter-plate.'+side+' .pokeball:not(.spent)');
    alive[alive.length-1]?.classList.add('spent');
    return;
  }
  if (kind==='guard' || kind==='endure') {
    const effect=s.at(side,kind==='guard' ? 'fx-shield' : 'fx-endure',kind==='guard' ? '⬡' : 'HP 1 · 버티기!');
    s.animate(effect,[{scale:'.65',opacity:.25},{scale:'1',opacity:1,offset:.3},{scale:'1.08',opacity:.8}],450);
    let pop;
    if (kind==='guard' && Number.isInteger(e.heal) && e.heal>0) {
      const fighter=fighters[side];
      fighter.hp=Math.min(fighter.maxHp,fighter.hp+e.heal);
      updateHp(s,fighter,side);
      pop=hpNumber(s,side,e.heal);
    }
    await s.pause(480); effect.remove(); pop?.remove(); return;
  }
  if (kind==='won' || kind==='lost') {
    const opponent=after.opponent;
    s.arena.classList.add('intro-scene');
    const trainer=fxNode(s.layer,'intro-trainer',portrait(opponent,kind==='won' ? 'lose' : 'idle'));
    s.animate(trainer,[{transform:'translateX(95%)'},{transform:'translateX(0)'}],250);
    const bubble=fxNode(s.layer,'intro-bubble');
    bubble.textContent='“'+(kind==='won' ? opponent.lines.defeat : opponent.lines.victory)+'”';
    await s.pause(1150);
  }
}
function animateRewards() {
  const result=$('battle').querySelector('.battle-result');
  if (!result || buddyMotion.matches) return;
  $('battle').querySelector('.battle-quote .trainer-portrait')?.animate(
    [{transform:'translateX(-20px)',opacity:0},{transform:'none',opacity:1}],{duration:340,easing:'ease-out'});
  if (result.classList.contains('won')) {
    const rain=fxNode(result,'result-confetti');
    for (let i=0;i<22;i++) {
      const bit=fxNode(rain,'confetti-bit');
      bit.style.left=(i*47%100)+'%'; bit.style.background=['#f8ce68','#58dbc8','#ee805e','#fff5b0'][i%4];
      bit.animate([{transform:'translateY(-10px) rotate(0)',opacity:1},{transform:'translateY(160px) rotate(205deg)',opacity:0}],
        {duration:700+i%5*65,delay:i%7*28,fill:'both'});
    }
    setTimeout(()=>rain.remove(),1200);
  }
  const values=Array.from($('battle').querySelectorAll('[data-total]'));
  const start=performance.now();
  function frame(now) {
    if (!result.isConnected) return;
    const t=Math.min(1,(now-start)/500);
    for (const node of values) node.textContent=Math.round(Number(node.dataset.total)*(1-(1-t)**2));
    if (t<1 && !document.hidden) requestAnimationFrame(frame);
    else for (const node of values) node.textContent=node.dataset.total;
  }
  requestAnimationFrame(frame);
}
async function playBattleSequence(replay) {
  const s=scenePlayer(replay);
  s.board.setAttribute('aria-busy','true');
  try {
    if (replay.intro) await introBattle(s,replay.before);
    const fighters={ally:{...replay.before.ally,...replay.before.members[replay.before.active]},foe:{...replay.before.foe}};
    const remaining={ally:replay.before.allyRemaining,foe:replay.before.foeRemaining};
    for (const e of replay.events) { s.signal.throwIfAborted(); await playEvent(s,e,fighters,remaining,replay.after); }
  } catch (error) {
    if (!s.signal.aborted) console.error('배틀 연출',error);
  } finally {
    if (battlePlayback===replay) {
      stopBattlePlayback(); renderBattle(); scheduleAutoBattle();
      if (['won','lost'].includes(replay.after.phase)) animateRewards();
    }
  }
}
