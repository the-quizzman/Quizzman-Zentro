import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { sharedTransport } from '../../packages/legatus/src/runtime/core/shared-transport.js';
import { LegatusClient } from '../../packages/legatus/src/runtime/core/client.js';
import { createBus } from '../../packages/legatus/src/runtime/core/bus.js';
import { createStore } from '../../packages/legatus/src/runtime/core/store.js';
import { createI18n } from '../../packages/legatus/src/runtime/core/i18n.js';
import { defineBell } from '../../packages/legatus/src/runtime/components/elements.js';

const flush = async () => { for (let i=0;i<4;i++) await new Promise(setImmediate); };
const css = readFileSync(new URL('../../packages/legatus/src/runtime/styles.css', import.meta.url), 'utf8');
function fixture() {
  const saved = new Map(['window','document','HTMLElement','customElements','MutationObserver','CustomEvent','MessageChannel'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  const dom = new JSDOM('<!doctype html><html lang="vi"><body><input id="draft" value="Giữ nguyên nội dung đang viết"></body></html>',{url:'https://insight.quizzman.com/phuong-phap',pretendToBeVisual:true});
  for (const key of ['window','document','HTMLElement','customElements','MutationObserver','CustomEvent']) globalThis[key]=dom.window[key];
  window.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}});
  const channels=[];
  const port=()=>({messages:[],closed:false,start(){},close(){this.closed=true;},postMessage(message){this.messages.push(message);}});
  globalThis.MessageChannel=class { constructor(){this.port1=port();this.port2=port();channels.push(this);} };
  const bus=createBus(),store=createStore(bus);
  const client=new LegatusClient({endpoint:'https://legatus.quizzman.com',getToken:async()=>null,bus,store});
  const deliver=(index,data)=>channels[index].port1.onmessage({data});
  const ready=index=>deliver(index,{type:'ready',protocol:1});
  const live=index=>deliver(index,{type:'connection',status:'live',connected:true,transport:'shared-sse'});
  return {dom,bus,store,client,channels,deliver,ready,live,cleanup(){
    clearInterval(client.shared.ping);
    client.shared._resetBridge?.(new Error('Test cleanup'));
    client.shared.port?.close(); dom.window.close();
    for(const [key,descriptor] of saved) if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];
  }};
}

test('Reconnect button rebuilds a failed shared bridge without reloading the document',async()=>{
  const f=fixture();
  try{
    let bridgeReady=true;
    const fetchPhases=[];
    f.client.fetchNotifications=async()=>{fetchPhases.push(bridgeReady);return {items:[],has_more:false};};
    f.client.fetchUnread=async()=>0;
    const runtime={client:f.client,bus:f.bus,store:f.store,i18n:createI18n(()=> 'vi'),ensureStarted(){},openCenter(){},closeCenter(){}};
    defineBell(css,runtime);
    const bell=document.createElement('legatus-bell');document.body.append(bell);await bell.open();
    const connecting=f.client.connect();
    f.deliver(0,{type:'unavailable',reason:'worker-error'});
    await assert.rejects(connecting,/worker-error/);
    assert.equal(f.store.get().connectionStatus,'error');
    const button=bell.shadowRoot.querySelector('[data-action="reconnect"]');assert.equal(button.hidden,false);
    bridgeReady=false;fetchPhases.length=0;
    button.click();await flush();
    assert.deepEqual(fetchPhases,[],'feed refresh must wait for the replacement bridge');
    assert.equal(f.channels.length,2,'the button must create a fresh MessageChannel after failure');
    assert.equal(document.querySelectorAll('iframe').length,1);
    assert.equal(f.channels[0].port1.closed,true);
    bridgeReady=true;f.ready(1);await flush();f.live(1);
    assert.deepEqual(fetchPhases,[true]);
    assert.equal(f.store.get().connected,true);
    assert.equal(bell.shadowRoot.querySelector('[data-action="reconnect"]').hidden,true);
    assert.equal(document.querySelector('#draft').value,'Giữ nguyên nội dung đang viết');
    assert.equal(window.location.href,'https://insight.quizzman.com/phuong-phap');
  }finally{f.cleanup();}
});

test('reconnect cancels an old pending handshake and ignores late old-frame callbacks',async()=>{
  const f=fixture();
  try{
    const first=f.client.connect();first.catch(()=>{});
    const oldFrame=f.client.shared.frame;
    const retried=f.client.reconnect();
    await assert.rejects(first,/connection restarted/);
    assert.equal(f.channels.length,2);
    f.deliver(0,{type:'ready',protocol:1});
    f.deliver(0,{type:'unavailable',reason:'late old worker error'});
    oldFrame.dispatchEvent(new window.Event('error'));
    assert.equal(f.client.shared.disabled,false);
    f.ready(1);await retried;f.live(1);
    assert.equal(f.store.get().connectionStatus,'live');
    assert.equal(f.client.shared.frame.isConnected,true);
  }finally{f.cleanup();}
});

test('repeated reconnect clicks coalesce and reject requests stranded on the old port',async()=>{
  const f=fixture();
  try{
    const first=f.client.connect();f.ready(0);await first;f.live(0);
    const pending=f.client.fetchUnread();pending.catch(()=>{});await flush();
    assert.equal(f.client.shared.pending.size,1);
    const attempts=Array.from({length:12},()=>f.client.reconnect());
    await assert.rejects(pending,/connection restarted/);
    assert.equal(f.channels.length,2);
    assert.equal(f.client.shared.pending.size,0);
    f.ready(1);await Promise.all(attempts);
    assert.equal(f.channels[1].port1.messages.filter(m=>m.type==='reconnect').length,1);
    assert.equal(document.querySelectorAll('iframe').length,1);
  }finally{f.cleanup();}
});

test('a lost MessagePort after a successful connection can be replaced',async()=>{
  const f=fixture();
  try{
    const first=f.client.connect();f.ready(0);await first;f.live(0);
    f.channels[0].port1.onmessageerror();
    assert.equal(f.client.shared.disabled,true);
    assert.equal(f.store.get().connectionStatus,'error');
    const retried=f.client.reconnect();f.ready(1);await retried;f.live(1);
    assert.equal(f.client.shared.disabled,false);
    assert.equal(f.store.get().connected,true);
    assert.equal(f.store.get().error,null);
  }finally{f.cleanup();}
});


test('SDK upgrade retires the old singleton and keeps late callbacks away from the new connection',async()=>{
  const f=fixture();
  try{
    const legacySource=readFileSync(new URL('./fixtures/shared-transport-1.4.0.js',import.meta.url),'utf8');
    const legacyModule=await import(`data:text/javascript;base64,${Buffer.from(legacySource).toString('base64')}`);
    delete window[Symbol.for('quizzman.legatus.shared.v1')];
    const old=legacyModule.sharedTransport('https://legatus.quizzman.com');
    f.client.shared=old;f.client._closed=false;old.identity='same-user';
    const oldConnecting=old.attach(f.client);oldConnecting.catch(()=>{});
    const upgraded=sharedTransport('https://legatus.quizzman.com');
    assert.notEqual(upgraded,old);assert.equal(f.client.shared,upgraded);
    assert.equal(old.disabled,true);assert.equal(old.clients.size,0);
    assert.equal(upgraded.identity,'same-user');
    const retried=f.client.reconnect();f.ready(1);await retried;f.live(1);
    f.deliver(0,{type:'unavailable',reason:'late old bridge error'});
    await assert.rejects(oldConnecting,/late old bridge error/);
    assert.equal(upgraded.disabled,false);
    assert.equal(f.store.get().connectionStatus,'live');
    assert.equal(document.querySelectorAll('iframe').length,1);
  }finally{f.cleanup();}
});
