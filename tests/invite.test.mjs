import test from 'node:test';
import assert from 'node:assert/strict';
import {duelToken, duelUrl, inviteUrl, roomCode} from '../app/js/invite.js';

test('Private links carry only the invitation in the fragment',()=>{
    const token=crypto.randomUUID();
    const link=new URL(duelUrl(token));
    assert.equal(link.protocol,'https:');
    assert.equal(link.pathname,'/smolensk-poker/app/login.html');
    assert.equal(link.search,'');
    assert.equal(duelToken(link.hash),token);
    assert.equal(roomCode(token),'');
});

test('Private invitations cannot be constructed from public codes or missing values',()=>{
    for(const value of [null,undefined,'','1234abcd','not-a-token',crypto.randomUUID()+'&extra=1']){
        assert.throws(()=>duelUrl(value));
    }
    assert.equal(duelToken('#duel=1234abcd'),'');
    assert.equal(duelToken('#access_token=example'),'');
});

test('Open tables keep their original code links',()=>{
    const link=new URL(inviteUrl(' abc01234 '));
    assert.equal(link.searchParams.get('join'),'ABC01234');
    assert.equal(duelToken(link.hash),'');
});
