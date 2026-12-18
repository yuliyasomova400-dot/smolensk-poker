import test from 'node:test';
import assert from 'node:assert/strict';
import {dealOrder} from '../app/js/deal.js';

import {seatLabel,waitingText,remaining} from '../app/js/seat-menu.js';

test('Deal clockwise from the next occupied seat, ending on the dealer',()=>{
    assert.deepEqual(dealOrder([1,4],4),[1,4]);
    assert.deepEqual(dealOrder([1,4,6],4),[6,1,4]);
    assert.deepEqual(dealOrder([1,2,3,4,5,6],2),[3,4,5,6,1,2]);
});

test('Private break holds the seat for five minutes and warns in the final 30 seconds',()=>{
    const now=Date.now();
    const p={id:'a',name:'Андрей',mode:'away',ready:false,chips:800,connected:true,awayUntil:new Date(now+300000).toISOString()};
    const me={id:'b',mode:'active',ready:true,chips:1200,connected:true};
    const s={me:'b',players:[me,p]};
    assert.equal(waitingText(s,now),'Андрей · Отошёл 5:00');
    assert.equal(waitingText({...s,me:'a'},now+270000),'Место освободится через 0:30');
    assert.equal(remaining(p.awayUntil,now+305000),0);
    assert.equal(seatLabel({...p,mode:'offline',connected:false},now+1000),'Нет связи 4:59');
});

test('Two remaining players see auto-start, while a returning player sees blind notice',()=>{
    const now=Date.now();
    const s={me:'a',resumeAt:new Date(now+5000).toISOString(),
        players:['a','b','c'].map(id=>({id,mode:'active',connected:true,ready:true,chips:600}))};
    Object.assign(s.players[2],{mode:'watch',ready:false,owesBlind:true,awayUntil:new Date(now+60000).toISOString()});
    assert.equal(waitingText(s,now),'Следующая раздача через 5 с');
    assert.match(waitingText({...s,me:'c'},now),/ББ/);
    s.players[1].ready=false;
    assert.match(waitingText(s,now),/ждём остальных/);
});
