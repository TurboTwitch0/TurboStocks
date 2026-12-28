const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('public/bootstrap.js','utf8');

function harness({initialize=async()=>{},missingAuthority=false,failedScript=null}={}){
 const loaded=[],nodes=[],state={focused:null,reloads:0};
 class Element{
  constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.inert=false;this.style={};this.listeners={};this.textContent='';}
  appendChild(child){this.children.push(child);if(child.tagName==='SCRIPT'){loaded.push(child.src);queueMicrotask(()=>child.src===failedScript?child.onerror():child.onload());}return child;}
  setAttribute(name,value){this[name]=value;}
  addEventListener(name,callback){this.listeners[name]=callback;}
  focus(){state.focused=this;}
 }
 const body=new Element('body');body.inert=true;body.children.push(new Element('header'),new Element('main'));
 const originals=[...body.children];
 const notice=new Element('p');notice.hidden=false;
 const document={body,getElementById:id=>id==='startupNotice'?notice:null,createElement:tag=>{const node=new Element(tag);nodes.push(node);return node;}};
 const window={location:{reload:()=>state.reloads++}};
 const globals={document,window};
 if(!missingAuthority)globals.WorkspaceAuthority=class{async initialize(){await initialize(this);return this;}};
 const context=vm.createContext(globals);
 return {body,notice,originals,loaded,nodes,state,window,start:()=>vm.runInContext(source,context)};
}

test('bootstrap waits for storage initialization before loading any app scripts or enabling controls',async()=>{
 let finish;
 const h=harness({initialize:()=>new Promise(resolve=>finish=resolve)});
 const pending=h.start();
 assert.equal(h.body.inert,true);assert.equal(h.notice.hidden,false);assert.deepEqual(h.loaded,[]);
 finish();await pending;
 assert.deepEqual(h.loaded,['/paper-engine.js','/study-chart.js','/market-clock.js','/market-context.js','/briefing.js','/app.js','/study-journal.js','/ui.js']);
 assert.equal(h.body.inert,false);assert.equal(h.notice.hidden,true);assert.ok(h.originals.every(node=>!node.inert));
 assert.equal(h.nodes.some(node=>node.id==='startupRecovery'),false);
});

test('a settled read-only storage fallback can finish loading the study app',async()=>{
 const h=harness({initialize:async authority=>{authority.available=false;authority.ready=true;authority.warning='Storage is blocked; editing is unavailable.';}});
 await h.start();
 assert.equal(h.window.workspaceAuthority.available,false);assert.equal(h.window.workspaceAuthority.ready,true);
 assert.equal(h.loaded.length,8);assert.equal(h.body.inert,false);
});

for(const [label,options] of [
 ['missing storage script',{missingAuthority:true}],
 ['rejected storage initialization',{initialize:async()=>{throw new Error('Storage initialization failed');}}],
 ['failed app script',{failedScript:'/study-journal.js'}]
]){
 test('bootstrap exposes a native reload recovery for '+label+' while keeping incomplete app controls inert',async()=>{
  const h=harness(options);await h.start();
  const panel=h.nodes.find(node=>node.id==='startupRecovery');
  assert.ok(panel);assert.equal(panel.role,'alert');assert.equal(h.body.inert,false);assert.equal(h.notice.hidden,true);
  assert.ok(h.originals.every(node=>node.inert),'partially initialized app controls must remain unavailable');
  if(options.failedScript)assert.deepEqual(h.loaded,['/paper-engine.js','/study-chart.js','/market-clock.js','/market-context.js','/briefing.js','/app.js','/study-journal.js']);
  else assert.deepEqual(h.loaded,[],'app reads and writes must not run after initialization failure');
  const button=panel.children.find(node=>node.tagName==='BUTTON');
  assert.equal(h.state.focused,button);assert.equal(button.type,'button');
  button.listeners.click();assert.equal(h.state.reloads,1);
 });
}
