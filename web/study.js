// Course-scoped practice records remain on this browser. Never send study notes to analytics.
const studyKey=(course=ACTIVE_CLASS)=>"docent:study:"+USER.uid+":"+course;
function progress(course){
  try{return JSON.parse(localStorage.getItem(studyKey(course)))||{};}catch{return {};}
}
function remember(state){
  try{localStorage.setItem(studyKey(),JSON.stringify(state));}
  catch{chronosToast("This browser couldn't save your study progress.","error");}
}
function recordQuiz(tool,questions,missed){
  const s=progress();
  const result={topic:tool.title||activeChat().title,at:Date.now(),total:questions.length,
    missed:missed.map(i=>questions[i].prompt.slice(0,240))};
  s.results=[result,...(s.results||[])].slice(0,60);remember(s);
}
function scheduleCard(card,got){
  const s=progress(),cards=s.cards||[],old=cards.find(x=>x.front===card.front&&x.back===card.back);
  const level=got?Math.min(5,(old?.level||0)+1):0;
  const due=Date.now()+[10/1440,1,3,7,14,30][level]*86400000;
  s.cards=[{front:card.front,back:card.back,due,level},...cards.filter(x=>x!==old)].slice(0,300);
  remember(s);
}
function dueCards(s){
  return (s.cards||[]).filter(c=>c.due<=Date.now()).sort((a,b)=>a.due-b.due);
}
function weakTopics(s){
  const latest=new Map();
  for(const r of s.results||[])if(!latest.has(r.topic))latest.set(r.topic,r);
  return [...latest.values()].filter(r=>r.missed.length).sort((a,b)=>b.missed.length/b.total-a.missed.length/a.total);
}
function welcome(panelNode){
  const state=progress(),name=(USER.email||"").split("@")[0].split(/[._-]/)[0];
  const topic=weakTopics(state)[0]?.topic||chats.find(c=>!c.isNew&&!c.archived)?.title||className();
  panelNode.prepend(element("p",(name?"Hi, "+name+" · ":"")+className(),"origin"));
  const suggested="Help me review "+topic;
  panelNode.append(action(suggested.slice(0,70),()=>{els.input.value=suggested;els.input.dispatchEvent(new Event("input"));els.input.focus();}));
}
function studyRoom(){
  if(!ACTIVE_CLASS)return;
  const d=panel("Study · "+className()),s=progress(),results=s.results||[],weak=weakTopics(s);
  const total=results.reduce((n,r)=>n+r.total,0),missed=results.reduce((n,r)=>n+r.missed.length,0);
  const due=dueCards(s),topics=[...new Set(results.map(r=>r.topic))];
  d.append(element("p",total?Math.round(100*(total-missed)/total)+"% correct · "+total+" questions · "+topics.length+" topics":"Finish a practice quiz to track your accuracy here."));
  const details=element("details");details.append(element("summary","Practice history"));
  for(const r of results)details.append(element("p",new Date(r.at).toLocaleDateString()+" · "+r.topic+" · "+(r.total-r.missed.length)+"/"+r.total));
  d.append(details,element("h3","Today’s plan"));
  const focus=weak[0]?.topic||chats.find(c=>!c.isNew&&!c.archived)?.title||className();
  const start=async(kind,topic)=>{
    if(sending||toolRunning||navigationBusy)throw Error("Wait for the current reply to finish.");
    d.close();await newChat();els.input.value=topic;invokeTool(kind);
  };
  if(TOOLKITS.includes("flashcards")){
    const next=(s.cards||[]).map(c=>c.due).sort((a,b)=>a-b)[0];
    d.append(element("p",due.length?due.length+" cards due":next?"Next review "+new Date(next).toLocaleString():"Rate flashcards to schedule reviews."));
    if(due.length)d.append(action("Review due cards",async()=>{
      const box=await activityReady({type:"flashcards",title:"Due today",cards:due});
      d.replaceChildren(action("Close",()=>d.close()),box);
    }));
  }
  d.append(element("p","Start with "+focus+". "+(weak.length?"Explain the missed ideas, then try a quiz.":"Recall the main ideas, then test yourself.")));
  for(const r of weak.slice(0,3)){
    d.append(element("p",r.topic+" · "+r.missed.length+" missed"));
    for(const q of r.missed.slice(0,2))d.append(element("small",q));
  }
  for(const kind of TOOLKITS.filter(k=>TOOL_LABELS[k]))d.append(action(TOOL_LABELS[kind],()=>start(kind,focus)));
  if(TOOLKITS.includes("quiz")){
    d.append(element("h3","Exam prep"));
    const field=element("input",null,"fld");field.setAttribute("aria-label","Exam topics");
    field.value=weak.slice(0,4).map(r=>r.topic).join(", ")||focus;
    d.append(field,action("Start mixed practice exam",()=>start("quiz","Mixed exam on "+field.value+". Include practice on "+weak.flatMap(r=>r.missed).slice(0,3).join(" ").slice(0,300))));
  }
  d.append(element("h3","Study from conversations"));
  const choices=element("div");d.append(choices);
  function fill(){
    choices.replaceChildren();
    for(const c of chats.filter(c=>!c.isNew&&!c.archived)){
      const label=element("label"),check=element("input");check.type="checkbox";check.value=c.id;
      label.append(check,document.createTextNode(" "+c.title));choices.append(label);
    }
  }
  fill();
  if(nextPage)d.append(action("Show all conversations",async()=>{await allPages();fill();}));
  d.append(action("Build review session",async()=>{
    const selected=[...choices.querySelectorAll(":checked")].map(check=>chats.find(c=>c.id===check.value));
    if(!selected.length||selected.length>5)throw Error("Select one to five conversations.");
    const questions=[];
    for(const c of selected){
      const msgs=c.loaded?c.messages:await loadMessages(c);
      questions.push(...msgs.filter(m=>m.role==="student"&&!m.blocked).slice(-2).map(m=>(m.display||m.content).slice(0,150)));
    }
    if(!questions.length)throw Error("No questions found.");
    if(sending||toolRunning||navigationBusy)throw Error("Wait for your reply to finish.");
    d.close();await newChat();
    els.input.value="Help me study these previous questions one at a time. Start with a recall question.\n"+questions.join("\n");
    await send({display:"Study session · "+selected.length+" conversations"});
  }));
  d.append(action("Graph a function",()=>graphRoom()));
  if(!IS_TEACHER){
    d.append(element("h3","Anonymous course feedback"),element("p","Only response totals are stored. Choose one."));
    const row=element("div");d.append(row);
    for(const [vote,label] of Object.entries({clear:"Clear",examples:"More examples",pace:"Slow down",practice:"More practice"})){
      row.append(action(label,async()=>{await Chronos.apiJson("/course-feedback",{class_id:ACTIVE_CLASS,vote});row.textContent="Thank you for your feedback.";}));
    }
  }
  d.append(element("h3","Course appearance"));
  const icon=element("select",null,"fld");icon.setAttribute("aria-label","Course icon");
  for(const symbol of ["📚","📐","🧪","🎨","🎵","💻","🌎"])icon.add(new Option(symbol,symbol));
  icon.value=s.icon||"📚";
  const color=element("input");color.type="color";color.value=s.color||"#467866";color.setAttribute("aria-label","Course color");
  d.append(icon,color,action("Apply",()=>{remember({...progress(),icon:icon.value,color:color.value});paintClassSwitcher();}));
  d.append(element("p","Practice history, cards and appearance are saved on this browser for this course."),
    action("Clear local study data",()=>{if(confirm("Clear progress and cards for this course on this browser?")){localStorage.removeItem(studyKey());paintClassSwitcher();d.close();}}));
}
function graphRoom(){
  const d=panel("Explore functions"),kind=element("select",null,"fld");
  kind.setAttribute("aria-label","Function");
  for(const name of ["a sin(bx) + d","a cos(bx) + d","ax² + bx + d","ax + d"])kind.add(new Option(name));
  const canvas=element("canvas");canvas.width=600;canvas.height=360;canvas.style.width="100%";
  const ctx=canvas.getContext("2d"),out=element("output");d.append(kind,canvas,out);
  const inputs=["a","b","d","x"].map((name,i)=>{
    const label=element("label",name+" "),slider=element("input");slider.type="range";slider.min=-6;slider.max=6;slider.step=.1;slider.value=i<2?1:0;
    slider.oninput=draw;label.append(slider);d.append(label);return slider;
  });
  function draw(){
    const [a,b,d0,x]=inputs.map(n=>Number(n.value));
    const f=t=>[a*Math.sin(b*t)+d0,a*Math.cos(b*t)+d0,a*t*t+b*t+d0,a*t+d0][kind.selectedIndex];
    inputs[1].disabled=kind.selectedIndex===3;
    ctx.clearRect(0,0,600,360);ctx.strokeStyle=getComputedStyle(d).color;
    ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(0,180);ctx.lineTo(600,180);ctx.moveTo(300,0);ctx.lineTo(300,360);ctx.stroke();
    ctx.beginPath();ctx.lineWidth=3;
    for(let i=0;i<=600;i++)ctx.lineTo(i,180-20*f((i-300)/40));ctx.stroke();
    ctx.fillStyle="#cb8247";ctx.beginPath();ctx.arc(300+x*40,180-f(x)*20,7,0,7);ctx.fill();
    out.textContent="a = "+a+" · b = "+b+" · d = "+d0+" · f("+x+") = "+f(x).toFixed(2)+(kind.selectedIndex<2?" (radians)":"");
  }
  kind.onchange=draw;draw();
}
