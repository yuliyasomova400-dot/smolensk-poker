import {currentUser} from './test-db.js';
import {animateDeal,dealOrder} from './deal.js';
import {positions, limits, presets, bestHand, combination, settle, decide} from './training-rules.js';
const player=currentUser()||{nickname:'Игрок',chips:10000,avatar:'images/avatars/10-river-cathedral.png'};
const $=id=>document.getElementById(id),status=$('status'),potEl=$('pot'),stackEl=$('stack'),heroStack=$('heroStack'),heroName=$('heroName'),community=$('community'),hole=$('hole'),stage=$('stage'),newHand=$('newHand'),result=$('handResult');
const rankNames=['2','3','4','5','6','7','8','9','10','J','Q','K','A'],suits=[['♠',false],['♥',true],['♦',true],['♣',false]],streetNames=['ПРЕФЛОП','ФЛОП','ТЁРН','РИВЕР'];
let soundOn=localStorage.getItem('smolenskSound')!=='off',masterVolume=Number(localStorage.getItem('smolenskVolume')||.55),motionSpeed=Number(localStorage.getItem('smolenskMotionSpeed')||1),audioCtx=null,audioReady=false;
function unlockAudio(){if(!soundOn)return;audioCtx??=new (window.AudioContext||window.webkitAudioContext)();audioCtx.resume();audioReady=true}
function tone(freq,duration=.09,type='sine',volume=.045,delay=0){if(!soundOn||!audioReady||!audioCtx)return;const start=audioCtx.currentTime+delay,osc=audioCtx.createOscillator(),gain=audioCtx.createGain();osc.type=type;osc.frequency.setValueAtTime(freq,start);gain.gain.setValueAtTime(.0001,start);gain.gain.exponentialRampToValueAtTime(Math.max(.0001,volume*masterVolume),start+.012);gain.gain.exponentialRampToValueAtTime(.0001,start+duration);osc.connect(gain).connect(audioCtx.destination);osc.start(start);osc.stop(start+duration+.02)}
function soundCard(delay=0){tone(180,.055,'triangle',.025,delay);tone(110,.08,'sine',.018,delay+.025)}
function soundChip(){tone(920,.055,'square',.025);tone(1350,.07,'sine',.035,.045)}
function soundAction(kind){if(kind==='fold'){tone(145,.16,'sawtooth',.025)}else if(kind==='check'){tone(420,.055,'triangle',.025)}else{soundChip()}}
function soundTick(){tone(760,.085,'square',.035)} function soundPass(){tone(210,.22,'sawtooth',.04);tone(125,.3,'sine',.03,.12)}
function soundWin(){[523,659,784,1047].forEach((f,i)=>tone(f,.38,'triangle',.05,i*.12))}
document.addEventListener('pointerdown',unlockAudio,{once:true});
const safeJSON=(value,fallback)=>{try{return JSON.parse(value)||fallback}catch{return fallback}};
const roomCode=new URLSearchParams(location.search).get('room')||'',roomData=roomCode?safeJSON(localStorage.getItem('smolenskRoomsV1'),{})[roomCode]||null:null,roomClient=sessionStorage.smolenskRoomClient||'',roomMember=roomData?.players?.find(p=>p.id===roomClient);
const defaultNames=['','Соборный','Крепостной','Воевода',player?.nickname||'Игрок','Днепровский','Орёл'],names=defaultNames.map((n,i)=>roomData?.players.find(p=>p.seat===i)?.name||n);
const savedStacks=safeJSON(localStorage.getItem('smolenskPokerStacks'),null);
const P=Array.from({length:7},(_,i)=>i?{seat:i,name:names[i],chips:roomData?.stack??savedStacks?.[i]??(i===4?(player?.chips||10000):10000),hole:[],bet:0,committed:0,folded:false,allIn:false}:null);
const seatEl=s=>document.querySelector(`[data-seat="${s}"]`),next=s=>s===6?1:s+1,active=()=>P.slice(1).filter(p=>!p.folded&&p.hole.length===2);
function shuffle(){deck=[];for(const r of rankNames)for(const [s,red] of suits)deck.push({r,s,red,v:rankNames.indexOf(r)+2});for(let i=deck.length-1;i;i--){const j=Math.floor(Math.random()*(i+1));[deck[i],deck[j]]=[deck[j],deck[i]]}}
function draw(){return deck.pop()} function money(n){return n.toLocaleString('ru-RU')}
function cardEl(c,small=false,face=true){const d=document.createElement('div');d.className=small?'mini-card'+(face?' face':'')+(face&&c.red?' red':''):'card'+(c.red?' red':'');if(face)d.dataset.suit=c.s;d.textContent=face?c.r+c.s:'◆';return d}
const denominations=[1000,500,100,50];
function chipValues(amount){const out=[];let left=amount;for(const value of denominations){while(left>=value){out.push(value);left-=value}}if(left>0)out.push(left);return out.slice(0,18)}
function chipEl(value,flying=false){const c=document.createElement('div');c.className=`poker-chip chip-${value}${flying?' flying-chip':''}`;c.textContent=value===1000?'1K':value;return c}
function paintBet(el,amount){el.innerHTML='';if(!amount)return;const stack=document.createElement('div');stack.className='chip-stack';chipValues(amount).slice(0,3).forEach(v=>stack.append(chipEl(v)));const cap=document.createElement('span');cap.className='bet-caption';cap.textContent=money(amount);el.append(stack,cap)}
function paintPot(){const el=$('potChipPile'),onTable=P.slice(1).reduce((n,p)=>n+p.bet,0),collected=Math.max(0,pot-onTable),values=chipValues(collected).slice(0,6);el.innerHTML='';values.forEach((v,i)=>{const c=chipEl(v),column=i%6,row=Math.floor(i/6),jitter=((i*17)%7-3)*.035;c.style.left=`${.45+column*1.42+jitter}cqw`;c.style.top=`${1.05+row*.42+((i*11)%3)*.06}cqw`;c.style.transform=`rotate(${((i*29)%31)-15}deg)`;c.style.zIndex=String(i+1);c.title=`Фишка ${v}`;el.append(c)})}
function flyChips(seat,amount){const root=$('chipFlightLayer'),table=document.querySelector('.table-page'),avatar=seatEl(seat)?.querySelector('.seat-avatar,.hero-avatar');if(!root||!table||!avatar)return;const from=avatar.getBoundingClientRect(),tr=table.getBoundingClientRect();let target=seatEl(seat).querySelector('.seat-bet')?.getBoundingClientRect();if(!target)target={left:tr.left+tr.width/2,top:tr.top+tr.height/2,width:0,height:0};chipValues(amount).forEach((value,i)=>{const c=chipEl(value,true),sx=from.left+from.width/2-tr.left-14,sy=from.top+from.height/2-tr.top-14,tx=target.left+target.width/2-tr.left-14,ty=target.top+target.height/2-tr.top-14;c.style.left=sx+'px';c.style.top=sy+'px';root.append(c);animateChip(c,[{transform:'translate(0,0) rotate(0deg)',opacity:.9},{transform:`translate(${(tx-sx)*.55}px,${(ty-sy)*.45-18}px) rotate(${90+i*24}deg)`,opacity:1,offset:.55},{transform:`translate(${tx-sx}px,${ty-sy}px) rotate(${190+i*35}deg)`,opacity:1}],{duration:430+i*45,easing:'cubic-bezier(.2,.8,.3,1)',fill:'forwards'}).finished.then(()=>c.remove())})}
function collectChips(){const root=$('chipFlightLayer'),tr=document.querySelector('.table-page').getBoundingClientRect(),potRect=$('potChipPile').getBoundingClientRect();for(let s=1;s<=6;s++){if(!P[s].bet)continue;const source=seatEl(s).querySelector('.seat-bet').getBoundingClientRect();chipValues(P[s].bet).forEach((value,i)=>{const c=chipEl(value,true),sx=source.left+source.width/2-tr.left-14,sy=source.top+source.height/2-tr.top-14,tx=potRect.left+potRect.width/2-tr.left-14+(i%6-3)*7,ty=potRect.top+potRect.height/2-tr.top-14+(i%4)*3;c.style.left=sx+'px';c.style.top=sy+'px';root.append(c);animateChip(c,[{transform:'translate(0,0) scale(1)'},{transform:`translate(${tx-sx}px,${ty-sy}px) scale(.82) rotate(${240+i*30}deg)`}],{duration:480+i*18,easing:'ease-in',fill:'forwards'}).finished.then(()=>c.remove())})}}
function say(t,hold=false){status.textContent=t;status.classList.add('show');clearTimeout(window.__t);if(!hold)window.__t=setTimeout(()=>status.classList.remove('show'),1500)}
function saveStacks(){localStorage.setItem('smolenskPokerStacks',JSON.stringify(P.map(p=>p?.chips??0)))}
function render(){potEl.textContent=money(pot);stackEl.textContent=money(P[4].chips);heroStack.textContent=money(P[4].chips);stage.textContent=streetNames[street];hole.classList.toggle('folded',P[4].folded);for(let s=1;s<=6;s++){const el=seatEl(s);el.classList.toggle('folded',P[s].folded);el.classList.toggle('active',s===turn);const chips=s===4?heroStack:$('chips'+s);if(chips)chips.textContent=inBlinds.checked?Number((P[s].chips/big).toFixed(2))+' BB':money(P[s].chips);let bet=el.querySelector('.seat-bet');if(!bet){bet=document.createElement('div');bet.className='seat-bet';el.append(bet)}paintBet(bet,P[s].bet)}potEl.textContent=money(pot);paintPot()}
function showDealer(){document.querySelectorAll('.dealer-button').forEach(e=>e.remove());const d=document.createElement('div');d.className='dealer-button';d.textContent='D';d.title='Баттон дилера';seatEl(button).append(d)}
function showOpponentCards(reveal=false){for(let s=1;s<=6;s++){if(s===4)continue;const el=seatEl(s);el.querySelector('.mini-hole')?.remove();if(!P[s].hole.length)continue;const box=document.createElement('div');box.className='mini-hole';P[s].hole.forEach(c=>box.append(cardEl(c,true,reveal&&!P[s].folded)));el.append(box)}}
function dealBoard(n){deck.pop();for(let i=0;i<n;i++){const c=draw();board.push(c);community.append(cardEl(c));setTimeout(()=>soundCard(),i*110)}}
$('soundToggle').textContent=soundOn?'🔊':'🔇';$('soundToggle').addEventListener('click',e=>{e.stopPropagation();soundOn=!soundOn;localStorage.setItem('smolenskSound',soundOn?'on':'off');$('soundToggle').textContent=soundOn?'🔊':'🔇';if(soundOn){unlockAudio();tone(660,.12,'triangle',.04)}});
$('volumeSlider').value=String(Math.round(masterVolume*100));$('speedSlider').value=String(Math.round(motionSpeed*100));$('settingsToggle').addEventListener('click',e=>{e.stopPropagation();$('gameSettings').classList.toggle('show')});$('volumeSlider').addEventListener('input',e=>{masterVolume=+e.target.value/100;localStorage.setItem('smolenskVolume',masterVolume)});$('speedSlider').addEventListener('input',e=>{motionSpeed=+e.target.value/100;localStorage.setItem('smolenskMotionSpeed',motionSpeed)});
if(roomData){document.querySelector('.table-info').textContent=`${roomData.name} · ${roomData.blinds} · КОМНАТА ${roomCode}`;P[4].name=roomMember?.name||player?.nickname||'Игрок'}heroName.textContent=P[4].name;$('heroAvatar').src=(roomMember?.avatar||player?.avatar||'').startsWith('images/avatars/')?(roomMember?.avatar||player.avatar):'images/avatars/01-fortress-tower.png';

const players = P.slice(1), hero = P[4], slider = $('betSlider');
const [small,big] = (roomData?.blinds || '50/100').split('/').map(Number);
const buyIn = roomData?.stack || 10000;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let deck, board, pot=0, street=0, currentBet, increment, raises, turn = 0;
let button = Number(localStorage.getItem('smolenskDealer')) || 6;
let fast = false, bank = 30, timer, deadline, tickSecond;
let log, history = [], net = 0, count = 0, wins = 0;
const cardsText = cards => cards.map(c=>c.r+c.s).join(' ');
const signed = n => (n>0?'+':'')+money(n);
const wait = ms => new Promise(resolve=>setTimeout(resolve,fast?30:ms/motionSpeed));
const rangeFor = p => limits(p,players,currentBet,increment);
const actions = document.querySelector('.actions');
function animateChip(el,frames,settings) {
    return el.animate(frames,{...settings,duration:reduced.matches || fast ? 0 : settings.duration/motionSpeed});
}
function label(tag,text) {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
}
function setting(id,title) {
    const row = label('label',title);
    const input = document.createElement('input');
    input.type='checkbox';
    input.checked = localStorage.getItem(id)==='true';
    input.onchange=()=>localStorage.setItem(id,input.checked);
    row.append(input);
    $('gameSettings').append(row);
    return input;
}
const unlimited = setting('practiceUnlimited','Без таймера');
const fourColors = setting('practiceColors','4 цвета');
const inBlinds = setting('practiceBB','Стеки в BB');
fourColors.oninput = ()=>document.body.classList.toggle('four',fourColors.checked);
fourColors.oninput();
inBlinds.oninput = ()=>render();
$('gameSettings').append(label('small','Скорость влияет и на ходы ботов'));
$('backBtn').onclick = ()=>location.href='play.html';
$('buyIn').textContent=money(buyIn);
$('emptyStack').oncancel=e=>e.preventDefault();
$('refill').onclick=()=>{
    $('emptyStack').close();
    hero.chips=buyIn;
    saveStacks();
    startHand();
};
$('watch').onclick=()=>{ $('emptyStack').close(); startHand(true); };
newHand.onclick=()=>startHand();
$('skip').onclick=()=>{fast=true; $('skip').hidden=true;};
$('review').onclick=()=>{
    $('stats').textContent='Раздач '+count+' · Побед '+wins+' · Итог '+signed(net);
    $('hands').replaceChildren();
    for(const hand of history) {
        const panel=document.createElement('details');
        panel.open=hand===history[0];
        panel.append(label('summary',hand.title));
        for(const entry of hand.lines) panel.append(label('div',entry));
        $('hands').append(panel);
    }
    $('history').showModal();
    $('history').scrollTop=0;
};
function mark(p,text) {
    seatEl(p.seat).dataset.move=text;
    log.push(p.name+' · '+text);
}
function post(p,amount,action) {
    const paid=Math.min(p.chips,amount);
    if(!paid) return;
    p.chips-=paid;
    p.bet+=paid;
    p.committed+=paid;
    pot+=paid;
    p.allIn=!p.chips;
    soundChip();
    flyChips(p.seat,paid);
    mark(p,(p.allIn?'Олл-ин':action)+' '+money(p.bet));
}
function resetStreet() {
    currentBet=raises=0;
    increment=big;
    for(const p of players) {
        p.bet=0;
        p.lastBet=null;
        delete seatEl(p.seat).dataset.move;
    }
}
function controlsOff() {
    turn=0;
    clearInterval(timer);
    $('turnTimer').classList.remove('show','danger');
    $('reserve').hidden=true;
    actions.hidden=true;
    $('betControl').classList.remove('show');
    document.querySelectorAll('.action').forEach(b=>b.disabled=true);
}
async function startHand(watch=false) {
    controlsOff();
    newHand.classList.remove('show');
    $('review').hidden=true;
    $('gameSettings').classList.remove('show');
    $('skip').hidden=true;
    if(!hero.chips && !watch) {
        if(!history.length) {
            hole.replaceChildren();
            render();
            status.classList.remove('show');
            stage.textContent='ПАУЗА';
        }
        $('emptyStack').showModal();
        return;
    }
    heroName.title=hero.name;
    fast=false;
    result.classList.remove('show');
    community.replaceChildren();
    delete community.dataset.revealed;
    hole.replaceChildren();
    board=[];
    street=pot=0;
    log=[];
    resetStreet();
    for(const p of players) {
        if(p!==hero && !p.chips) p.chips=buyIn;
        p.hole=[];
        p.folded=!p.chips;
        p.allIn=false;
        p.committed=0;
        seatEl(p.seat).classList.remove('victor');
    }
    const seats=positions(players,button);
    button=seats.button;
    localStorage.setItem('smolenskDealer',button);
    shuffle();
    const order=dealOrder(seats.seats,button);
    for(let i=0;i<2;i++) for(const seat of order) P[seat].hole.push(draw());
    hero.hole.forEach(c=>hole.append(cardEl(c)));
    showOpponentCards();
    showDealer();
    render();
    const position=['BTN','SB','BB','UTG','HJ','CO'][(hero.seat-button+6)%6];
    log.push('Дилер · '+P[button].name+' · '+small+'/'+big,
        hero.hole.length ? 'Префлоп · '+position+' · '+cardsText(hero.hole) : 'Наблюдение');
    post(P[seats.small],small,'МБ');
    post(P[seats.big],big,'ББ');
    currentBet=big;
    render();
    $('skip').hidden=!watch;
    say(watch?'Наблюдение':'Раздача карт',true);
    const duration=animateDeal(order,button,s=>s===4?hole.children:seatEl(s).querySelector('.mini-hole').children,motionSpeed);
    await wait(Math.max(700,duration*motionSpeed));
    proceed(seats.big);
}

async function proceed(from) {
    const live=active(), ready=live.filter(p=>!p.allIn);
    if(ready.length===1) currentBet=Math.max(...live.map(p=>p.bet));
    if(live.length===1) return finish(live);
    // Не предлагаем пустые ставки против соперников, уже поставивших весь стек.
    const needsAction=p=>p.bet<currentBet || (ready.length>1 && p.lastBet===null);
    if(!ready.some(needsAction)) {
        if(ready.length<2 && !community.dataset.revealed) {
            showOpponentCards(true);
            community.dataset.revealed='1';
        }
        await wait(450);
        collectChips();
        await wait(560);
        if(street===3) return finish(live);
        resetStreet();
        street++;
        dealBoard(street===1?3:1);
        log.push(streetNames[street]+' · '+cardsText(board));
        render();
        say(streetNames[street],true);
        await wait(ready.length<2 ? 1500 : 650);
        return proceed(button);
    }
    let seat=from;
    do {seat=next(seat);} while(!ready.includes(P[seat]) || !needsAction(P[seat]));
    turn=seat;
    render();
    if(turn===4) {
        showControls();
        return;
    }
    const bot=P[turn];
    say('Ходит '+bot.name,true);
    await wait(850);
    const move=decide({seat, hole:bot.hole, board, late:seat===button || next(seat)===button,
        range:rangeFor(bot),pot,bet:currentBet,big,raises});
    commit(...move);
}

function commit(type,target) {
    if(!turn) return;
    const p=P[turn], range=rangeFor(p);
    if(type==='raise' && (!range.canRaise || !Number.isInteger(target) || target<range.min || target>range.max)) return;
    if(type==='check' && range.call) return;
    controlsOff();
    if(type==='fold') {
        p.folded=true;
        soundAction('fold');
        mark(p,'Фолд');
        if(p===hero) $('skip').hidden=false;
    } else if(type==='check') {
        soundAction('check');
        mark(p,'Чек');
    } else if(type==='call') {
        post(p,range.call,'Колл до');
    } else {
        post(p,target-p.bet,currentBet?'Рейз до':'Ставка');
        increment=Math.max(increment,p.bet-currentBet);
        currentBet=p.bet;
        raises++;
    }
    p.lastBet=currentBet;
    render();
    proceed(p.seat);
}

function updateSize() {
    const n=Number(slider.value);
    $('betAmount').textContent=money(n);
    $('raise').textContent=(n===Number(slider.max)?'ОЛЛ-ИН ':currentBet?'РЕЙЗ ДО ':'СТАВКА ')+money(n);
    for(const el of quick.children) el.setAttribute('aria-pressed',String(+el.value===n && !el.disabled));
}
const quick=document.querySelector('.quick-bets');
slider.oninput=updateSize;
$('allInBtn').onclick=()=>{ slider.value=slider.max; updateSize(); };
for(const action of ['fold','call','check','raise']) {
    $(action).onclick=()=>{if(turn===4) commit(action,+slider.value);};
}
function showControls() {
    const range=rangeFor(hero);
    $('betControl').querySelector('label').firstChild.textContent=currentBet?'До ':'Ставка ';
    actions.hidden=false;
    for(const [id,show] of Object.entries({fold:true,check:!range.call,call:!!range.call,raise:range.canRaise})) {
        $(id).hidden=!show;
        $(id).disabled=!show;
    }
    $('call').textContent='КОЛЛ '+money(range.call);
    $('betControl').classList.toggle('show',range.canRaise);
    slider.step='1';
    slider.max=range.max;
    slider.min=range.min;
    slider.value=range.min;
    quick.replaceChildren();
    for(const {label:name,value,disabled} of presets(currentBet,big,pot,hero.bet,range,!street)) {
        const btn=label('button',name);
        btn.value=value;
        btn.disabled=disabled;
        btn.setAttribute('aria-label',name+' · '+money(value));
        btn.onclick=()=>{ slider.value=value; updateSize(); };
        quick.append(btn);
    }
    updateSize();
    const hand=board.length ? combination(bestHand([...hero.hole,...board]).score,hero.hole) : 'Ваш ход';
    say(hand+' · '+(range.call?'Доставить '+money(range.call):'Можно чекнуть'),true);
    tone(640,.08);
    startTimer();
}
function startTimer() {
    clearInterval(timer);
    const el=$('turnTimer');
    el.classList.remove('show','danger');
    $('reserve').hidden=unlimited.checked || !bank;
    if(unlimited.checked) return;
    deadline=Date.now()+15000;
    tickSecond=15;
    function tick() {
        const left=Math.max(0,Math.ceil((deadline-Date.now())/1000));
        el.textContent=left;
        el.style.setProperty('--time',Math.min(1,left/15)*360+'deg');
        el.classList.add('show');
        el.classList.toggle('danger',left<=3);
        if(left<=3 && left!==tickSecond) soundTick();
        tickSecond=left;
        if(!left) {
            soundPass();
            commit(rangeFor(hero).call?'fold':'check');
        }
    }
    tick();
    timer=setInterval(tick,150);
}
$('reserve').onclick=()=>{
    if(turn!==4 || !bank) return;
    deadline+=bank*1000;
    bank=0;
    $('reserve').hidden=true;
};
unlimited.oninput=()=>{if(turn===4) startTimer();};

async function finish(live) {
    controlsOff();
    $('skip').hidden=true;
    const scores=new Map();
    for(const p of players) delete seatEl(p.seat).dataset.move;
    if(live.length>1) {
        showOpponentCards(true);
        for(const p of live) {
            const best=bestHand([...p.hole,...board]);
            scores.set(p.seat,best.score);
            log.push(p.name+' · '+cardsText(p.hole)+' · '+combination(best.score,p.hole));
        }
    } else scores.set(live[0].seat,[0]);
    const {payouts,refunds}=settle(players,button,scores);
    for(const [seat,refund] of refunds) {
        P[seat].chips+=refund;
        pot-=refund;
        log.push('Возврат · '+P[seat].name+' '+money(refund));
    }
    const profit=(payouts.get(4)||0)+(refunds.get(4)||0)-hero.committed;
    for(const p of players) p.bet=0;
    render();
    result.replaceChildren();
    for(const [seat,amount] of payouts) {
        const p=P[seat];
        p.chips+=amount;
        seatEl(seat).classList.add('victor');
        const combo=live.length===1?'Без вскрытия':combination(scores.get(seat),p.hole);
        const line=p.name+' · '+combo+' · '+money(amount);
        result.append(label('div',line));
        log.push(line);
        if(live.length>1) {
            const best=bestHand([...p.hole,...board]);
            const row=label('div','');
            row.className='best-five';
            best.cards.forEach(c=>row.append(cardEl(c)));
            result.append(row);
            for(const card of document.querySelectorAll('#community .card, #hole .card')) {
                if(best.cards.some(c=>c.r+c.s===card.textContent) && (seat===4 || community.contains(card))) card.classList.add('best');
            }
        }
        payout(seat,amount);
    }
    saveStacks();
    if(hero.hole.length) {
        net+=profit;
        count++;
        if(payouts.has(4)) wins++;
        const title='№ '+count+' · '+cardsText(hero.hole)+' · '+signed(profit);
        history.unshift({title,lines:log});
        history.length=Math.min(20,history.length);
    }
    status.classList.remove('show');
    result.append(label('strong',hero.hole.length?'Ваш итог '+signed(profit):'Наблюдение'));
    result.classList.add('show');
    if(payouts.has(4)) soundWin();
    else tone(310,.15);
    await wait(920);
    render();
    $('potChipPile').replaceChildren();
    stage.textContent='ИТОГ';
    $('review').hidden=!history.length;
    newHand.textContent=hero.chips?'НОВАЯ РАЗДАЧА':'ВЫБРАТЬ ДЕЙСТВИЕ';
    newHand.classList.add('show');
}
function payout(seat,amount) {
    const root=$('chipFlightLayer'), area=root.getBoundingClientRect();
    const from=$('pot').getBoundingClientRect(),to=seatEl(seat).getBoundingClientRect();
    const x=from.left+from.width/2, y=from.top+from.height/2;
    chipValues(amount).slice(0,8).forEach((value,i)=>{
        const chip=chipEl(value,true);
        chip.style.left=x-area.left+'px';
        chip.style.top=y-area.top+'px';
        root.append(chip);
        const dx=to.left+to.width/2-x,dy=to.top+to.height/2-y;
        animateChip(chip,[{transform:'translate(-50%,-50%)'},{transform:'translate('+dx+'px,'+dy+'px)',opacity:.3}],
            {duration:600+i*38,easing:'ease-in-out'}).finished.then(()=>chip.remove());
    });
}
startHand();
