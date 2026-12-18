// Learning signals are self-reported confusion, never grades.
function renderInsights(data,course){
  const host=document.getElementById("insights");
  host.replaceChildren();
  function make(parent,tag,text){
    const n=document.createElement(tag);n.textContent=text;parent.append(n);return n;
  }
  const days=data.daily||[];
  const title=make(host,"h2","Learning signals");title.className="card-title";
  make(host,"p","Daily counts use UTC. A request for help indicates uncertainty, not a test result.");
  const chart=make(host,"div","");chart.className="study-trend";
  const caption=make(host,"output","Select a day to see details.");
  const peak=Math.max(1,...days.map(r=>r.turns||0));
  for(const row of days.slice(-30)){
    const bar=make(chart,"button","");
    bar.style.height=Math.max(10,100*(row.turns||0)/peak)+"%";
    const rate=row.turns?Math.round(100*(row.academic||0)/row.turns):0;
    bar.style.setProperty("--uncertain",rate+"%");
    bar.title=row.date+" · "+row.turns+" questions · "+rate+"% expressed confusion · "+(row.gap||0)+" gaps";
    bar.setAttribute("aria-label",bar.title);bar.onclick=bar.onfocus=bar.onmouseenter=()=>caption.textContent=bar.title;
  }
  if(!days.length){chart.hidden=true;caption.textContent="No dated questions yet.";}
  else{
    chart.lastChild.onclick();
    make(host,"p","Height shows question volume. Gold shows the share expressing confusion. Up to 30 active days.");
  }
  const mid=Math.floor(days.length/2);
  const rate=rows=>{
    const turns=rows.reduce((n,r)=>n+(r.turns||0),0);
    return turns?Math.round(rows.reduce((n,r)=>n+(r.academic||0),0)*100/turns)+"%":"—";
  };
  if(mid)make(host,"p","Confusion across active days · first "+mid+" days "+rate(days.slice(0,mid))+" → latest "+mid+" days "+rate(days.slice(-mid)));
  const sections=[
    ["Concepts to revisit",data.learning_gaps,"Try a worked example and a short check for understanding on"],
    ["Material coverage and suggested additions",data.unanswered,"Add a course reference or annotated example addressing"]
  ];
  for(const [label,rows,advice] of sections){
    const details=make(host,"details","");make(details,"summary",label+" ("+rows.length+")");
    if(!rows.length)make(details,"p","No flags in this period.");
    for(const r of [...rows].sort((a,b)=>b.students-a.students)){
      make(details,"p",r.students+" student(s) · "+r.count+" flags");
      make(details,"strong",advice+" “"+r.question+"”");
    }
  }
  const feedback=make(host,"details","");make(feedback,"summary","Anonymous feedback · all responses");
  const load=async()=>{
    feedback.querySelectorAll("p,button").forEach(el=>el.remove());
    try{
      const {counts}=await Chronos.apiJson("/course-feedback",{class_id:course});
      for(const [key,label] of Object.entries({clear:"Clear",examples:"More examples",pace:"Slow down",practice:"More practice"}))
        make(feedback,"p",label+" · "+counts[key]);
    }catch{make(feedback,"button","Retry feedback").onclick=load;}
  };
  feedback.ontoggle=()=>{if(feedback.open)load();};
  const cards=document.querySelectorAll(".stats .stat");
  cards.forEach((card,i)=>{
    const info=document.createElement("details");info.className="metric-detail";
    card.querySelector(".metric-detail")?.remove();
    make(info,"summary","Details");
    make(info,"p",["One count per conversation, grouped by last activity.","Distinct students who started or continued a conversation.",
      "Conversations without a recorded material gap. This does not measure answer accuracy.","Tutor flags dated to the exchange that raised them."][i]);
    card.append(info);
  });
}
