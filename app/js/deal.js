// Start left of the button, skip empty seats, then repeat for card two.
export function dealOrder(seats,button) {
    const distance=seat=>(seat-button+5)%6;
    return [...seats].sort((a,b)=>distance(a)-distance(b));
}

export function animateDeal(seats,button,cardsAt,speed=1) {
    const order=dealOrder(seats,button);
    if(!order.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return 0;
    const table=document.querySelector('.table-page').getBoundingClientRect();
    const step=Math.min(210,1450/(order.length*2-1))/speed;
    const duration=230/speed;
    for(let round=0;round<2;round++) {
        order.forEach((seat,index)=>{
            const card=cardsAt(seat)[round];
            if(!card)return;
            const rect=card.getBoundingClientRect();
            const dx=table.left+table.width/2-rect.left-rect.width/2;
            const dy=table.top+table.height*.34-rect.top-rect.height/2;
            card.animate([
                {opacity:0,translate:dx+'px '+dy+'px',scale:.55},
                {opacity:1,offset:.24},
                {opacity:1,translate:'0px 0px',scale:1}
            ],{delay:(round*order.length+index)*step,duration,fill:'backwards',easing:'ease-out'});
        });
    }
    return (order.length*2-1)*step+duration;
}

export function canContinue(state){
    if(state?.street!=='finished')return false;
    const seated=state.players.filter(p=>p.chips>0);
    return seated.length>=2 && seated.some(p=>p.id===state.me && p.inHand && !p.ready)
        && seated.every(p=>p.connected);
}
