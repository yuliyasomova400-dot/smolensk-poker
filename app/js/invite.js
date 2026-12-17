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
