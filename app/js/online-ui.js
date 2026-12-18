// The server keeps the last settlement until the next hand starts.
// Only retain it if this page saw the player in that hand.
export function tableStreet(previous, next) {
    if (next.street !== 'finished') return next.street;
    const participated = previous && previous.street !== 'waiting'
        && previous.room.hand_number === next.room.hand_number
        && previous.me === next.me
        && previous.players.some(p => p.id === next.me && p.inHand);
    return participated ? 'finished' : 'waiting';
}

export function connectionMessage(error) {
    const text=error?.message || '';
    if (/fetch|network|timeout|load failed|aborted|offline|connection/i.test(text))
        return 'Нет связи с сервером. Проверьте интернет и повторите попытку.';
    return /[а-яё]/i.test(text) ? text : 'Не удалось выполнить действие. Повторите попытку.';
}

export function settlement(payouts, contributions = []) {
    const totals=new Map();
    for (const {seat,amount} of payouts) totals.set(seat,(totals.get(seat)||0)+amount);
    const sorted=[...contributions].sort((a,b)=>b.amount-a.amount);
    return Array.from(totals,([seat,total])=>{
        const stake=sorted.find(p=>p.seat===seat);
        const refund=stake && stake===sorted[0] && sorted.length>1
            ? Math.min(total,stake.amount-sorted[1].amount) : 0;
        return {seat,award:total-refund,refund,net:stake ? total-stake.amount : null};
    });
}
