import test from 'node:test';
import assert from 'node:assert/strict';
import {positions, limits, presets, bestHand, combination, settle, decide} from '../app/js/training-rules.js';

const cards = text => text.split(' ').map(s=>({v:'23456789TJQKA'.indexOf(s[0])+2, s:s[1]}));
const table = amounts => amounts.map((committed,i)=>({seat:i+1, committed, chips:committed, bet:0}));
test('No empty seats in the deal or blinds, including heads up',()=>{
    assert.deepEqual(positions(table([0,5,0,0,7,10]),2),{seats:[2,5,6],button:5,small:6,big:2});
    assert.deepEqual(positions(table([0,0,5,0,7,0]),6),{seats:[3,5],button:3,small:3,big:5});
    assert.throws(()=>positions(table([0,10]),1));
});
test('Opening sizes, pot raise after calling and short stacks',()=>{
    const players=table([10000,10000]);
    const p=players[0];
    const range=limits(p,players,100,100);
    assert.deepEqual(presets(100,100,150,0,range,true).map(x=>x.value),[200,250,300,400]);
    assert.equal(presets(100,100,150,0,range,false).at(-1).value,350);
    p.bet=50;
    assert.equal(presets(100,100,150,50,range,false).at(-1).value,300);
    p.chips=25;
    assert.equal(limits(p,players,100,100).call,25);
    assert.equal(limits(p,players,100,100).canRaise,false);
});
test('A short raise does not reopen betting until cumulative raises reach the increment',()=>{
    const players=table([700,800,400]);
    const p=players[0];
    p.bet=p.lastBet=200;
    assert.equal(limits(p,players,250,100).canRaise,false);
    assert.equal(limits(p,players,300,100).canRaise,true);
    players[1].folded=true;
    players[2].chips=0;
    assert.equal(limits(p,players,300,100).canRaise,false);
});
test('Trip sixes, a set, a wheel, a full house and a board straight flush',()=>{
    for(const [text,expected] of [
        ['9d 6h 7c Th 2s 6d 6s','Трипс'],['6s 6h 7c Th 2s 6d 9d','Сет'],
        ['9d Kh 6c Th 2s 6d 6s','Тройка'],['Ad Kh 2c 3h 4s 5d 6s','Стрит'],
        ['9d 9h 7c 9s 2s 6d 6s','Фулл-хаус'],['9d 9h Tc Jc Qc Kc Ac','Стрит-флеш']
    ]) {
        const hand=cards(text);
        assert.equal(combination(bestHand(hand).score,hand.slice(0,2)),expected);
    }
    assert.deepEqual(bestHand(cards('Ad 2h 3s 4s 5d 9d Jh')).score,[4,5]);
});
test('Main and side pots, folded contributions and returned excess',()=>{
    const players=table([100,300,500,300]);
    players[3].folded=true;
    const {payouts,refunds}=settle(players,1,new Map([[1,[8]],[2,[4]],[3,[2]]]));
    assert.deepEqual([...payouts],[[1,400],[2,600]]);
    assert.deepEqual([...refunds],[[3,200]]);
});
test('Split pot remainder goes clockwise from the dealer',()=>{
    const players=table([101,101,101]);
    players[2].folded=true;
    const {payouts}=settle(players,1,new Map([[1,[1,7]],[2,[1,7]]]));
    assert.deepEqual([...payouts],[[2,152],[1,151]]);
});
test('Conservation across 1000 reproducible all-in distributions',()=>{
    let seed=42;
    const draw=()=> (seed=seed*16807%2147483647);
    for(let i=0;i<1000;i++) {
        const players=table(Array.from({length:6},()=>1+draw()%10000));
        const scores=new Map(players.map(p=>[p.seat,[draw()%4]]));
        const {payouts,refunds}=settle(players,1+draw()%6,scores);
        assert.equal([...payouts.values(),...refunds.values()].reduce((a,b)=>a+b,0),
            players.reduce((sum,p)=>sum+p.committed,0));
    }
});
test('Bot uses its cards and will not raise against an all-in',()=>{
    const options={seat:2,board:[],range:{call:1000,canRaise:false},pot:1200,bet:1000,big:100,raises:1};
    assert.equal(decide({...options,hole:cards('7h 2s')},()=>.5)[0],'fold');
    assert.equal(decide({...options,hole:cards('Ah As')},()=>.5)[0],'call');
});
