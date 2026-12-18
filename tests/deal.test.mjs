import test from 'node:test';
import assert from 'node:assert/strict';
import {dealOrder,canContinue} from '../app/js/deal.js';

test('Deal clockwise from the next occupied seat, ending on the dealer',()=>{
    assert.deepEqual(dealOrder([1,4],4),[1,4]);
    assert.deepEqual(dealOrder([1,4,6],4),[6,1,4]);
    assert.deepEqual(dealOrder([1,2,3,4,5,6],2),[3,4,5,6,1,2]);
});

test('Only seated participants with chips continue after a completed hand',()=>{
    const players=['a','b'].map(id=>({id,inHand:true,chips:100,connected:true,ready:false}));
    const state={players,me:'a',street:'finished'};
    assert.ok(canContinue(state));
    for(const street of ['waiting','preflop','river','showdown'])
        assert.equal(canContinue({...state,street}),false);
    for(const change of [{inHand:false},{ready:true},{chips:0},{connected:false}])
        assert.equal(canContinue({...state,players:[{...players[0],...change},players[1]]}),false);
    players[1].connected=false;
    assert.equal(canContinue(state),false);
    players[1].chips=0;
    assert.equal(canContinue(state),false);
    players.push({...players[0],id:'c'});
    assert.ok(canContinue(state));
});
