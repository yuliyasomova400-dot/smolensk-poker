import {onlineSession,listRooms,rpc} from './poker-api.js';
import {roomCode} from './invite.js';
import {connectionMessage} from './online-ui.js';
const $=id=>document.getElementById(id);
let session,loading=false,timer,busy=false;
if(new URLSearchParams(location.search).get('notice')==='left'){
 $('joinNotice').textContent='Место освобождено или стол закрыт. Чтобы вернуться, выберите доступный стол.';
 history.replaceState(null,'','rooms-online.html');
}
const enter=id=>location.href=`table.html?onlineRoom=${encodeURIComponent(id)}`;
function message(text){$('message').textContent=text;}
let connected=false;
function syncButtons(){
 for(const id of ['joinBtn','createBtn']) $(id).disabled=busy||!connected;
}
async function load(){
 if(loading)return;loading=true;clearTimeout(timer);
 try{
  const rooms=await listRooms();$('connection').textContent='● СЕРВЕР ПОДКЛЮЧЁН';
  connected=true;
  const root=$('rooms'),key=JSON.stringify(rooms);
  if(root.dataset.state!==key){
   root.replaceChildren();root.dataset.state=key;
   if(!rooms.length)root.textContent='Столов пока нет. Создайте первый.';
   for(const room of rooms){
    const card=document.createElement('article');card.className='room';
    const info=document.createElement('div'),title=document.createElement('h3'),meta=document.createElement('p'),button=document.createElement('button');
    title.textContent=room.name;meta.className='meta';meta.textContent=`${room.is_private?'Закрытый':room.code} · ${room.blinds} · ${room.poker_players.length}/${room.is_private?2:6} игроков`;
    info.append(title,meta);button.className='join';
    const mine=room.poker_players.some(p=>p.user_id===session.user.id);
    button.textContent=mine?'ВЕРНУТЬСЯ ЗА СТОЛ':room.status==='playing'?'ИДЁТ РАЗДАЧА':'СЕСТЬ ЗА СТОЛ';
    button.disabled=!mine&&(room.status==='playing'||room.poker_players.length>=(room.is_private?2:6));
    button.onclick=()=>act(async()=>enter(await rpc('poker_join',{p_code:room.code})));
    card.append(info,button);root.append(card);
   }
  }
 }catch(e){connected=false;$('connection').textContent='● НЕТ СВЯЗИ — ПОВТОРЯЕМ';}
 finally{loading=false;syncButtons();timer=setTimeout(load,5000);}
}
async function act(fn){
 if(busy||!connected)return;
 busy=true;syncButtons();message('');
 try{await fn();}catch(e){message(connectionMessage(e));}
 finally{busy=false;syncButtons();await load();}
}
$('privacy').onchange=()=>{
 $('accessNote').textContent=$('privacy').value==='duel'
   ? 'Только вы и один друг по ссылке. После создания нажмите «Пригласить друга».'
   : 'Стол виден всем игрокам. Можно войти по коду.';
};
$('privacy').onchange();
$('createForm').onsubmit=e=>{e.preventDefault();act(async()=>enter(await rpc($('privacy').value==='duel'?'poker_create_duel':'poker_create',{p_name:$('roomName').value.trim(),p_blinds:$('blinds').value,p_stack:Number($('stack').value)})));};
$('back').onclick=()=>location.href='play.html';
$('codeForm').onsubmit = event => {
 event.preventDefault();
 const code = roomCode($('joinCode').value);
 if (!code) { $('joinNotice').textContent='Код состоит из восьми символов 0–9 и A–F.'; return; }
 act(async()=>{
  $('joinNotice').textContent='Подключаемся…';
  try { enter(await rpc('poker_join',{p_code:code})); }
  catch(e) { $('joinNotice').textContent=connectionMessage(e); }
 });
};
try {
 session=await onlineSession();
 if(!session) location.replace('login.html');
 else {
  $('profile').textContent='Игрок · '+(session.user.user_metadata?.nickname || 'Профиль');
  await load();
 }
} catch(e){message(connectionMessage(e));}
window.addEventListener('pagehide',()=>clearTimeout(timer));
window.addEventListener('pageshow',event=>{if(event.persisted) location.reload();});
