const $=id=>document.getElementById(id);
export const seated=p=>p.mode==='active'&&p.chips>0;
const labels={away:'Отошёл',offline:'Нет связи',watch:'Наблюдает',skip:'Пропуск',leave:'Выход'};
export function remaining(until,now){
 return Math.max(0,Math.ceil((Date.parse(until)-now)/1000))||0;
}
export function timeLabel(seconds){
 return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}
export function seatLabel(p,now){
 if(p.mode!=='active')return (p.connected&&p.mode==='offline'?'Отошёл':labels[p.mode])+' '+timeLabel(remaining(p.awayUntil,now));
 if(!p.connected)return 'Нет связи';
 return p.pending?'После руки · '+labels[p.pending]:'';
}
export function waitingText(s,now){
 const me=s.players.find(p=>p.id===s.me);
 if(!me)return '';
 if(me.mode!=='active'){
  const left=remaining(me.awayUntil,now);
  return (left<=30?'Место освободится через ':me.owesBlind?'При возврате — ББ · ':'Место сохранено · ')+timeLabel(left);
 }
 if(!me.chips)return 'Фишки закончились';
 const live=s.players.filter(seated);
 const absent=s.players.find(p=>p.id!==s.me&&p.chips>0&&!seated(p));
 if(live.length<2 && absent)return absent.name+' · '+seatLabel(absent,now);
 if(live.length<2)return s.players.length>1?'У соперника закончились фишки':'Ждём второго игрока';
 if(live.some(p=>!p.connected))return 'Ждём восстановления связи';
 if(!me.ready)return live.filter(p=>p.ready).length+'/'+live.length+' готовы';
 if(live.some(p=>!p.ready))return 'Вы готовы · ждём остальных';
 const left=remaining(s.resumeAt,now);
 return left?'Следующая раздача через '+left+' с':'Начинаем раздачу…';
}

export function seatMenu(getState,send){
 const menu=document.createElement('dialog');
 menu.className='invite-dialog seat-menu';
 menu.setAttribute('aria-label','Моё место');
 menu.innerHTML=`<h2>Моё место</h2><p id="seatHint"></p>
 <button data-op="away">Отойти на 5 минут</button>
 <button data-op="skip">Пропустить одну раздачу</button>
 <button data-op="watch">Наблюдать 5 минут</button>
 <button data-op="return" class="primary">Я вернулся</button>
 <button id="seatSettings">Настройки</button>
 <button data-op="leave" class="danger-action">Покинуть стол</button>
 <form method="dialog"><button>Закрыть</button></form>`;
 document.body.append(menu);
 const hero=document.querySelector('.hero-avatar');
 hero.setAttribute('role','button');hero.tabIndex=0;hero.setAttribute('aria-label','Моё место');
 const show=()=>{if(getState()){refresh();menu.showModal();}};
 hero.onclick=show;
 hero.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();show();}};
 $('seatSettings').onclick=()=>{menu.close();$('gameSettings').classList.add('show');};
 function leave(){
  const s=getState(),me=s.players.find(p=>p.id===s.me);
  const live=s.room.status==='playing'&&me.inHand;
  if(confirm(live?'Покинуть стол после этой раздачи? Доиграйте текущую руку.':'Покинуть стол и освободить место?')){
    menu.close();send('leave');
  }
 }
 for(const button of menu.querySelectorAll('[data-op]'))button.onclick=()=>{
  if(button.dataset.op==='leave')return leave();
  menu.close();send(button.dataset.op);
 };
 function refresh(){
  const s=getState(),me=s.players.find(p=>p.id===s.me);
  if(!me)return;
  const away=me.mode!=='active',playing=s.room.status==='playing'&&me.inHand;
  $('seatHint').textContent=me.pending?'После раздачи · '+labels[me.pending]:
    away?(me.owesBlind?'При возврате ставится большой блайнд.':'Ваш стек сохранён.') :
    (playing?'Перерыв начнётся после раздачи. ':'')+'Если пропустите большой блайнд, при возвращении его нужно будет поставить.';
  for(const button of menu.querySelectorAll('[data-op]')){
    const op=button.dataset.op;
    if(op==='leave')continue;
    if(op==='return'){
     button.hidden=!away&&!me.pending;
     button.textContent=me.pending?'Отменить действие':me.owesBlind?'Вернуться и поставить ББ':'Я вернулся';
    }else button.hidden=away||!!me.pending||(op==='skip'&&s.players.filter(seated).length<3);
  }
 }
 return {menu,refresh,leave};
}
