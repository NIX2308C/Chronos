// Shared controls. Use text nodes for titles, questions and feedback.
function element(tag, text, cls=""){
  const el=document.createElement(tag);
  if(text!=null)el.textContent=text;
  el.className=cls;
  return el;
}
function action(label,run){
  const b=element("button",label,"study-btn");b.type="button";
  b.onclick=async()=>{
    b.disabled=true;
    try{await run(b);}
    catch(err){notice(b,err.message,()=>b.click());}
    finally{b.disabled=false;}
  };
  return b;
}
function notice(anchor,message,retry){
  const n=element("div",message,"study-note");n.role="alert";
  if(retry)n.append(action("Retry",()=>{n.remove();return retry();}));
  if(anchor?.isConnected)anchor.after(n);else chronosToast(message,"error");
}
function panel(title){
  const d=element("dialog",null,"study-panel"), close=action("Close",()=>d.close());
  d.setAttribute("aria-label",title);
  d.append(close,element("h2",title));
  d.onclose=()=>d.remove();
  document.body.append(d);d.showModal();return d;
}
let nextPage=null, paging=null, archiveView=false;
function fromServer(c){
  return {...c,classId:c.class_id,messages:[],loaded:false,isNew:false};
}
async function moreChats(){
  if(paging)return paging;
  if(!nextPage)return;
  paging=(async()=>{
    const cursor=nextPage;
    const d=await Chronos.apiJson("/chats?page=1&before="+encodeURIComponent(cursor),undefined,"GET");
    if(cursor!==nextPage)return;
    const seen=new Set(ALL_CHATS.map(c=>c.id));
    ALL_CHATS.push(...d.chats.filter(c=>!seen.has(c.id)).map(fromServer));
    nextPage=d.next;
    chats=ALL_CHATS.filter(c=>c.classId===ACTIVE_CLASS);renderSidebar();
  })();
  try{await paging;}finally{paging=null;}
}
async function allPages(){
  while(nextPage)await moreChats();
}
function groupName(c){
  if(c.favorite)return "★ Favorites";
  if(c.folder)return "Folder · "+c.folder;
  const date=new Date((c.last_active||Date.now()/1000)*1000);
  const day=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate());
  const age=(day(new Date())-day(date))/86400000;
  return age<=0?"Today":age===1?"Yesterday":age<=7?"Previous 7 days":age<=30?"Previous 30 days":"Older";
}
function orderedChats(rows){
  const groups=new Map();
  for(const c of [...rows].sort((a,b)=>Number(!!b.favorite)-Number(!!a.favorite)||
    Number(!!b.folder)-Number(!!a.folder)||(b.isNew?Infinity:b.last_active)-(a.isNew?Infinity:a.last_active))){
    if(!!c.archived!==archiveView)continue;
    const name=groupName(c);
    if(!groups.has(name))groups.set(name,[]);
    groups.get(name).push(c);
  }
  return [...groups.values()].flat();
}
async function previousMessages(c){
  if(c.loadingOlder)return c.loadingOlder;
  c.loadingOlder=(async()=>{
    const d=await Chronos.apiJson("/chats/"+encodeURIComponent(c.id)+"/messages?page=1&before="+encodeURIComponent(c.before),undefined,"GET");
    c.before=d.next;c.messages.unshift(...d.messages);
  })();
  try{await c.loadingOlder;}finally{c.loadingOlder=null;}
}
function historyButton(c){
  if(!c.before)return;
  els.messagesInner.prepend(action("Load earlier messages",async()=>{
    if(sending||toolRunning)return;
    await previousMessages(c);
    if(c!==activeChat()||sending||toolRunning)return;
    c.visible=c.messages.length;const offset=els.messages.scrollHeight-els.messages.scrollTop;
    renderMessages();els.messages.scrollTop=els.messages.scrollHeight-offset;
  }));
}
async function exportChat(c,print){
  if(!c.loaded){c.messages=await loadMessages(c);c.loaded=true;}
  while(c.before)await previousMessages(c);
  const md=["# "+c.title,...c.messages.filter(m=>["student","teacher"].includes(m.role)).map(m=>
    "## "+(m.role==="student"?"You":"Docent")+"\n\n"+(m.display||m.content||m.tool?.title||"")+
    (m.tool?"\n\n"+[...(m.tool.questions||[]).map(q=>[q.prompt,...q.options].join("\n")), ...(m.tool.cards||[]).map(q=>q.front+" — "+q.back),
      ...(m.tool.sections||[]).map(section=>[section.heading,...(section.points||[])].join("\n")),
      ...(m.tool.nodes||[]).map(n=>[n.label,n.detail].filter(Boolean).join(" — "))].join("\n\n"):"")
  )].join("\n\n");
  if(print){
    const frame=element("iframe");frame.style.cssText="position:fixed;width:0;height:0;border:0";
    document.body.append(frame);
    const body=frame.contentDocument.body;body.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;font:12pt/1.6 Georgia";
    body.textContent=md;frame.contentWindow.onafterprint=()=>frame.remove();frame.contentWindow.print();
  }else{
    const link=element("a");link.download="Docent.md";link.href=URL.createObjectURL(new Blob([md],{type:"text/markdown"}));
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
}
function organizeChat(c){
  if(c===activeChat()&&(sending||toolRunning)){chronosToast("Finish or stop the reply first.");return;}
  const d=panel(c.title);
  const save=async fields=>{
    const result=await Chronos.apiJson("/chats/"+encodeURIComponent(c.id)+"/organize",fields);
    Object.assign(c,result);d.close();renderSidebar();
    if(c.archived&&c===activeChat()&&!archiveView)await newChat();
  };
  if(!c.isNew){
    for(const [key,name] of [["title","Name"],["folder","Folder"]]){
      const label=element("label",name),input=element("input",null,"fld");
      input.value=c[key]||"";input.maxLength=80;input.placeholder="Leave blank to remove";
      label.append(input);d.append(label,action("Save "+name.toLowerCase(),()=>save({[key]:input.value})));
    }
    d.append(action(c.favorite?"Unfavorite":"Favorite",()=>save({favorite:!c.favorite})),
      action(c.archived?"Restore":"Archive",()=>save({archived:!c.archived})),
      action("Markdown",()=>exportChat(c,false)),action("Print / PDF",()=>exportChat(c,true)));
  }
  d.append(action("Delete",()=>{d.close();return deleteChat(c.id);}));
}
function answerOrigin(m,node){
  if(m.blocked||m.tool||!m.content||IS_TEACHER)return;
  const tags=[];
  if(m.grounded)tags.push("Course material matched");
  if(m.reviewed)tags.push("Your upload");
  if(!tags.length)tags.push(m.outside_allowed?"No course match · general knowledge allowed":"No course match");
  node.append(element("small",tags.join(" · "),"origin"));
}
