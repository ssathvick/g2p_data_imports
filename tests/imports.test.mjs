// Isolated tests for the exported model and store. Run with Node 24.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

process.env.DATA_IMPORTS_DB = ':memory:';
// Substitute only the Next.js server marker and resolve the host's extensionless TS import.
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'server-only') return {url: 'data:text/javascript,export{}', shortCircuit:true};
    if (name === './model' && context.parentURL.endsWith('/store.ts')) return next('./model.ts', context);
    return next(name, context);
  }
});
const {mapRows,limits} = await import('../registry-ui-source/src/features/data-imports/model.ts');
const {rowConflicts,saveBatch,batchTransaction,batchById} = await import('../registry-ui-source/src/features/data-imports/store.ts');
hooks.deregister();
const source = {id:'test',registerId:'r',templateId:'t',version:1,active:true,name:'Test',key:'reference',
  fields:[{name:'reference',column:'Reference',transform:'upper',required:true},
          {name:'note',column:'Test note',transform:'trim',required:true}]};
const columns = ['Reference','Test note'];
const row = (key,i=0,note='Test') => ({line:i+2,values:[key,note],excluded:false});
function batch(id,status,keys) {
  return {id,source,version:1,owner:'a',ownerName:'Operator',fileName:'demo.csv',columns,
    status,rows:keys.map((v,i)=>row(v,i)),events:[{at:'2026-12-14T00:00:00Z',actor:'test',action:'fixture'}]};
}
test('the fixed, unquoted three-row fixture leaves rows 2 and 4 after explicit exclusion',()=>{
  const data=readFileSync(new URL('../examples/Ooru-Demo-14Dec.csv',import.meta.url),'utf8').trim().split(/\r?\n/);
  assert.deepEqual(data.shift().split(','), columns);
  const rows=data.map((line,i)=>({...row('',i),values:line.split(',')}));
  assert.deepEqual(mapRows(source,columns,rows).rows.map(r=>r.issues.length),[0,1,0]);
  rows[1].excluded=true;
  assert.deepEqual(mapRows(source,columns,rows).included.map(r=>r.line),[2,4]);
});
test('required header and whitespace-only value are identified',()=>{
  assert.deepEqual(mapRows(source,['Reference'],[]).missing,['Test note']);
  assert.ok(mapRows(source,columns,[row('  ')]).included[0].issues.length);
});
test('preserve leading zeroes and avoid matching names with different keys',()=>{
  const x=mapRows(source,columns,[row('001',0,'Same name'),row('1',1,'Same name')]);
  assert.deepEqual(x.included.map(r=>r.issues),[[],[]]);
});
test('1,000 identical keys produce 999 issue rows without silently removing any',()=>{
  assert.equal(limits.rows,1000);
  const x=mapRows(source,columns,Array.from({length:1000},(_,i)=>row('A',i)));
  assert.equal(x.included.length,1000);
  assert.equal(x.included.filter(r=>r.issues.length).length,999);
});
test('a transfer in flight blocks the same scoped key and conceals another operator’s ID',()=>{
  const a=batch('flight','queued',['  A1 ']);saveBatch(a,0);
  const b=batch('new','draft',['a1']);
  assert.deepEqual(rowConflicts(b,'b'),[{line:2,state:'pending',batchId:undefined}]);
  b.source={...source,registerId:'other'};assert.deepEqual(rowConflicts(b),[]);
});
test('saved rows and uncertain rows remain protected after a partial transfer',()=>{
  const prior={...batch('partial','partial',['P1','P2']),nativeRows:[2],ingested:1};
  assert.ok(saveBatch(prior,0));
  const next=batch('fix','draft',['P1','P2']);
  assert.deepEqual(rowConflicts(next).map(c=>c.state),['received','unconfirmed']);
  assert.ok(saveBatch({...prior,version:2,nativeRowEvidence:true,nativeRowSaveTracking:true},1));
  assert.deepEqual(rowConflicts(next).map(c=>c.line),[2]);
});
test('transaction rollback and stale version protection',()=>{
  const b=batch('txn','draft',['R1']);
  assert.throws(()=>batchTransaction(()=>{saveBatch(b,0);throw Error('cancel');}),/cancel/);
  assert.equal(batchById('txn'),undefined);
  assert.ok(saveBatch(b,0));
  assert.equal(saveBatch({...b,version:3},2),false);
});
