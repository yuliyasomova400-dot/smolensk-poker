import {onlineSession,rpc,requestId} from './poker-api.js';
import {animateDeal} from './deal.js';
import {seatMenu,seatLabel,remaining,waitingText} from './seat-menu.js';
import {connectionMessage,settlement,tableStreet} from './online-ui.js?v=entry1';
import {inviteUrl, roomCode, duelUrl} from './invite.js?v=duel1';
const $=id=>document.getElementById(id),money=n=>Number(n||0).toLocaleString('ru-RU');
const rid=new URLSearchParams(location.search).get('onlineRoom');
let state=null,pollTimer,busy=false,loading=false,stopped=false,clockOffset=0,lastTurn='',lastSettlement='',errorText='';
let retryRequest=null;
let dealing=false,dealTimer,roundTrip=0;
let actionNotice='',noticeUntil=0,audio=null;
document.addEventListener('pointerdown',()=>{audio??=new (window.AudioContext||window.webkitAudioContext)();audio.resume().catch(()=>{});},{once:true});
function sound(frequency){if(!audio||localStorage.getItem('smolenskSound')==='off')return;const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime;o.frequency.value=frequency;g.gain.setValueAtTime(.025*Number(localStorage.getItem('smolenskVolume')||.55),t);g.gain.exponentialRampToValueAtTime(.001,t+.12);o.connect(g).connect(audio.destination);o.start();o.stop(t+.13);}
const ready=document.createElement('button');ready.className='ready-button';ready.textContent='Я ГОТОВ';ready.hidden=true;ready.disabled=true;
const leave=document.createElement('button');leave.className='leave-button';leave.textContent='ВЫЙТИ ИЗ КОМНАТЫ';leave.hidden=true;
document.querySelector('.table-page').append(ready,leave);
const seatsUI=seatMenu(()=>state,seatAction);
const timeBank=document.createElement('button');
timeBank.className='bank-time';timeBank.hidden=true;timeBank.onclick=()=>seatAction('bank');
leave.after(timeBank);
const inviteStyle=document.createElement('link');
inviteStyle.rel='stylesheet';
inviteStyle.href='css/invite.css?v=break1';
document.head.append(inviteStyle);
const invite=document.createElement('button');
invite.className='invitation';
invite.hidden=true;
ready.before(invite);
const dialog=document.createElement('dialog');
dialog.className='invite-dialog';
dialog.setAttribute('aria-labelledby','inviteTitle');
dialog.innerHTML=`
 <h2 id="inviteTitle">Пригласить друга</h2>
 <p id="inviteRoom"></p>
 <div id="sharePanel">
  <input id="inviteLink" type="text" aria-label="Ссылка на стол" readonly>
  <button class="primary" id="copyInvite">Скопировать ссылку</button>
  <button id="sendInvite">Поделиться…</button>
 </div>
 <small id="copyStatus" role="status"></small>
 <small id="inviteHelp"></small>
 <div id="roster"></div>
 <small>Зелёный — в сети, серый — нет связи. Перерыв и сохранение места без связи — до 5 минут.</small>
 <button id="rotateInvite">Заменить ссылку</button>
 <button id="closeRoom" class="danger-action">Удалить стол</button>
 <form method="dialog"><button>Закрыть</button></form>`;
document.body.append(dialog);
$('sendInvite').hidden=!navigator.share;
const isHost=()=>state?.me===state?.room.owner_id;

function refreshDialog(){
 const {room,players,me,reserved}=state;
 const host=isHost(),duel=room.is_private;
 const share=!duel || (host && state.invite);
 setText($('inviteTitle'),duel?'Закрытый стол':'Открытый стол');
 setText($('inviteRoom'),room.name+' · '+room.blinds+(duel?' · На двоих':' · '+room.code));
 $('sharePanel').hidden=!share;
 $('inviteLink').value=!share?'':duel?duelUrl(state.invite):inviteUrl(room.code);
 setText($('inviteHelp'),!duel?'Стол открыт для всех. Перед началом нажмите «Я готов».':
    !host?'Вы приглашены в игру вдвоём. Для начала оба нажмите «Я готов».':
    reserved?'Ссылка закреплена за гостем. Для повторного входа откройте её в том же браузере.':
    'Отправьте ссылку только другу. Первый вошедший займёт второе место. Затем оба нажмите «Я готов».');
 $('closeRoom').hidden=!host;
 $('rotateInvite').hidden=!host || !duel || players.some(p=>p.id!==me);
 const roster=$('roster');
 const key=JSON.stringify(players.map(p=>[p.id,p.name,p.connected,p.ready,p.mode,p.pending]));
 if(roster.dataset.key===key)return;
 roster.dataset.key=key;
 roster.replaceChildren();
 for(const p of players){
    const row=document.createElement('div'),name=document.createElement('span');
    row.className='member';
    name.className=p.connected?'present':'away';
    name.textContent=p.name+(p.id===me?' · вы':'')+(p.id===room.owner_id?' · хозяин':'')+
        (p.mode!=='active'?' · '+seatLabel(p,Date.now()+clockOffset):!p.connected?' · нет связи':p.ready?' · готов':'');
    row.append(name);
    if(host && p.id!==me){
        const kick=document.createElement('button');
        kick.textContent='Исключить';
        kick.onclick=()=>manage('kick',p);
        row.append(kick);
    }
    roster.append(row);
 }
}
async function manage(op,player){
 if(busy || !isHost())return;
 const question=op==='close'?'Удалить стол для всех? Войти по старой ссылке будет нельзя.':
   op==='rotate'?'Отменить прежнее приглашение и создать новую ссылку?':
   'Исключить игрока «'+player.name+'»? Этот профиль больше не сможет войти за стол.';
 if(!confirm(question))return;
 busy=true;
 try{
    await rpc('poker_manage',{p_room:rid,p_op:op,p_player:player?.id??null});
    if(op==='close'){stopped=true;clearTimeout(pollTimer);location.replace('rooms-online.html');return;}
    dialog.close();
    if(state.room.is_private) state.invite=null;
    actionNotice=state.room.is_private?'Новая ссылка доступна в приглашении':'Игрок исключён';
    noticeUntil=Date.now()+4000;
 }catch(e){$('copyStatus').textContent=connectionMessage(e);}
 finally{busy=false;await poll();}
}
$('closeRoom').onclick=()=>manage('close');
$('rotateInvite').onclick=()=>manage('rotate');
invite.onclick=()=>{
 $('copyStatus').textContent='';
 refreshDialog();
 dialog.showModal();
};
$('inviteLink').onclick=()=> $('inviteLink').select();
$('copyInvite').onclick=async()=>{
 try {
  await navigator.clipboard.writeText($('inviteLink').value);
  $('copyStatus').textContent='Ссылка скопирована';
 } catch {
  $('inviteLink').focus();
  $('inviteLink').select();
  $('copyStatus').textContent='Скопируйте выделенную ссылку вручную.';
 }
};
$('sendInvite').onclick=async()=>{
 try {
  await navigator.share({title:'Смоленский покер',text:state.room.is_private?'Сыграем вдвоём?':'Присоединяйся за стол · '+state.room.code,url:$('inviteLink').value});
 } catch(e) {
  if(e.name!=='AbortError') $('copyStatus').textContent='Скопируйте ссылку и отправьте её в мессенджере.';
 }
};
$('newHand').style.display='none';
document.querySelectorAll('.seat,.hero').forEach(el=>el.style.display='none');
$('hole').replaceChildren();$('community').replaceChildren();$('pot').textContent='0';
$('status').textContent='Подключаемся к столу…';
['fold','check','call','raise','allInBtn'].forEach(id=>$(id).disabled=true);
function displaySeat(real){
 const mine=state?.players.find(p=>p.id===state.me);
 if(state?.players.length===2)return real===mine?.seat?4:1;
 return ((real-(mine?.seat||4)+9)%6)+1;
}
function seatEl(real){const s=displaySeat(real);return s===4?document.querySelector('.hero'):document.querySelector(`.seat-${s}`);}
function setText(el,text){if(el.textContent!==text)el.textContent=text;}
function cards(root,values,backs=false,small=false){
 const key=JSON.stringify([values,backs,small]);if(root.dataset.cards===key)return;
 root.dataset.cards=key;
 // Keep revealed board cards mounted when the next street arrives.
 const extend=root===$('community') && Array.from(root.children).every((card,i)=>card.textContent===values[i]);
 if(!extend)root.replaceChildren();
 for(const value of values.slice(root.childElementCount)){const el=document.createElement('div');el.className=(small?'mini-card':'card')+(backs?' back':small?' face':'')+(/[♥♦]/.test(value)?' red':'');el.textContent=backs?'◆':value;root.append(el);}
}
function controls(){
 const me=state?.players.find(p=>p.id===state.me),active=state&&['preflop','flop','turn','river'].includes(state.street);
 const myTurn=active&&state.acting===me?.seat&&!busy&&!errorText&&!dealing;
 const due=Math.max(0,(state?.bet||0)-(me?.bet||0)),opponent=state?.players.some(p=>p.id!==state.me&&p.inHand&&!p.folded&&p.chips>0);
 $('fold').disabled=!myTurn;$('check').disabled=!myTurn||due>0;$('call').disabled=!myTurn||due===0;
 setText($('call'),`КОЛЛ ${money(Math.min(due,me?.chips||0))}`);
 const max=(me?.bet||0)+(me?.chips||0),canRaise=myTurn&&max>state.bet&&me.canRaise&&opponent;
 const min=Math.min(max,(state?.bet||0)+(state?.minRaise||100));
 const slider=$('betSlider'),key=state?`${state.version}:${state.acting}:${min}:${max}`:'';
 if(lastTurn!==key){
  lastTurn=key;slider.min=String(Math.min(max,Math.ceil(min/50)*50));slider.max=String(max);slider.step='50';slider.value=slider.min;
 }
 $('raise').disabled=!canRaise;$('allInBtn').disabled=!myTurn||(max>state.bet&&!canRaise);
 $('betControl').classList.toggle('show',!!myTurn);slider.disabled=!canRaise;
 document.querySelectorAll('[data-bet-fraction]').forEach(b=>b.disabled=!canRaise);
 setText($('betAmount'),money(slider.value));setText($('raise'),`${state?.bet?'РЕЙЗ ДО':'СТАВКА'} ${money(slider.value)}`);
 const waiting=state&&['waiting','finished'].includes(state.street);
 const away=me&&me.mode!=='active';
 timeBank.hidden=!myTurn||!me.bank||state.clockMode!=='normal';
 timeBank.textContent='+'+(me?.bank||0)+' с';
 if(seatsUI.menu.open)seatsUI.refresh();
 document.querySelector('.table-page').classList.toggle('waiting-room',!!waiting);
 ready.hidden=!waiting&&!away;
 ready.disabled=busy||!me||(!away&&!me.chips)||!!errorText;
 ready.textContent=away?(me.owesBlind?'ВЕРНУТЬСЯ · ББ':'Я ВЕРНУЛСЯ'):me?.ready?'ОТОЙТИ':'Я ГОТОВ';
 ready.classList.toggle('return-live',!!away&&!waiting);
 leave.hidden=!waiting;leave.disabled=busy;
 invite.hidden=!waiting || !roomCode(state?.room?.code);
 if(!invite.hidden) {
  const title=state.room.is_private
   ? (isHost() ? (state.reserved?'Управление столом':'Пригласить друга') : 'Участники стола')
   : 'Пригласить друга · '+state.room.code;
  setText(invite,title);
  if(dialog.open)refreshDialog();
 }
 if(!waiting && dialog.open) dialog.close();
}
function chipNodes(root,amount,pile=false){
 if(root.dataset.amount===String(amount))return;root.dataset.amount=String(amount);root.replaceChildren();
 // The caption is authoritative. Limit decorative stacks, including odd chips after a split.
 let left=amount,index=0;
 const limit=pile?6:3;
 for(const value of [1000,500,100,50,25,1]){while(left>=value && index<limit){left-=value;const chip=document.createElement('span');chip.className=`poker-chip chip-${value}`;chip.textContent=String(value);if(pile){chip.style.left=`${(index%5)*12}px`;chip.style.top=`${Math.floor(index/5)*-1.2}px`;chip.style.transform=`rotate(${index%2?9:-6}deg)`;}root.append(chip);index++;}}
 root.setAttribute('aria-label',`${money(amount)} фишек`);
}
function draw(previous=null){
 const s=state,me=s.players.find(p=>p.id===s.me),active=['preflop','flop','turn','river','showdown'].includes(s.street);
 const signed=n=>(n>0?'+':'')+money(n);
 const titles={waiting:'ОЖИДАНИЕ',preflop:'ПРЕФЛОП',flop:'ФЛОП',turn:'ТЁРН',river:'РИВЕР',showdown:'ВСКРЫТИЕ',finished:'ЗАВЕРШЕНО'};
 setText(document.querySelector('.table-info'),`${s.room.name} · ${s.room.blinds} · ${s.room.is_private?'Закрытый':s.room.code}`);
 document.querySelector('.table-page').classList.toggle('showing-result',s.street==='finished');
 setText($('stage'),titles[s.street]||s.street);setText($('pot'),money(s.pot));setText($('stack'),money(me?.chips));
 for(let i=1;i<=6;i++){
  const el=i===4?document.querySelector('.hero'):document.querySelector(`.seat-${i}`);
  const occupied=s.players.some(p=>displaySeat(p.seat)===i);
  el.style.display=occupied?'block':'none';
  if(!occupied)el.querySelectorAll('.mini-hole,.dealer-button,.seat-bet,.win-badge,.seat-state').forEach(node=>node.remove());
 }
 for(const p of s.players){
  const el=seatEl(p.seat),hero=displaySeat(p.seat)===4;
  const nameLabel=hero?$('heroName'):el.querySelector('.seat-label b');
  setText(nameLabel,p.name);
  nameLabel.title=p.name+(p.connected?' · в сети':' · нет связи');
  nameLabel.classList.toggle('present',!!p.connected);
  nameLabel.classList.toggle('away',!p.connected);
  setText(hero?$('heroStack'):el.querySelector('.seat-label span'),money(p.chips));
  let tag=el.querySelector('.seat-state');
  if(!tag){tag=document.createElement('div');tag.className='seat-state';el.append(tag);}
  tag.textContent=seatLabel(p,Date.now()+clockOffset);
  tag.hidden=!tag.textContent;
  el.classList.toggle('sitting-out',p.mode!=='active');
  el.classList.toggle('weak-link',!!(p.connected&&(p.lagging||(hero&&roundTrip>1500))));
  const img=el.querySelector('img'),src=/^images\/avatars\/[\w-]+\.png$/.test(p.avatar)?p.avatar:'images/avatars/10-river-cathedral.png';
  if(img.getAttribute('src')!==src)img.src=src;
  el.classList.toggle('active',active&&s.acting===p.seat);el.classList.toggle('folded',active&&p.folded);
  let box=el.querySelector('.mini-hole');
  if(!hero){if(!box){box=document.createElement('div');box.className='mini-hole online-backs';el.append(box);}cards(box,p.inHand&&active?(p.cards.length?p.cards:['?','?']):[],!p.cards.length,true);}
  let dealer=el.querySelector('.dealer-button');if(active&&p.seat===s.button){if(!dealer){dealer=document.createElement('div');dealer.className='dealer-button';dealer.textContent='D';el.append(dealer);}}else dealer?.remove();
  let bet=el.querySelector('.seat-bet');if(!bet){bet=document.createElement('div');bet.className='seat-bet';el.append(bet);}
  const amount=active?p.bet:0;
  if(bet.dataset.bet!==String(amount)){bet.dataset.bet=String(amount);bet.replaceChildren();if(amount){const stack=document.createElement('div');stack.className='chip-stack';chipNodes(stack,amount);const text=document.createElement('span');text.textContent=money(amount);bet.append(stack,text);}}
  const old=previous?.players.find(x=>x.id===p.id);if(old&&p.bet>old.bet&&previous.room.hand_number===s.room.hand_number){sound(850);bet.animate([{transform:'translate(-50%,-12px)',opacity:.4},{transform:'translate(-50%,0)',opacity:1}],{duration:350});}
 }
 cards($('hole'),active?me?.cards||[]:[]);$('hole').classList.toggle('folded',!!me?.folded);
 if(s.street!=='preflop'){
  clearTimeout(dealTimer);
  dealing=false;
 }else if(previous && previous.room.hand_number!==s.room.hand_number && !document.hidden){
  const seats=s.players.filter(p=>p.inHand).map(p=>p.seat);
  const duration=animateDeal(seats,s.button,seat=>displaySeat(seat)===4?$('hole').children:seatEl(seat).querySelector('.mini-hole').children);
  if(duration){
   dealing=true;
   dealTimer=setTimeout(()=>{dealing=false;draw(state);},duration);
  }
 }
 cards($('community'),active?s.board:[]);
 if(active&&previous&&s.board.length>previous.board.length)sound(350);
 chipNodes($('potChipPile'),active?Math.max(0,s.pot-s.players.reduce((n,p)=>n+p.bet,0)):0,true);
 const actor=s.players.find(p=>p.seat===s.acting);
 let text=waitingText(s,Date.now()+clockOffset);
 if(active&&me?.mode==='active'){
  text=s.street==='showdown'?'Вскрытие — определяем победителя…':actor?
   (actor.id===s.me?'Ваш ход':'Ходит '+actor.name):'Открываем следующую улицу…';
  if(actor&&s.clockMode==='reconnect')text=actor.connected?'Связь восстановлена · '+text:'Ждём подключения · '+actor.name;
  if(actor&&s.clockMode==='bank')text+=' · запас времени';
 }
 if(dealing)text='Раздача карт…';
 setText($('status'),errorText||(Date.now()<noticeUntil?actionNotice:text));$('status').classList.add('show');
 if(s.street==='finished'){
  const key=`${s.room.hand_number}:${s.version}`;
  if(lastSettlement!==key){
   lastSettlement=key;$('handResult').replaceChildren();
   const title=document.createElement('div');title.textContent='ИТОГ РАЗДАЧИ';$('handResult').append(title);
   for(const {seat,award,refund,net} of settlement(s.payouts,s.contributions)){
    const winner=s.players.find(p=>p.seat===seat&&p.inHand),score=s.showdown.find(p=>p.seat===seat),row=document.createElement('section');
    const name=document.createElement('div');
    name.textContent=(winner?.name||'Игрок')+(net===null?'':' · итог '+signed(net));
    const detail=document.createElement('small');
    detail.textContent=[award?'Выплата '+money(award):'',refund?'Возврат '+money(refund):''].filter(Boolean).join(' · ');
    row.append(name,detail);
    if(score&&award){const hand=document.createElement('div');hand.className='winning-cards';for(const c of score.cards){const card=document.createElement('span');card.className='winning-card'+(/[♥♦]/.test(c)?' red':'');card.textContent=c;hand.append(card);}const combo=document.createElement('small');combo.textContent=score.combination;row.append(hand,combo);}
    $('handResult').append(row);
    if(winner&&award){animatePayout(seat,net===null?'Выплата '+money(award):signed(net));sound(660);}
   }
  }
  $('handResult').classList.add('show');
 }else{$('handResult').classList.remove('show');}
 controls();
}
function animatePayout(seat,amount){
 const target=seatEl(seat),page=document.querySelector('.table-page'),r=page.getBoundingClientRect(),to=target.getBoundingClientRect(),from=$('pot').getBoundingClientRect();
 const chip=document.createElement('div');chip.className='payout-token';chip.textContent='●';chip.style.left=`${from.left+from.width/2-r.left}px`;chip.style.top=`${from.top-r.top}px`;page.append(chip);
 const animation=chip.animate([{transform:'translate(0,0)',opacity:1},{transform:`translate(${to.left+to.width/2-from.left-from.width/2}px,${to.top-from.top}px)`,opacity:0}],{duration:900,easing:'ease-in-out'});
 animation.finished.then(()=>{chip.remove();const badge=document.createElement('div');badge.className='win-badge';badge.textContent=amount;target.append(badge);setTimeout(()=>badge.remove(),2400);});
}
async function poll(){
 if(stopped||loading||document.hidden)return;loading=true;clearTimeout(pollTimer);
 try{
  const started=performance.now();
  const next=await rpc('poker_snapshot',{p_room:rid});
  roundTrip=performance.now()-started;
  if(next.left){stopped=true;location.replace('rooms-online.html?notice=left');return;}
  clockOffset=Date.parse(next.serverNow)-Date.now();
  const previous=state;
  const settled=next.street==='finished'&&next.resumeAt&&remaining(next.resumeAt,Date.now()+clockOffset)===0;
  state={...next,street:settled?'waiting':tableStreet(previous,next)};

  errorText='';
  draw(previous);
  document.documentElement.classList.remove('joining-table');
 }
 catch(e){
  if(/Место освобождено|Вы не за столом/.test(e.message)){
   stopped=true;
   location.replace('rooms-online.html?notice=left');
   return;
  }
  errorText='Связь потеряна. Восстанавливаем стол…';setText($('status'),errorText);controls();}
 finally{loading=false;if(!stopped)pollTimer=setTimeout(poll,1200);}
}
async function act(action,amount=0){
 if(busy||!state)return;busy=true;controls();
 // A lost response must not turn a later fold into a retry of an old raise.
 const repeat=retryRequest && retryRequest.p_version===state.version &&
    retryRequest.p_action===action && retryRequest.p_amount===amount;
 const pending=repeat?retryRequest:{p_room:rid,p_action:action,p_amount:amount,p_version:state.version,p_request:requestId()};
 try{await rpc('poker_action',pending);retryRequest=null;noticeUntil=0;}
 catch(e){actionNotice=connectionMessage(e);noticeUntil=Date.now()+5000;retryRequest=/fetch|network|timeout/i.test(e.message)?pending:null;}
 finally{busy=false;await poll();}
}
async function seatAction(op){
 if(!state||busy||stopped)return;
 busy=true;controls();
 try{
  await rpc('poker_seat',{p_room:rid,p_op:op,p_version:state.version});
  if(op==='leave'&&!(state.room.status==='playing'&&state.players.some(p=>p.id===state.me&&p.inHand))){
   stopped=true;location.replace('rooms-online.html');return;
  }
  noticeUntil=0;
 }catch(e){actionNotice=connectionMessage(e);noticeUntil=Date.now()+4000;}
 finally{busy=false;await poll();}
}
async function setReady(value){
 if(busy||stopped)return;
 busy=true;controls();
 try{await rpc('poker_ready',{p_room:rid,p_ready:value});}
 catch(e){actionNotice=connectionMessage(e);noticeUntil=Date.now()+4000;}
 finally{busy=false;await poll();}
}
ready.onclick=()=>{
 const me=state.players.find(p=>p.id===state.me);
 if(me.mode!=='active')seatAction('return');
 else if(me.ready)seatAction('away');
 else setReady(true);
};
leave.onclick=seatsUI.leave;
$('backBtn').onclick=()=>{
 if(!state){location.href='rooms-online.html';return;}
 seatsUI.refresh();seatsUI.menu.showModal();
};
$('fold').onclick=()=>act('fold');$('check').onclick=()=>act('check');$('call').onclick=()=>act('call');$('raise').onclick=()=>act('raise',Number($('betSlider').value));$('allInBtn').onclick=()=>act('all_in');
$('betSlider').oninput=()=>controls();
document.querySelectorAll('[data-bet-fraction]').forEach(b=>b.onclick=()=>{const slider=$('betSlider'),me=state.players.find(p=>p.id===state.me),due=Math.max(0,state.bet-me.bet);slider.value=String(Math.max(Number(slider.min),Math.min(Number(slider.max),Math.ceil((state.bet+(state.pot+due)*Number(b.dataset.betFraction))/50)*50)));controls();});
$('settingsToggle').onclick=()=>$('gameSettings').classList.toggle('show');
$('volumeSlider').oninput=e=>localStorage.setItem('smolenskVolume',Number(e.target.value)/100);
$('speedSlider').oninput=e=>localStorage.setItem('smolenskMotionSpeed',Number(e.target.value)/100);
$('soundToggle').onclick=()=>{const off=localStorage.getItem('smolenskSound')!=='off';localStorage.setItem('smolenskSound',off?'off':'on');$('soundToggle').textContent=off?'🔇':'🔊';};
const clock=setInterval(()=>{
 if(state&&!errorText&&Date.now()>=noticeUntil&&!dealing){
  const me=state.players.find(p=>p.id===state.me);
  if(me&&(me.mode!=='active'||['waiting','finished'].includes(state.street))){
   const now=Date.now()+clockOffset;
   setText($('status'),waitingText(state,now));
   $('status').classList.toggle('expiry-warning',!!me.awayUntil&&remaining(me.awayUntil,now)<=30);
  }else $('status').classList.remove('expiry-warning');
 }
 const timer=$('turnTimer');if(!state?.acting||!state.deadline||!['preflop','flop','turn','river'].includes(state.street)){timer.style.display='none';return;}const left=Math.max(0,Math.ceil((Date.parse(state.deadline)-Date.now()-clockOffset)/1000));timer.style.display='grid';setText(timer,String(left));timer.classList.toggle('danger',left<=3);},200);
window.addEventListener('pageshow',event=>{if(event.persisted) location.reload();});
window.addEventListener('online',poll);document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll();});
window.addEventListener('pagehide',()=>{stopped=true;clearTimeout(pollTimer);clearTimeout(dealTimer);clearInterval(clock);});
try{if(!await onlineSession())location.replace('login.html');else await poll();}catch(e){setText($('status'),connectionMessage(e));}
