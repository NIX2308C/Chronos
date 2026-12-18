const vm=require("node:vm"), fs=require("node:fs"),assert=require("node:assert/strict");
const read=f=>fs.readFileSync("web/"+f,"utf8");
const html=read("student.html");
const inline=[...html.matchAll(/<script(?: [^>]*)?>([^]*?)<\/script>/g)].map(m=>m[1]).join("\n");
const modules=["library.js","study.js","transfer.js","activities.js"].map(read).join("\n");
new vm.Script(modules+"\n"+inline);
for(const page of ["login","teacherstats","teacherknowledge"]){
  new vm.Script(read("insights.js")+"\n"+read("transfer.js")+"\n"+[...read(page+".html").matchAll(/<script(?: [^>]*)?>([^]*?)<\/script>/g)].map(m=>m[1]).join("\n"));
}
const storage=new Map();
const ctx=vm.createContext({localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
  USER:{uid:"u"},ACTIVE_CLASS:"c",assert,console,performance,setTimeout,clearTimeout});
vm.runInContext(modules,ctx);
vm.runInContext(`
const card={front:"A",back:"B"};
scheduleCard(card,true);assert.equal(progress().cards[0].level,1);
scheduleCard(card,true);assert.equal(progress().cards[0].level,2);
scheduleCard(card,false);assert.equal(progress().cards[0].level,0);
assert.equal(dueCards(progress()).length,0);
assert.equal(dueCards({cards:[{due:0}]}).length,1);
recordQuiz({title:"Algebra"},[{prompt:"q"}],[0]);assert.equal(weakTopics(progress())[0].topic,"Algebra");
recordQuiz({title:"Algebra"},[{prompt:"q"}],[]);assert.equal(weakTopics(progress()).length,0);
ACTIVE_CLASS="d";assert.equal(progress().cards,undefined);
ACTIVE_CLASS="c";USER.uid="other";assert.equal(progress().cards,undefined);
assert.equal(orderedChats([{favorite:true},{archived:true},{}]).length,2);
assert.equal(orderedChats([{}, {favorite:true}])[0].favorite,true);
`,ctx);
const stream=inline.slice(inline.indexOf("function createReplyStream"),inline.indexOf("async function readChatResponse"));
vm.runInContext(`
const navigator={hardwareConcurrency:4},motionReduced=()=>true,renderMarkdown=x=>x,buildStatusGlyph=()=>({dataset:{},setAttribute(){},isConnected:false}),document={createElement:()=>({})},node={isConnected:true,replaceChildren(){},append(){},insertBefore(){}};
let followReply=false,calls=0;
const PHASE_ARIA={},scrollBottom=()=>calls++;
`+stream+`
const reply=createReplyStream(node);
reply.push("test");assert.equal(calls,0);
followReply=true;reply.push("test");assert.equal(calls,1);
`,ctx);
console.log("Page scripts, study state, scheduling, grouping and streaming passed.");
