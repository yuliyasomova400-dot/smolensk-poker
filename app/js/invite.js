const publicApp = 'https://yuliyasomova400-dot.github.io/smolensk-poker/app/';

export function roomCode(value) {
    const code = (value || '').trim().toUpperCase();
    return /^[A-F0-9]{8}$/.test(code) ? code : '';
}

export function inviteUrl(value) {
    const code = roomCode(value);
    if (!code) throw new Error('Проверьте код стола.');
    return new URL('login.html?join=' + code, publicApp).href;
}

export function cleanName(value) {
    const name = value.trim().replace(/\s+/gu, ' ');
    if (!/[\p{L}\p{N}]/u.test(name) || name.length > 24 || /[\p{Cc}\p{Cf}]/u.test(name)) {
        throw new Error('Введите имя до 24 символов, содержащее буквы или цифры.');
    }
    return name;
}

export function duelToken(hash) {
    const value = new URLSearchParams(hash.replace(/^#/, '')).get('duel') || '';
    return /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value) ? value : '';
}

export function duelUrl(invite) {
    if (!invite || duelToken('#duel=' + invite) !== invite) throw new Error('Приглашение недоступно');
    // Keep the invitation out of HTTP request paths and referrers.
    return new URL('login.html#duel=' + invite, publicApp).href;
}
