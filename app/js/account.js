import {connectionMessage} from './online-ui.js';
import {supabase, onlineSession, rpc} from './poker-api.js';
import {cleanName, roomCode, duelToken} from './invite.js?v=duel1';

const $ = id => document.getElementById(id);
const signup = location.pathname.endsWith('/register.html');
let busy = false;
function message(text) { $('accountStatus').textContent = text; }
async function run(task) {
    if (busy) return;
    busy = true; document.querySelectorAll('button').forEach(b => b.disabled = true);
    try { await task(); } catch (e) { message(connectionMessage(e)); }
    finally { busy = false; document.querySelectorAll('button').forEach(b => b.disabled = false); }
}
const code = roomCode(new URLSearchParams(location.search).get('join'));
const token = duelToken(location.hash);
window.addEventListener('hashchange', () => {
    if (duelToken(location.hash) !== token) location.reload();
});
const lobby = 'rooms-online.html' + (code ? '?join=' + code : '');
let session;

async function enter() {
    if (!code && !token) {
        location.replace(lobby);
        return;
    }
    message('Подключаемся к столу…');
    try {
        const id = token
            ? await rpc('poker_join_duel', {p_invite:token, p_alias:$('alias') ? cleanName($('alias').value) : null})
            : await rpc('poker_join', {p_code:code});
        location.replace('table.html?onlineRoom=' + encodeURIComponent(id));
    } catch (error) {
        if (token && error.message.includes('Имя за столом занято') && !$('alias')) {
            const field = document.createElement('label');
            field.textContent = 'Другое имя для этого стола';
            const alias = document.createElement('input');
            alias.id = 'alias';
            alias.maxLength = 24;
            field.append(alias);
            $('continue').before(field);
        }
        $('quickForm').hidden = true;
        $('otherLogin').hidden = true;
        $('continue').hidden = false;
        $('continue').textContent = 'Повторить подключение';
        $('continue').onclick = () => run(enter);
        if (!$('openLobby')) {
            const link = document.createElement('a');
            link.id = 'openLobby';
            link.href = 'rooms-online.html';
            link.textContent = 'Открыть список столов';
            $('accountStatus').after(link);
        }
        message(connectionMessage(error));
    }
}

async function init() {
    session = await onlineSession();
    message('');
    if (!signup && (code || token)) {
        $('inviteText').hidden = false;
        $('inviteText').textContent = token ? 'Закрытый стол · На двоих' : 'Приглашение за стол · ' + code;
        $('quickEnter').textContent = 'СЕСТЬ ЗА СТОЛ';
    }
    if (!session) {
        if (!signup) $('quickForm').hidden = false;
        return;
    }
    const nickname = session.user.user_metadata?.nickname || 'мой аккаунт';
    $('continue').hidden = false;
    $('continue').textContent = 'ПРОДОЛЖИТЬ · ' + nickname;
    $('continue').onclick = () => run(enter);
    if (!signup) {
        $('otherLogin').hidden = true;
        $('guestWarning').hidden = $('bindEmail').hidden = !session.user.is_anonymous;
    }
    const logout = document.createElement('button');
    logout.textContent = 'Выйти из аккаунта';
    logout.style.marginTop = '12px';
    logout.onclick = () => run(async () => {
        if (session.user.is_anonymous && !confirm('Гостевой профиль без привязанной почты нельзя восстановить после выхода. Выйти?')) return;
        const {error} = await supabase.auth.signOut({scope:'local'});
        if (error) throw error;
        location.reload();
    });
    $('continue').after(logout);
    if (signup) message(session.user.is_anonymous ? 'Укажите почту и пароль, чтобы сохранить гостевой профиль.' : 'Ваш аккаунт уже подключён.');
}

if (!signup) $('quickForm').onsubmit = event => {
    event.preventDefault();
    run(async () => {
        const nickname = cleanName($('guestName').value);
        message('Входим в игру…');
        const current = await onlineSession();
        if (current) { location.reload(); return; }
        const {error} = await supabase.auth.signInAnonymously({options:{data:{nickname,test_player:true}}});
        if (error) throw error;
        await enter();
    });
};

$('accountForm').onsubmit = event => {
    event.preventDefault();
    run(async () => {
        const email = $('email').value.trim(), password = $('password').value;
        if (signup) {
            const nickname = cleanName($('nickname').value);
            const emailRedirectTo = new URL('login.html',location.href).href;
            const {error} = session?.user.is_anonymous
                ? await supabase.auth.updateUser({email,password,data:{nickname}}, {emailRedirectTo})
                : await supabase.auth.signUp({email,password,options:{data:{nickname},emailRedirectTo}});
            if (error) throw error;
            message('Данные отправлены. Если включено подтверждение email, откройте письмо, подтвердите адрес и войдите с паролем.');
        } else {
            const {error} = await supabase.auth.signInWithPassword(email.includes('@') ? {email,password} : {phone:'+'+email.replace(/\D/g,''),password});
            if (error) throw error;
            await enter();
        }
    });
};
init().catch(e=>message(connectionMessage(e)));
