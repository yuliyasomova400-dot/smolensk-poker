import test from 'node:test';
import assert from 'node:assert/strict';
import {settlement,connectionMessage} from '../app/js/online-ui.js';

test('Three-way all-in separates the uncalled portion from the award and net gain',()=>{
    const paid=[22050,6500,1450].map(amount=>({seat:1,amount}));
    const stakes=[12050,10600,7350].map((amount,i)=>({seat:i+1,amount}));
    assert.deepEqual(settlement(paid,stakes),[{seat:1,award:28550,refund:1450,net:17950}]);
});

test('A refund alone is not a win and a split pot can have zero net gain',()=>{
    const paid=[{seat:1,amount:200},{seat:2,amount:50}];
    assert.deepEqual(settlement(paid,[{seat:1,amount:100},{seat:2,amount:150}]),[
        {seat:1,award:200,refund:0,net:100},{seat:2,award:0,refund:50,net:-100}
    ]);
    assert.deepEqual(settlement(paid,paid.map(p=>({...p,amount:200}))).map(p=>p.refund),[0,0]);
    const split=[{seat:1,amount:150},{seat:2,amount:150}];
    assert.deepEqual(settlement(split,split).map(p=>p.net),[0,0]);
    assert.equal(settlement(paid)[0].net,null);
});

test('Connection messages hide browser errors and preserve game instructions',()=>{
    for (const msg of ['TypeError: Failed to fetch','Load failed','NetworkError'])
        assert.match(connectionMessage(new Error(msg)),/Нет связи/);
    assert.equal(connectionMessage(new Error('Сейчас не ваш ход')),'Сейчас не ваш ход');
});
