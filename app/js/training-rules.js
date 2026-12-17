// Все размеры повышения задаются итоговой суммой на текущей улице.
export function limits(player, players, bet, increment) {
    const due = Math.max(0, bet - player.bet);
    const max = player.bet + player.chips;
    const opponent = players.some(p => p !== player && !p.folded && p.chips > 0);
    const reopened = player.lastBet == null || bet - player.lastBet >= increment;
    return {
        call: Math.min(due, player.chips), max,
        min: Math.min(max, bet + increment),
        canRaise: opponent && reopened && max > bet
    };
}

export function positions(players, previous) {
    const seats = players.filter(p => p.chips > 0).map(p => p.seat);
    if (seats.length < 2) throw new Error('Недостаточно игроков');
    const next = seat => seats.find(n => n > seat) ?? seats[0];
    const button = next(previous);
    const small = seats.length === 2 ? button : next(button);
    return {button, small, big: next(small), seats};
}

export function presets(bet, big, pot, ownBet, range, preflop) {
    const opening = preflop && bet === big;
    const options = opening ? [2, 2.5, 3, 4] : [1/3, 0.5, 0.75, 1];
    const used = new Set();
    return options.map((size, index) => {
        const label = opening ? String(size).replace('.', ',') + ' BB' : ['⅓', '½', '¾', 'Банк'][index];
        const target = opening ? big * size : bet + (pot + bet - ownBet) * size;
        const value = Math.max(range.min, Math.min(range.max, Math.round(target)));
        const disabled = used.has(value) || !range.canRaise;
        used.add(value);
        return {label, value, disabled};
    });
}

export function combination(score, hole) {
    if (score[0] === 3) {
        const count = hole.filter(c => c.v === score[1]).length;
        return ['Тройка', 'Трипс', 'Сет'][count];
    }
    return ['Старшая карта','Пара','Две пары','Тройка','Стрит','Флеш','Фулл-хаус','Каре','Стрит-флеш'][score[0]];
}

// Отдельно учитываем возврат неподдержанной части ставки.
export function settle(players, button, scores) {
    const payouts = new Map(), refunds = new Map();
    const levels = [...new Set(players.map(p => p.committed).filter(Boolean))].sort((a,b) => a-b);
    let previous = 0;
    for (const level of levels) {
        const paid = players.filter(p => p.committed >= level);
        const amount = (level - previous) * paid.length;
        previous = level;
        if (paid.length === 1) {
            refunds.set(paid[0].seat, amount);
            continue;
        }
        const eligible = paid.filter(p => !p.folded);
        if (!eligible.length) throw new Error('Нет претендентов на банк');
        eligible.sort((a,b) => cmp(scores.get(b.seat), scores.get(a.seat)));
        const tied = eligible.filter(p => cmp(scores.get(p.seat), scores.get(eligible[0].seat)) === 0);
        const order = p => (p.seat - button + 5) % 6;
        tied.sort((a,b) => order(a) - order(b));
        tied.forEach((p,i) => {
            const share = Math.floor(amount / tied.length) + Number(i < amount % tied.length);
            payouts.set(p.seat, (payouts.get(p.seat) || 0) + share);
        });
    }
    return {payouts, refunds};
}

export function cmp(a,b) {
    for (let i=0; i<a.length; i++) if (a[i] !== b[i]) return a[i]-b[i];
    return 0;
}

export function bestHand(cards) {
    let best;
    function choose(start, hand) {
        if (hand.length === 5) {
            const score = score5(hand);
            if (!best || cmp(score,best.score)>0) best = {cards:hand, score};
            return;
        }
        for (let i=start; i<=cards.length-(5-hand.length); i++) choose(i+1, [...hand,cards[i]]);
    }
    choose(0,[]);
    return best;
}

// Склонность к участию, агрессия, частота блефа. Боты видят только свои карты и доску.
const styles = {
    1: [0, .45, .05], 2: [-.13, .32, .01], 3: [-.06, .73, .04],
    5: [.14, .18, .02], 6: [.07, .8, .12]
};
export function decide({seat,hole,board,late,range,pot,bet,big,raises}, random=Math.random) {
    const [loose, aggression, bluff] = styles[seat];
    const [a,b] = hole;
    let strength = (a.v+b.v-4)/31 + (a.v===b.v ? .32 : 0)
        + (a.s===b.s ? .07 : 0) + (Math.abs(a.v-b.v)===1 ? .04 : 0);
    if (board.length) {
        const {score} = bestHand([...hole,...board]);
        const usesRank = hole.some(c=>c.v===score[1]);
        strength = [.08,.32,.54,.73,.83,.88,.95,.99,1][score[0]]
            + (usesRank ? .1 : 0) + Math.max(a.v,b.v)/120;
        if (board.length < 5 && hole.some(c=>[...hole,...board].filter(d=>d.s===c.s).length===4)) strength += .12;
        if (board.length===5 && !cmp(score,score5(board))) strength = .24;
    }
    const price = range.call / Math.max(1,pot+range.call);
    const pressure = Math.min(.38, Math.log2(1 + range.call/big)*.065);
    const value = strength + loose + (late ? .06 : 0) + (random()-.5)*.16;
    const steal = raises===0 && random()<bluff;
    if (range.canRaise && raises<2 && (steal || (value>.64+pressure && random()<aggression))) {
        const target = board.length ? bet + Math.round((pot+range.call)*.6) : Math.round(bet*2.5);
        return ['raise',Math.min(range.max, Math.max(range.min,target))];
    }
    if (!range.call) return ['check'];
    return [value < .08 + price + pressure ? 'fold' : 'call'];
}
function score5(cs){const vals=cs.map(c=>c.v).sort((a,b)=>b-a),counts={};vals.forEach(v=>counts[v]=(counts[v]||0)+1);const groups=Object.entries(counts).map(([v,n])=>[n,+v]).sort((a,b)=>b[0]-a[0]||b[1]-a[1]);const flush=cs.every(c=>c.s===cs[0].s);let uniq=[...new Set(vals)];if(uniq[0]===14)uniq.push(1);let highStraight=0;for(let i=0;i<=uniq.length-5;i++)if(uniq[i]-uniq[i+4]===4)highStraight=uniq[i];if(flush&&highStraight)return[8,highStraight];if(groups[0][0]===4)return[7,groups[0][1],groups[1][1]];if(groups[0][0]===3&&groups[1]?.[0]===2)return[6,groups[0][1],groups[1][1]];if(flush)return[5,...vals];if(highStraight)return[4,highStraight];if(groups[0][0]===3)return[3,groups[0][1],...groups.filter(g=>g[0]===1).map(g=>g[1])];if(groups[0][0]===2&&groups[1]?.[0]===2)return[2,Math.max(groups[0][1],groups[1][1]),Math.min(groups[0][1],groups[1][1]),groups.find(g=>g[0]===1)[1]];if(groups[0][0]===2)return[1,groups[0][1],...groups.filter(g=>g[0]===1).map(g=>g[1])];return[0,...vals]}
