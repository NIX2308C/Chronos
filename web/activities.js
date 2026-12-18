  function toolTitle(box,kind,title){
    const label=document.createElement("p");label.className="slabel mb-1";label.textContent=kind;
    const h=document.createElement("h3");h.className="tool-heading";h.textContent=title||kind;
    box.append(label,h);
  }
  function buildLearningTool(tool){
    const box=document.createElement("section");box.className="learning-tool toolkit-enter";
    if(tool.type==="quiz"){
      buildQuizTool(box,tool);
    }else if(tool.type==="flashcards"){
      buildFlashcardTool(box,tool);
    }else if(tool.type==="concept_map"){
      buildConceptMap(box,tool);
    }else if(tool.type==="review_sheet"){
      buildReviewSheet(box,tool);    }else { toolTitle(box,"Learning activity",tool.title); }
    // Stagger the pieces of the activity in, then drop the class so a later
    // rebuild of the thread does not replay the entrance.
    box.querySelectorAll(".tool-topline,.map-group,.review-sec").forEach((el,i)=>el.style.setProperty("--i",Math.min(i,10)));
    box.addEventListener("animationend",e=>{if(e.target===box)box.classList.remove("toolkit-enter");});
    return box;
  }

  // Concept map: each node carries its outgoing links as chips; a chip jumps to
  // and pulses the node it points at.
  function buildConceptMap(box,tool){
    toolTitle(box,"Concept map",tool.title);
    const nodes=tool.nodes||[],links=tool.links||[],groups=[];
    const wrap=document.createElement("div");wrap.style.marginTop="14px";
    nodes.forEach((node,i)=>{
      const g=document.createElement("div");g.className="map-group";groups[i]=g;
      const n=document.createElement("div");n.className="map-node";n.innerHTML="<strong></strong><span></span>";
      n.querySelector("strong").textContent=node.label;n.querySelector("span").textContent=node.detail?" — "+node.detail:"";
      g.appendChild(n);
      const out=links.filter(l=>l.from===i&&nodes[l.to]);
      if(out.length){
        const row=document.createElement("div");row.className="map-links";
        out.forEach(l=>{
          const chip=document.createElement("button");chip.type="button";chip.className="map-chip";
          chip.textContent=(l.label||"relates to")+" → "+nodes[l.to].label;
          chip.onclick=()=>{
            const target=groups[l.to];if(!target)return;
            target.scrollIntoView({behavior:motionReduced()?"auto":"smooth",block:"nearest"});
            target.classList.remove("pulse");void target.offsetWidth;target.classList.add("pulse");
          };
          row.appendChild(chip);
        });
        g.appendChild(row);
      }
      wrap.appendChild(g);
    });
    box.appendChild(wrap);
  }

  // Review sheet: collapsible sections whose points can be ticked off, with a
  // running count so it doubles as a study checklist.
  function buildReviewSheet(box,tool){
    toolTitle(box,"Review sheet",tool.title);
    const sections=(tool.sections||[]).filter(s=>s&&s.heading);
    const total=sections.reduce((n,s)=>n+(s.points||[]).length,0);
    let done=0;
    const tools=document.createElement("div");tools.className="review-tools";tools.style.marginTop="14px";
    const count=document.createElement("span");
    const toggleAll=document.createElement("button");toggleAll.type="button";toggleAll.textContent="Collapse all";
    tools.append(count,toggleAll);
    const bar=document.createElement("div");bar.className="tool-bar";bar.style.margin="0 0 8px";const fill=document.createElement("i");bar.appendChild(fill);
    const paint=()=>{count.textContent=done+" of "+total+" reviewed";fill.style.setProperty("--p",(total?done/total*100:0)+"%");};
    box.append(tools,bar);
    const secs=[];
    sections.forEach((section,si)=>{
      const sec=document.createElement("div");sec.className="review-sec open";
      const head=document.createElement("button");head.type="button";head.className="review-head";head.setAttribute("aria-expanded","true");
      const title=document.createElement("span");title.textContent=section.heading;
      const rc=document.createElement("span");rc.className="rcount";
      const chev=document.createElement("span");chev.className="material-symbols-outlined chev text-[18px]";chev.textContent="expand_more";
      head.append(title,rc,chev);
      const body=document.createElement("div");body.className="review-body";const inner=document.createElement("div");body.appendChild(inner);
      const pts=section.points||[];let secDone=0;
      const paintSec=()=>{rc.textContent=secDone+"/"+pts.length;};
      pts.forEach(point=>{
        const b=document.createElement("button");b.type="button";b.className="review-pt";b.setAttribute("role","checkbox");b.setAttribute("aria-checked","false");
        const bx=document.createElement("span");bx.className="box";const tx=document.createElement("span");tx.className="txt";tx.textContent=point;
        b.append(bx,tx);
        b.onclick=()=>{const on=b.classList.toggle("done");b.setAttribute("aria-checked",String(on));done+=on?1:-1;secDone+=on?1:-1;paint();paintSec();};
        inner.appendChild(b);
      });
      const setOpen=open=>{sec.classList.toggle("open",open);head.setAttribute("aria-expanded",String(open));};
      head.onclick=()=>setOpen(!sec.classList.contains("open"));
      sec.append(head,body);paintSec();box.appendChild(sec);secs.push(setOpen);
    });
    toggleAll.onclick=()=>{const collapse=toggleAll.textContent==="Collapse all";secs.forEach(f=>f(!collapse));toggleAll.textContent=collapse?"Expand all":"Collapse all";};
    paint();
  }

  function toolHeader(box,kind,title,count){
    const top=document.createElement("div");top.className="tool-topline";
    const copy=document.createElement("div");toolTitle(copy,kind,title);top.appendChild(copy);
    const badge=document.createElement("span");badge.className="tool-count";badge.textContent=count;top.appendChild(badge);box.appendChild(top);
    return badge;
  }

  function toolDots(total,current){
    const dots=document.createElement("div");dots.className="tool-progress-dots";dots.setAttribute("aria-hidden","true");
    for(let i=0;i<total;i++){const dot=document.createElement("span");if(i===current)dot.className="on";dots.appendChild(dot);}return dots;
  }

  // Counts a number up to its target so a result lands instead of just appearing.
  function countUp(el,target,total){
    if(motionReduced()){el.textContent=target+" / "+total;return;}
    let start=null;
    const tick=ts=>{
      if(start===null)start=ts;
      const p=Math.min(1,(ts-start)/800);
      el.textContent=Math.round(target*(1-Math.pow(1-p,3)))+" / "+total;
      if(p<1&&el.isConnected)requestAnimationFrame(tick);
    };
    el.textContent="0 / "+total;requestAnimationFrame(tick);
  }
  function toolBar(box){
    const bar=document.createElement("div");bar.className="tool-bar";const fill=document.createElement("i");bar.appendChild(fill);box.appendChild(bar);
    return ratio=>fill.style.setProperty("--p",Math.round(ratio*100)+"%");
  }

  function buildQuizTool(box,tool){
    const questions=(tool.questions||[]).filter(q=>q&&q.prompt&&Array.isArray(q.options)&&q.options.length>1);
    if(!questions.length){toolTitle(box,"Practice quiz",tool.title);return;}
    // `order` is the queue of question numbers being asked: all of them at first,
    // then only the missed ones after "Retry missed".
    let order=questions.map((q,i)=>i),index=0,advanceTimer=null,readingUntil=0,dir="next",finished=false;
    const answers=Array(questions.length).fill(null);
    const badge=toolHeader(box,"Practice quiz",tool.title,"Question 1 of "+questions.length);
    const setBar=toolBar(box);
    const stage=document.createElement("div");stage.className="tool-stage";box.appendChild(stage);
    const nav=document.createElement("div");nav.className="tool-nav";box.appendChild(nav);
    const previous=document.createElement("button");previous.type="button";previous.textContent="Previous";
    const next=document.createElement("button");next.type="button";
    const markReading=()=>{readingUntil=Date.now()+5000;};
    ["pointerenter","focusin","touchstart","keydown"].forEach(type=>stage.addEventListener(type,markReading,{passive:type!=="focusin"&&type!=="keydown"}));
    const clearAdvance=()=>{if(advanceTimer){clearTimeout(advanceTimer);advanceTimer=null;}};
    const goNext=()=>{dir="next";if(index<order.length-1){index++;render();}else renderComplete();};
    const scheduleAdvance=()=>{
      clearAdvance();
      if(answers[order[index]]===null)return;
      const advance=()=>{
        if(document.hidden||Date.now()<readingUntil){advanceTimer=setTimeout(advance,900);return;}
        goNext();
      };
      advanceTimer=setTimeout(advance,5000);
    };
    // Answering re-renders in place (.still) so only the chosen option and the
    // feedback animate, not the whole question.
    const choose=optionIndex=>{
      const q=order[index];if(answers[q]!==null)return;
      answers[q]=optionIndex;render(false);scheduleAdvance();
      playSound(optionIndex===questions[q].answer?"correct":"incorrect");
    };
    const render=(animate=true)=>{
      finished=false;
      const hadFocus=box.contains(document.activeElement);
      clearAdvance();stage.replaceChildren();nav.replaceChildren();
      stage.dataset.dir=dir;stage.classList.toggle("still",!animate);
      const qn=order[index],question=questions[qn],answer=answers[qn];
      badge.textContent="Question "+(index+1)+" of "+order.length;
      setBar(order.filter(q=>answers[q]!==null).length/order.length);
      const prompt=document.createElement("p");prompt.className="tool-prompt";prompt.textContent=question.prompt;stage.appendChild(prompt);
      const options=document.createElement("div");options.className="quiz-options";stage.appendChild(options);
      question.options.forEach((option,optionIndex)=>{
        const choice=document.createElement("button");choice.type="button";choice.className="quiz-option";choice.style.setProperty("--i",optionIndex);
        const letter=document.createElement("span");letter.className="quiz-letter";letter.textContent=String.fromCharCode(65+optionIndex);
        const text=document.createElement("span");text.textContent=option;choice.append(letter,text);
        if(answer!==null){choice.disabled=true;if(optionIndex===answer)choice.classList.add(answer===question.answer?"correct":"wrong");if(tool.reveal_final_answers===true&&answer!==question.answer&&optionIndex===question.answer)choice.classList.add("correct");}
        choice.onclick=()=>choose(optionIndex);options.appendChild(choice);
      });
      if(answer!==null){
        const feedback=document.createElement("p");feedback.className="quiz-feedback "+(answer===question.answer?"good":"missed");
        if(answer===question.answer)feedback.textContent="Correct. "+(question.explanation||"Nice work—keep going.");
        else if(tool.reveal_final_answers===true)feedback.textContent="Not quite. "+(question.explanation||"Review this idea, then try a similar question.");
        else feedback.textContent="Not quite. You can review this concept with AI at the end.";
        stage.appendChild(feedback);
      }
      previous.disabled=index===0;previous.onclick=()=>{dir="prev";index--;render();};
      next.textContent=index===order.length-1?"Finish":"Next";next.disabled=answer===null;next.className=answer===null?"":"primary";next.onclick=goNext;
      nav.append(previous,toolDots(order.length,index),next);
      if(hadFocus)(answer!==null?next:stage.querySelector(".quiz-option"))?.focus({preventScroll:true});
    };
    const renderComplete=()=>{
      finished=true;clearAdvance();stage.replaceChildren();nav.replaceChildren();
      stage.dataset.dir="next";stage.classList.remove("still");badge.textContent="Complete";setBar(1);
      const score=answers.reduce((total,answer,i)=>total+(answer===questions[i].answer?1:0),0);
      const missed=questions.map((q,i)=>i).filter(i=>answers[i]!==questions[i].answer);
      recordQuiz(tool,questions,missed);
      stage.style.setProperty("--score",score/questions.length*360+"deg");
      playSound(score/questions.length>=.7?"highScore":"lowScore");
      const complete=document.createElement("div");complete.className="tool-complete";
      const label=document.createElement("p");label.className="slabel";label.textContent="Quiz complete";
      const scoreLine=document.createElement("div");scoreLine.className="tool-score";
      const copy=document.createElement("p");copy.textContent=score===questions.length?"Strong recall. Keep the ideas connected by explaining one in your own words.":"Your result is ready for a focused follow-up in this chat.";
      const recap=document.createElement("ul");recap.className="quiz-recap";
      questions.forEach((q,i)=>{
        const ok=answers[i]===q.answer;
        const li=document.createElement("li");li.className=ok?"ok":"";li.style.setProperty("--i",Math.min(i,8));
        const mark=document.createElement("span");mark.className="mark";mark.textContent=ok?"✓":"✗";
        const txt=document.createElement("span");txt.textContent=q.prompt+(!ok&&tool.reveal_final_answers===true?" — "+q.options[q.answer]:"");
        li.append(mark,txt);recap.appendChild(li);
      });
      const actions=document.createElement("div");actions.className="tool-actions";
      const review=document.createElement("button");review.type="button";review.className="tool-review primary";review.textContent="Review with AI";
      review.onclick=()=>sendQuizReview(tool,questions,answers,score,review);actions.appendChild(review);
      if(missed.length){
        const retry=document.createElement("button");retry.type="button";retry.className="tool-review";retry.textContent="Retry missed ("+missed.length+")";
        retry.onclick=()=>{order=missed.slice();missed.forEach(i=>{answers[i]=null;});index=0;dir="next";render();};actions.appendChild(retry);
      }
      complete.append(label,scoreLine,copy,recap,actions);stage.appendChild(complete);
      countUp(scoreLine,score,questions.length);
      const restart=document.createElement("button");restart.type="button";restart.textContent="Try again";restart.onclick=()=>{answers.fill(null);order=questions.map((q,i)=>i);index=0;dir="next";render();};nav.append(restart,toolDots(questions.length,questions.length-1));
    };
    // A–D or 1–4 answers the open question when focus is inside the quiz.
    box.addEventListener("keydown",e=>{
      if(finished||e.ctrlKey||e.metaKey||e.altKey)return;
      const q=order[index];if(answers[q]!==null)return;
      let i=-1;
      if(/^[1-9]$/.test(e.key))i=+e.key-1;else if(/^[a-zA-Z]$/.test(e.key))i=e.key.toUpperCase().charCodeAt(0)-65;
      if(i>=0&&i<questions[q].options.length){e.preventDefault();choose(i);}
    });
    render();
  }

  function sendQuizReview(tool,questions,answers,score,button){
    if(navigationBusy||sending||toolRunning)return;
    const detail=questions.map((question,index)=>{
      const selected=answers[index]===null?"No answer":question.options[answers[index]];
      return "- Q"+(index+1)+": "+question.prompt+" | My answer: "+selected+" | Result: "+(answers[index]===question.answer?"correct":"needs review");
    }).join("\n");
    const summary="Quiz result summary\nActivity: "+(tool.title||"Practice quiz")+"\nScore: "+score+"/"+questions.length+"\n"+detail+"\nPlease identify the concepts I need to review, explain only what I missed, then give me one short targeted practice question.";
    button.disabled=true;button.textContent="Sending to AI…";els.input.value=summary;
    send({display:"Help me review my answers."}).then(sent=>{button.disabled=!!sent;button.textContent=sent?"Sent to AI":"Review with AI";})
      .catch(()=>{button.disabled=false;button.textContent="Review with AI";});
  }

  function buildFlashcardTool(box,tool){
    const cards=(tool.cards||[]).filter(card=>card&&card.front&&card.back);
    if(!cards.length){toolTitle(box,"Flashcards",tool.title);return;}
    // `deck` is the queue of card numbers being studied; "Study remaining" narrows it.
    let deck=cards.map((c,i)=>i),index=0,flipped=false,dir="next",finished=false;
    const known=new Set(),again=new Set();
    const badge=toolHeader(box,"Flashcards",tool.title,"Card 1 of "+cards.length);
    const setBar=toolBar(box);
    const stage=document.createElement("div");stage.className="tool-stage";box.appendChild(stage);
    const nav=document.createElement("div");nav.className="tool-nav";box.appendChild(nav);
    const flipLabel=()=>flipped?"Showing answer. Activate to show prompt.":"Showing prompt. Activate to reveal answer.";
    const go=step=>{
      dir=step>0?"next":"prev";flipped=false;
      if(index+step>=deck.length){renderComplete();return;}
      index=Math.max(0,index+step);render();
    };
    const rate=kind=>{
      const ci=deck[index];
      scheduleCard(cards[ci],kind==="got");
      if(kind==="got"){known.add(ci);again.delete(ci);}else{again.add(ci);known.delete(ci);}
      go(1);
    };
    const render=()=>{
      finished=false;
      const hadFocus=box.contains(document.activeElement);
      stage.replaceChildren();nav.replaceChildren();
      stage.dataset.dir=dir;stage.classList.remove("still");
      const ci=deck[index],data=cards[ci];
      badge.textContent="Card "+(index+1)+" of "+deck.length;setBar(index/deck.length);
      const shell=document.createElement("div");shell.className="flashcard-shell";
      const card=document.createElement("button");card.type="button";card.className="flashcard"+(flipped?" is-flipped":"");card.setAttribute("aria-pressed",String(flipped));card.setAttribute("aria-label",flipLabel());
      const front=document.createElement("span");front.className="flash-face front";const frontLabel=document.createElement("span");frontLabel.className="flash-label";frontLabel.textContent="Prompt";const frontText=document.createElement("strong");frontText.className="flash-text";frontText.textContent=data.front;const frontHint=document.createElement("span");frontHint.className="flash-hint";frontHint.textContent="";front.append(frontLabel,frontText,frontHint);
      const back=document.createElement("span");back.className="flash-face back";const backLabel=document.createElement("span");backLabel.className="flash-label";backLabel.textContent="Answer";const backText=document.createElement("strong");backText.className="flash-text";backText.textContent=data.back;const backHint=document.createElement("span");backHint.className="flash-hint";backHint.textContent="";back.append(backLabel,backText,backHint);
      card.append(front,back);
      const rating=document.createElement("div");rating.className="flash-rate";
      const againBtn=document.createElement("button");againBtn.type="button";againBtn.className="again";againBtn.textContent="Still learning";againBtn.onclick=()=>rate("again");
      const gotBtn=document.createElement("button");gotBtn.type="button";gotBtn.className="got";gotBtn.textContent="Got it";gotBtn.onclick=()=>rate("got");
      rating.append(againBtn,gotBtn);
      const syncRating=()=>{rating.classList.toggle("show",flipped);againBtn.disabled=gotBtn.disabled=!flipped;};
      syncRating();
      // Keep this card mounted: rebuilding it made the flipped state the
      // initial state, so its transform transition could never be seen.
      card.onclick=()=>{
        flipped=!flipped;
        card.classList.toggle("is-flipped",flipped);
        card.setAttribute("aria-pressed",String(flipped));card.setAttribute("aria-label",flipLabel());
        syncRating();
      };
      shell.appendChild(card);
      const tally=document.createElement("div");tally.className="flash-tally";
      tally.innerHTML="<span>Got it <b>"+known.size+"</b></span><span>Still learning <b>"+again.size+"</b></span>";
      const shuffle=document.createElement("button");shuffle.type="button";shuffle.textContent="Shuffle";
      shuffle.style.cssText="margin-left:auto;border:0;background:transparent;color:var(--c-sub);font:inherit;font-size:12px;font-weight:600;text-decoration:underline;text-underline-offset:3px;cursor:pointer";
      shuffle.onclick=()=>{
        for(let i=deck.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[deck[i],deck[j]]=[deck[j],deck[i]];}
        index=0;flipped=false;dir="next";render();
      };
      tally.appendChild(shuffle);
      stage.append(shell,rating,tally);
      const previous=document.createElement("button");previous.type="button";previous.textContent="Previous";previous.disabled=index===0;previous.onclick=()=>go(-1);
      const next=document.createElement("button");next.type="button";next.textContent=index===deck.length-1?"Finish":"Next";next.onclick=()=>go(1);
      nav.append(previous,deck.length<=14?toolDots(deck.length,index):document.createElement("span"),next);
      if(hadFocus)card.focus({preventScroll:true});
    };
    const renderComplete=()=>{
      finished=true;stage.replaceChildren();nav.replaceChildren();
      stage.dataset.dir="next";stage.classList.remove("still");badge.textContent="Complete";setBar(1);
      const remaining=cards.map((c,i)=>i).filter(i=>!known.has(i));
      const complete=document.createElement("div");complete.className="tool-complete";
      const label=document.createElement("p");label.className="slabel";label.textContent="Deck complete";
      const scoreLine=document.createElement("div");scoreLine.className="tool-score";
      const copy=document.createElement("p");
      copy.textContent=remaining.length?remaining.length+(remaining.length===1?" card is":" cards are")+" still worth another pass.":"You got every card. Try explaining a few from memory.";
      complete.append(label,scoreLine,copy);
      const actions=document.createElement("div");actions.className="tool-actions";
      if(remaining.length){
        const study=document.createElement("button");study.type="button";study.className="tool-review primary";study.textContent="Study remaining ("+remaining.length+")";
        study.onclick=()=>{deck=remaining.slice();index=0;flipped=false;dir="next";render();};actions.appendChild(study);
      }
      const restart=document.createElement("button");restart.type="button";restart.className="tool-review";restart.textContent="Restart";
      restart.onclick=()=>{known.clear();again.clear();deck=cards.map((c,i)=>i);index=0;flipped=false;dir="next";render();};actions.appendChild(restart);
      complete.appendChild(actions);stage.appendChild(complete);countUp(scoreLine,known.size,cards.length);
    };
    // ← / → move between cards; 1 / 2 rate a revealed card.
    box.addEventListener("keydown",e=>{
      if(finished||e.ctrlKey||e.metaKey||e.altKey)return;
      if(e.key==="ArrowRight"){e.preventDefault();go(1);}
      else if(e.key==="ArrowLeft"&&index>0){e.preventDefault();go(-1);}
      else if(flipped&&e.key==="1"){rate("again");}
      else if(flipped&&e.key==="2"){rate("got");}
    });
    render();
  }
