import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import provider from '../browser-bridge/providers/facebook-pages.js';
import pages from './social-pages.js';
import bridge from './social-bridge.js';

const folder = (t) => { const root = fs.mkdtempSync(path.join(os.tmpdir(),'hq-pages-')); t.after(() => fs.rmSync(root,{recursive:true,force:true})); return root; };
const identity = { id: '123', name: 'Studio fixture', posts: [] };
const token = 'unit-test-only';
const graph = (payload, status = 200) => async () => Response.json(payload,{status});
const workerFile = (f) => fs.readFileSync(new URL('../browser-bridge/' + f, import.meta.url),'utf8');

test('identity, feed and publishing use fixed Graph URLs and session tokens only in Authorization', async () => {
  const urls = [];
  const transport = async (url, init) => {
    urls.push(url); assert.equal(init.redirect, 'error'); assert.equal(init.credentials, 'omit');
    assert.equal(init.headers.Authorization, 'Bearer ' + token); assert.ok(!url.includes(token));
    if (init.method === 'POST') { assert.equal(init.body.get('message'), 'hello'); return Response.json({id:'123_45'}); }
    return Response.json(url.includes('/me?') ? {...identity, category:'Art'} : {data:[{id:'123_2',message:'Earlier'}]});
  };
  assert.deepEqual(await provider.identify(token,transport),{id:'123',name:identity.name});
  assert.equal((await provider.recent('123',token,transport))[0].text,'Earlier');
  const action = {platform:'facebook-page', op:'post',target:'123',title:identity.name,text:'hello'};
  assert.equal((await provider.publish({...identity,token}, action, transport)).uri,'123_45');
  assert.equal(urls.length,3); assert.ok(urls.every((u) => u.startsWith('https://graph.facebook.com/v27.0/')));
  assert.equal((await provider.publish({...identity,token},{...action,target:'124'},transport)).ok,false);
  assert.equal(urls.length,3);
  await assert.rejects(provider.identify(token,graph({id:'123',name:'Personal profile'})),/Page access token/);
  await assert.rejects(provider.recent('123',token,graph({error:{code:190,message:token}},400)),/expired/);
  for (const transport of [async () => { throw Error(token); }, graph({},503), graph({})]) {
    assert.equal((await provider.publish({...identity,token},action,transport)).uncertain,true);
  }
});

test('snapshots discard secrets, duplicate names stay addressable, busy/corrupt queues preserve data', (t) => {
  const root=folder(t);
  pages.saveSnapshot(root,{pages:[{...identity,token},{...identity,id:'456'}]});
  const file=path.join(root,'social','outbox.json');
  assert.ok(!JSON.stringify(pages.list(root)).includes(token));
  const staged=pages.stage(root,'456','Bonjour','desktop');
  assert.equal(staged.status,'staged'); assert.equal(pages.view(root).drafts[0].target,'456');
  assert.throws(()=>pages.stage(root,'999','Hello','desktop'),/Refresh/);
  assert.throws(()=>pages.withLock(root,()=>pages.stage(root,'123','Nested','desktop')),/busy/);
  assert.equal(pages.view(root).drafts.length,1);
  assert.throws(()=>pages.saveSnapshot(root,{pages:[identity,identity]}),/identity/);
  assert.equal(pages.list(root).pages.length,2);
  fs.writeFileSync(file,'broken');
  assert.throws(()=>pages.stage(root,'123','Another','desktop'));
  assert.equal(fs.readFileSync(file,'utf8'),'broken');
});

test('popup approval reads and claims the exact Page, publishes once, and keeps ambiguous sends claimed', async t => {
  const root = folder(t);
  pages.saveSnapshot(root,{pages:[identity]});
  const info = pages.stage(root,'123','Hello','desktop');
  const queue = JSON.parse(fs.readFileSync(path.join(root,'social','outbox.json')));
  const shown=queue.actions.find(a=>a.id===info.id);
  const ctx=vm.createContext({crypto:webcrypto, TextEncoder, URLSearchParams, console});
  vm.runInContext(workerFile('social.js'),ctx);
  let calls=0, next = {ok:true,uri:'123_1'}, refuseClaim=false, claimed=false, reported=false;
  ctx.socialCfg=async()=>({token:'paired'});
  ctx.socialGetFromApp=async()=>({ok:true,actions:[shown]});
  ctx.ACCOUNT_PROVIDERS={'facebook-page':{ prepare: async()=> async(a)=>{ assert.equal(a.target,'123'); calls++;return next; } }};
  ctx.socialPostJson=async(route,body)=>{
    if(route.endsWith('/claim')){
      assert.equal(body.content_hash,bridge.contentHash(shown));
      if(refuseClaim || claimed) return {status:409,body:{status:'sending'}};
      claimed=true; return {status:200,body:{ok:true, action:{...shown,status:'sending'}}};
    }
    reported=true; return {status:200,body:{ok:true}};
  };
  assert.equal((await ctx.socialSend({...shown,target:'456'})).ok,false); assert.equal(calls,0);
  refuseClaim=true; assert.equal((await ctx.socialSend(shown)).ok,false); assert.equal(calls,0);
  refuseClaim=false; assert.equal((await ctx.socialSend(shown)).ok,true); assert.equal(reported,true);
  assert.equal((await ctx.socialSend(shown)).ok,false); assert.equal(calls,1);
  claimed=false; reported=false; next={ok:false,uncertain:true};
  assert.equal((await ctx.socialSend(shown)).uncertain,true); assert.equal(reported,false); assert.equal(claimed,true);
});

test('extension syncs only Page metadata and disconnect invalidates a prepared send', async () => {
  const memory = {}, snapshots = [];
  const store = {
    async get(k) { return k === null ? {...memory} : { [k]: memory[k] }; },
    async set(v) { Object.assign(memory,v); },
    async remove(k) { delete memory[k]; },
  };
  const ctx = vm.createContext({
    chrome:{storage:{session:store}}, socialCfg:async()=>({token:'paired'}),
    HQFacebookPages:{...provider,identify:async()=>identity,recent:async()=>[{id:'123_1',text:'Published',at:''}]},
    HQGuard:{guardedFetch:async(_,route,init)=>{assert.equal(route,'/social/page-snapshot');snapshots.push(init.body);return {ok:true};}},
  });
  vm.runInContext(workerFile('facebook-pages.js')+'\nglobalThis.pagesApi = HQPages;',ctx);
  await ctx.pagesApi.run({type:'pages:connect',token});
  assert.ok(Object.values(memory).some(p=>p.token===token));
  assert.ok(!snapshots[0].includes(token)); assert.equal(JSON.parse(snapshots[0]).pages[0].posts[0].text,'Published');
  const action={platform:'facebook-page',op:'post',target:identity.id,title:identity.name,text:'hello'};
  const send=await ctx.pagesApi.prepare(action);
  await ctx.pagesApi.run({type:'pages:remove',id:identity.id});
  assert.equal((await send(action)).ok,false);
  assert.deepEqual(JSON.parse(snapshots.at(-1)).pages,[]);
});
