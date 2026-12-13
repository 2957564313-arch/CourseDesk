'use strict';
const $=id=>document.getElementById(id);
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const pending=new Map();
let serial=0,courses=[],course=null,tab='works',busy=false,cancel=false,shown=[];
chrome.webview.addEventListener('message',({data:m})=>{
  const call=pending.get(m.id); if(!call)return;
  pending.delete(m.id);
  if(m.error||m.value?.error)call.reject(Error(m.error||m.value.error));else call.resolve(m.value);
});
function rpc(op,data={}) {
  return new Promise((resolve,reject)=>{
    const id=++serial; pending.set(id,{resolve,reject});
    chrome.webview.postMessage({op,id,...data});
  });
}
function note(s='',warn=false) {
  $('msg').textContent=s; $('notice').className=warn?'warn':busy?'busy':'';
}

const labels={works:'作业',exams:'考试',talks:'讨论任务',files:'课程资料',chapters:'章节资料'};
let signed=false,lastSync=0,selected=new Set(),refreshAfterLogin=false;
const resources=t=>['files','chapters'].includes(t);
const schoolYear=c=>c.override||c.term||'学期未确认';
const latest=()=>new Date().toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit'});

function activeTerm(now=new Date()){
  const parts=new Intl.DateTimeFormat('en-US',{year:'numeric',month:'numeric',timeZone:'Asia/Shanghai'}).formatToParts(now);
  const y=Number(parts.find(x=>x.type==='year').value),m=Number(parts.find(x=>x.type==='month').value);
  return termOf(y,m);
}
function termOf(y,m){
  if(m===1)return (y-1)+' 秋季';
  return y+(m>=8?' 秋季':' 春季');
}
let scope='',scopes={},manualQueue=[];
function snapshotScope(){
  if(scope)scopes[scope]={checkpoint,lastSync,paused,verificationUrl};
}
function useScope(t){
  snapshotScope();
  scope=t;
  const state=scopes[t]||{};
  checkpoint=state.checkpoint||0;
  lastSync=state.lastSync||0;
  verificationUrl=state.verificationUrl||'';
  paused=!!state.paused;
  $('blocked').hidden=!verificationUrl;
}
function scopeStatus(t){
  const state=t===scope?{lastSync,checkpoint}:scopes[t];
  return {active:syncing&&scope===t,queued:manualQueue.includes(t),resume:!!state?.checkpoint,time:state?.lastSync};
}
function termRequest(t){
  if(syncing||busy){
    if(scope===t&&syncing)return;
    const i=manualQueue.indexOf(t);
    if(i>=0)manualQueue.splice(i,1);else manualQueue.push(t);
    termControls();return;
  }
  sync(t);
}
function nextTerm(){
  if(syncing||busy||!signed||paused||!manualQueue.length)return;
  const next=manualQueue.shift();sync(next);
}
function termControls(){
  for(const btn of document.querySelectorAll('.termSync')){
    const t=btn.dataset.term,s=scopeStatus(t);
    btn.disabled=s.active||!signed;
    btn.textContent=s.active?'同步中':s.queued?'已排队':s.resume?'继续':'同步';
    btn.title=s.queued?'点击取消排队':(s.resume?'继续同步':'同步')+'「'+t+'」全部课程'+(s.time?' · 上次 '+new Date(s.time).toLocaleString('zh-CN'):'');
    btn.setAttribute('aria-label',btn.title);
  }
}

function loginState(ok){
  signed=ok;$('login').hidden=ok;$('clear').hidden=!ok&&!courses.length;
  updateTime();
  $('welcomeTitle').textContent=ok?'我的课程':'登录学习通';
  $('hint').textContent=ok?'请在左侧选择课程。':'点击左侧「登录学习通」，扫码完成后将自动加载课程。';
}
function hasPrompt(q,images){
  const stem=q.split('\n')[0].replace(/^\s*\d+[.、．]\s*/,'')
    .replace(/^[（(](?:简答题|单选题|多选题|判断题|填空题|计算题|论述题|其它|其他)(?:[,，]\s*[\d.]+\s*分)?[）)]\s*/,'').trim();
  return !!stem && !/^(?:\d{1,3}|[-—.。…]+|\[图片，请看原页\]|未读到题目|暂无题目)$/.test(stem)&&
    [...q.matchAll(/⟦图(\d+)⟧/g)].every(m=>images?.[+m[1]-1]?.src);
}
function exportable(r,t){
  if(t==='talks')return false;
  if(t!=='exams'&&t!=='works')return true;
  if(t==='exams'&&!r.paperVerified)return false;
  return !!r.questions?.length&&r.questions.every(q=>hasPrompt(q,r.images));
}
const workFiles=new WeakMap();
const workbookMeta=c=>({course:c.name+'_'+schoolYear(c),kind:labels.works,name:c.name+' · 作业合集.pdf'});
let checkingFiles=false;
async function checkWorkbook(c=course){
  if(!c||tab!=='works'||checkingFiles)return;
  checkingFiles=true;
  try{
    const exists=await rpc('workExports',workbookMeta(c));
    workFiles.set(c,exists);
  }catch{workFiles.set(c,null)}
  finally{
    checkingFiles=false;
    if(course===c&&tab==='works')controls();
    else if(course&&tab==='works')checkWorkbook();
  }
}
window.addEventListener('focus',()=>checkWorkbook());
setInterval(()=>{if(!document.hidden&&!busy&&tab==='works')checkWorkbook()},3000);
function controls(){
  for(const k of ['login','sync','clear','refresh'])$(k).disabled=busy||syncing;
  $('pause').disabled=syncStop;
  termControls();
  for(const b of $('tabs').children)b.disabled=busy;
  $('stop').hidden=!busy;$('stop').disabled=cancel;
  $('original').disabled=!course?.url;
  $('save').hidden=tab==='talks'||['exams','works'].includes(tab)&&!course?.[tab]?.some(r=>exportable(r,tab));
  $('save').disabled=busy||!course?.[tab]?.length||$('save').hidden;
  if(tab==='works'&&course){
    const saved=workFiles.get(course);
    $('save').hidden=saved!==true&&$('save').hidden;
    $('save').disabled=busy||saved!==false||!course.works?.some(r=>exportable(r,'works'))||course.loading==='works';
    $('save').textContent=saved===true?'已导出':saved===null?'目录不可读':saved===undefined?'正在检查…':'导出作业合集';
    $('save').title=saved===true?'桌面导出目录中已有合集，移走后可以重新导出':'每门课生成一个 PDF';
    if(saved===undefined&&!checkingFiles)checkWorkbook();
    return;
  }
  $('save').title='';
  $('save').textContent=resources(tab)?(selected.size?'下载所选 ('+selected.size+')':'全部下载'):(selected.size?'导出所选 PDF ('+selected.size+')':'导出 PDF');
}
function check(){if(syncing?syncStop:cancel)throw Error('已停止，已读取的记录仍可查看。')}
async function run(fn){
  if(busy)return;
  busy=true;cancel=false;controls();
  try{await fn()}catch(e){
    if(/请先登录/.test(e.message)||!signed)loginState(false);
    note(e.message,true);
  }finally{
    busy=false;controls();$('notice').classList.remove('busy');if(course)render();
    if(refreshAfterLogin&&!syncing){refreshAfterLogin=false;setTimeout(()=>sync(),10)}else setTimeout(nextTerm,20);

  }
}
let nextRead=0,checkpoint=0,verificationUrl='',paused=false;
async function read(kind,url){
  check();
  if(syncing){
    const start=Math.max(Date.now(),nextRead);
    nextRead=start+440;
    if(start>Date.now())await sleep(start-Date.now());
    check();
  }
  try{const result=await rpc('read',{kind,url});check();return result}
  catch(e){
    if(/平台要求验证/.test(e.message)){
      verificationUrl=url;paused=true;$('blocked').hidden=false;
      if(syncing){abortReason=e.message;syncStop=true}
    }
    throw e;
  }
}
$('verify').onclick=()=>openPage(verificationUrl||portal);
const halt=e=>/验证|限制访问|请先登录|已停止|访问权限|HTTP 429/.test(e.message);
function url(base,args) {
  const u=new URL(base);
  for(const [k,v] of Object.entries(args))if(v!==''&&v!=null)u.searchParams.set(k,v);
  return u.href;
}
const portal='https://i.chaoxing.com/base', school='https://mooc2-ans.chaoxing.com/mooc2-ans/';
async function openPage(address=portal){try{await rpc('open',{url:address})}catch(e){note(e.message,true)}}
$('login').onclick=()=>openPage();
chrome.webview.addEventListener('message',e=>{
  if(e.data.event==='print'){note('正在准备 PDF 图片与公式　'+e.data.loaded+' / '+e.data.total);return}
  if(e.data.event!=='login')return;
  loginState(true);if(busy||syncing)refreshAfterLogin=true;else sync();
});
$('directory').onclick=()=>rpc('directory').catch(e=>note(e.message,true));
$('stop').onclick=()=>{cancel=true;controls();note('正在停止，等待当前操作结束…')};
$('clear').onclick=async()=>{
  if(!confirm('退出学习通并清除本机课程记录？桌面上的导出文件会保留。'))return;
  await run(async()=>{clearTimeout(saveTimer);saveTimer=0;await rpc('clear');scope='';scopes={};manualQueue=[];verificationUrl='';checkpoint=0;paused=false;$('blocked').hidden=true;course=null;courses=[];lastSync=0;shown=[];selected.clear();$('filter').value='';$('table').textContent='';$('detailBody').textContent='';$('detail').close();$('desk').hidden=true;$('welcome').hidden=false;loginState(false);nav();note('已退出账号。')});
};
async function rememberView(){
  if(!courses.length)return;
  const skip=new Set(['url','review','context','origin','nav','sourceUrl','parent','sectionUrl','saved','problem','fallback','loading','context']);
  snapshotScope();
  const body=JSON.stringify({courses,key:course?.key,tab,scopes},(k,v)=>skip.has(k)||k.endsWith("Live")?undefined:v);
  try{await rpc('cache',{body})}catch{reportCache=true;note('本机记录未能更新，本次读取不受影响。',true)}
}
function nav(){
  $('count').textContent=courses.length||'';
  const kw=$('filter').value.trim().toLowerCase(),box=$('courses');
  const scroll=box.scrollTop,open=[...box.querySelectorAll('details[open]')].map(e=>e.dataset.key);
  box.replaceChildren();
  const groups={};
  for(const c of courses){
    if(!(c.name+' '+c.teacher+' '+schoolYear(c)).toLowerCase().includes(kw))continue;
    (groups[schoolYear(c)]??=[]).push(c);
  }
  const keys=Object.keys(groups).sort((a,b)=>b.replace('秋','2').replace('春','1').localeCompare(a.replace('秋','2').replace('春','1'),'en'));
  if(keys.includes('学期未确认'))keys.push(keys.splice(keys.indexOf('学期未确认'),1)[0]);
  const current=activeTerm();
  if(keys.includes(current))keys.unshift(keys.splice(keys.indexOf(current),1)[0]);
  for(const t of keys){
    let d=document.createElement('details');d.dataset.key=t;
    d.open=!!kw||groups[t].includes(course)||open.includes(t)||(!course&&t===keys[0]);
    d.innerHTML='<summary>'+esc(t)+'<em>'+groups[t].length+'</em></summary>';
    if(t!==current){
      const action=document.createElement('button');
      action.type='button';action.className='termSync';action.dataset.term=t;
      action.onclick=e=>{e.preventDefault();e.stopPropagation();termRequest(t)};
      d.firstElementChild.append(action);
    }else d.firstElementChild.insertAdjacentHTML('beforeend','<small class="currentTerm">本学期</small>');
    for(const c of groups[t]){
      let b=document.createElement('button');b.className=c===course?'active':'';
      b.innerHTML=esc(c.name)+'<span>'+esc(c.teacher||'班级 '+c.bid)+'</span>';
      b.title=c.name+' · 班级 '+c.bid;b.onclick=()=>selectCourse(c);d.append(b);
    }box.append(d);
  }
  box.scrollTop=kw?0:scroll;termControls();
}
$('filter').oninput=nav;
function semester(a){
  const match=a?.title?.match(/(20\d\d)\s*[-—]\s*20\d\d\s*[-—]\s*([12])/);
  if(match)return match[2]==='1'?match[1]+' 秋季':(+match[1]+1)+' 春季';
  const dt=String(a?.start||'').match(/^(20\d\d)[-/.](\d\d?)/);
  if(!dt)return '';
  return termOf(+dt[1],+dt[2]);
}
function header(){
  const c=course;$('welcome').hidden=true;$('desk').hidden=false;
  $('title').textContent=c.name;
}
function gradeUrl(c){
  return url('https://stat2-ans.chaoxing.com/stat2/overall-score/stu-score',{courseid:c.cid,clazzid:c.bid,cpi:c.cpi,ut:'s'});
}
async function fetchGrades(c){
  const data=await read('grades',gradeUrl(c));
  c.grades=data;
  return data.reason||'';
}
function pretty(n){return Number.isFinite(n)?String(+n.toFixed(3)):'—'}
function hundred(item){
  if(!item||!(item.weight>0)||!Number.isFinite(item.earned))return null;
  return Number((100*item.earned/item.weight).toFixed(2));
}
function examEstimate(c,r){
  const test=c.grades?.items?.find(item=>item.key==='test');
  if(!test||c.gradesWarn||c.examsWarn||!c.examsAt||!c.gradesAt||Math.abs(c.examsAt-c.gradesAt)>3600000||c.exams?.length!==1||r.score!=null||
      !/已完成|已批阅/.test(r.status)||!test.rule?.includes('平均分')||/明细分配|指定|加权/.test(test.rule))return null;
  const value=hundred(test);
  return value>0&&value<=100?value:null;
}
function gradePanel(c){
  const g=c.grades;
  if(!g?.items?.length){
    $('gradePanel').innerHTML='<div class="gradeEmpty"><b>当前得分　'+pretty(g?.total)+'</b><span>'+esc(c.gradesNote||g?.reason||(syncing?'正在同步考核标准…':'尚未读到考核标准'))+'</span></div>';
    return;
  }
  const items=g.items;
  const asScore=(v,x)=>v==null?'—':x.key==='test'&&v===0&&(!c.exams?.length||c.exams.some(r=>r.score==null))?'待确认':'≈ '+pretty(v);
  const cards=items.map(x=>'<div class="weight"><span>'+esc(x.name)+' <i>'+pretty(x.weight)+'%</i></span><b>'+pretty(x.earned)+'</b><small> / '+pretty(x.weight)+'</small><div class="bar"><u style="width:'+Math.min(100,Math.max(0,hundred(x)||0))+'%"></u></div></div>').join('');
  const table=items.map(x=>'<tr><th>'+esc(x.name)+'</th><td>'+pretty(x.weight)+'%</td><td>'+pretty(x.earned)+' / '+pretty(x.weight)+'</td><td>'+asScore(hundred(x),x)+'</td><td>'+esc(x.rule||'—')+'</td></tr>').join('');
  const opened=$('criteria')?.open&&$('criteria')?.dataset.key===c.key;
  const totals=items.filter(r=>['work','test'].includes(r.key)).map(x=>x.name+'百分制 '+asScore(hundred(x),x)).join('　·　');
  $('gradePanel').innerHTML='<div class="gradeTop"><div class="total"><span>当前得分</span><strong>'+pretty(g.total)+'</strong> / 100</div><div class="weights">'+cards+'</div></div>'+
    '<details id="criteria" data-key="'+esc(c.key)+'" '+(opened?'open':'')+'><summary>考核标准 <span>'+esc(totals)+'</span></summary><table><thead><tr><th>考核项</th><th>权重</th><th>计入总评</th><th>折算百分制</th><th>计分规则</th></tr></thead><tbody>'+table+'</tbody></table><p>按学习通的分项得分除以权重折算，结果可能受平台取整影响。未批阅或未完成的任务可能尚未计分。</p></details>'+
    (c.gradesWarn?'<p class="oldGrade">'+esc(c.gradesNote)+'</p>':'');
}
function examCell(c,r){
  const value=examEstimate(c,r);
  return value==null?esc(score(r)):'<span class="estimated" title="按考试计入总评的分数和权重折算">约 '+pretty(value)+' 分<small>按权重估算</small></span>';
}
function estimateNote(c,r){
  const value=examEstimate(c,r);
  if(value==null)return '';
  const x=c.grades.items.find(item=>item.key==='test');
  return '<p class="estimateNote">考试计入总评 '+pretty(x.earned)+' 分，权重 '+pretty(x.weight)+'%。仅有这一场已完成考试，估算成绩为 '+pretty(x.earned)+' ÷ '+pretty(x.weight)+'% ≈ '+pretty(value)+' 分。实际成绩以学习通公布为准。</p>';
}

async function pages(kind,first){
  const visited=new Set(),rows=[],seen=new Set();
  let next=first,total=null,partial=false,empty=false,peerCount=0;
  while(next) {
    if(visited.has(next)||visited.size>=50){partial=true;break}
    visited.add(next);
    const p=await read(kind,next);
    peerCount+=p.peerCount||0;
    if(p.total!=null)total=p.total;
    empty=empty||p.empty;
    for(const row of p.rows){
      const key=row.key||row.id||row.url;
      if(key&&seen.has(key))continue;
      if(key)seen.add(key);rows.push(row);
    }
    next=p.next;
    if(p.more&&!next)partial=true;
    if(next&&new URL(next).pathname!==new URL(first).pathname){partial=true;break}
    if(next)await sleep(400);
  }
  if(total!=null&&rows.length!==total)partial=true;
  return {rows,total,partial,empty,peerCount};
}


let syncing=false,syncStop=false,abortReason='',lastProgress=0,saveTimer=0,reportCache=false;
const modules=['grades','works','exams','talks','files','chapters'];
const menuKeys={works:'作业',exams:'考试',talks:'任务',files:'资料',chapters:'章节'};
const moduleNames={...labels,grades:'考核标准'};
const stopCycle=e=>/平台要求验证|请先登录|已停止|平台限制访问|HTTP 429/.test(e.message);
function progress(text,sub,n,max){
  $('progress').hidden=false;
  $('state').textContent=text;
  $('phase').textContent=sub;$('phase').title=sub;
  $('meter').max=max||1;$('meter').value=n;
}
function queueSave(){
  if(saveTimer)return;
  saveTimer=setTimeout(()=>{saveTimer=0;rememberView()},12000);
}
function repaint(c,t){
  if(course!==c)return;
  if(tab===t||t==='grades'){
    const old=[...selected];
    if(old.length&&tab===t){
      const identity=x=>[x.id,x.name,x.path,x.type].join('\t');
      const keys=new Set(old.map(identity));
      selected=new Set((c[t]||[]).filter(x=>keys.has(identity(x))));
    }
    render();
  }
}
function updateTime(){
  const term=activeTerm(),current=scopeStatus(term);
  $('sync').textContent=current.active?'同步中…':current.resume?'↻ 继续本学期':'↻ 同步本学期';
  $('sync').title='只同步 '+term+' 的课程';
  $('updated').textContent=!signed?(courses.length?'离线 · 显示本机记录':'尚未登录'):syncing?scope+' · 同步中':
    current.resume?term+' · 同步未完成':current.time?term+' · '+new Date(current.time).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})+' 已同步':term+' · 每 5 分钟检查';
  termControls();
}
function moduleStatus(c,t,msg,warn){
  c[t+'Note']=msg||'';c[t+'Warn']=!!warn;
}
async function loadData(c,t,automatic,context){
  check();
  const get={works:fetchWorks,exams:fetchExams,talks:fetchTalks,chapters:fetchChapters,files:fetchFiles,grades:fetchGrades};
  if(automatic&&checkpoint&&c[t+'Done']===checkpoint)return;
  const draft={...c,context,owner:c};
  c.loading=t;repaint(c,t);
  try{
    if(context&&menuKeys[t]&&!context.nav?.[menuKeys[t]]&&!(t==='works'&&context.enc)){
      if(automatic)c[t+'Done']=checkpoint;
      moduleStatus(c,t,'本课程未开放'+moduleNames[t]+'。',true);
      return;
    }
    const warning=await get[t](draft,automatic);
    check();
    if(t==='works')Object.assign(c,{peer:draft.peer,total:draft.total,partial:draft.partial});
    c[t]=draft[t];
    c[t+'At']=Date.now();
    if(automatic)c[t+'Done']=checkpoint;
    moduleStatus(c,t,warning,!!warning);
  }catch(e){
    if(stopCycle(e))throw e;
    const denied=/访问权限|未开放/.test(e.message);
    if(automatic&&denied)c[t+'Done']=checkpoint;
    if(t==='grades'&&denied)c.grades={items:[],total:null,unavailable:true};
    const message=denied?(t==='grades'?'成绩未开放':'暂时无法访问该栏目'):e.message;
    moduleStatus(c,t,message+(c[t+'At']&&!denied?' · 显示上次结果':''),true);
  }finally{
    delete c.loading;repaint(c,t);queueSave();
  }
}
async function sync(term=activeTerm()){
  if(syncing||busy)return;
  useScope(term);
  syncing=true;syncStop=false;abortReason='';reportCache=false;paused=false;cancel=false;
  verificationUrl='';$('blocked').hidden=true;
  if(!checkpoint)checkpoint=Date.now();
  controls();updateTime();
  progress('正在同步',term+' · 读取课程目录',0,1);
  try{
    const {fid}=await read('base',portal);
    const list=await pages('courses',url(school+'visit/courselistdata',{courseType:1,courseFid:fid,courseTeacherid:0,courseOrderBy:0}));
    if(!list.rows.length)list.rows=(await pages('courses',url('https://mooc2-ans.chaoxing.com/visit/courses/list',{v:Date.now(),rss:1,start:0,size:500}))).rows;
    if(!list.rows.length)throw Error('未能读取课程列表，保留上次结果。');
    await rpc('remember').catch(()=>{});
    let terms=[];
    try{terms=await read('terms','https://mooc1-api.chaoxing.com/mycourse/backclazzdata?view=json&rss=1')}catch(e){if(stopCycle(e))throw e}
    const old=new Map(courses.map(c=>[c.key,c]));
    courses=list.rows.map(r=>{
      const c=Object.assign(old.get(r.key)||{},r);
      const term=semester(terms.find(t=>t.bid===r.bid));
      if(term)c.term=term;
      return c;
    });
    // The roster includes every semester. Only this exact group may enter the content queue.
    const ordered=courses.filter(c=>schoolYear(c)===term);
    if(!courses.includes(course)){
      course=ordered[0]||courses[0];tab='works';selected.clear();
    }
    if(ordered.includes(course))ordered.unshift(ordered.splice(ordered.indexOf(course),1)[0]);
    loginState(true);header();nav();render();if(!busy)note();
    const count=ordered.length;
    if(!count){checkpoint=0;note('未找到 '+term+' 的课程。其他学期可在左侧手动同步。');return}
    const contexts=new Map();
    let finished=0;
    async function phase(label,fn){
      const todo=ordered.slice();
      let complete=0;
      async function worker(){
        while(todo.length&&!syncStop){
          const c=todo.shift();
          try{
            await fn(c);
            complete++;finished++;
            progress(label+' '+complete+' / '+count,c.name,finished,count*3);
          }catch(e){
            if(stopCycle(e)){
              if(!abortReason)abortReason=e.message;
              syncStop=true;
            }else{
              c.syncIssue=e.message;complete++;finished++;
            }
          }
          await sleep(180);
        }
      }
      progress(label+' 0 / '+count,'共 '+count+' 门课',finished,count*3);
      await Promise.all([worker(),worker()]);
      check();
    }
    await phase('考核标准',async c=>{
      delete c.syncIssue;
      await loadData(c,'grades',true);
    });
    await phase('任务与资料',async c=>{
      if(modules.slice(1).every(t=>c[t+'Done']===checkpoint))return;
      let p;
      try{p=await read('course',c.url)}
      catch(e){
        if(stopCycle(e))throw e;
        for(const t of modules.slice(1))moduleStatus(c,t,e.message,true);
        if(course===c)render();return;
      }
      contexts.set(c,p);
      for(const t of ['files','exams','talks','works']){
        check();
        await loadData(c,t,true,p);
      }
    });
    await phase('章节资料',async c=>{
      const p=contexts.get(c);
      if(p)await loadData(c,'chapters',true,p);
    });
    checkpoint=0;lastSync=Date.now();
    if(!busy&&!reportCache)note(term===activeTerm()?'':term+' 的 '+count+' 门课程已完成同步。');
  }catch(e){
    const message=abortReason||e.message;
    paused=!!verificationUrl||/已停止|限制访问/.test(message);
    if(/请先登录/.test(message)||!signed)loginState(false);
    if(!busy)note(message,true);
  }finally{
    syncing=false;syncStop=false;abortReason='';
    $('progress').hidden=true;updateTime();controls();
    clearTimeout(saveTimer);saveTimer=0;
    await rememberView();
    if(course)render();
    if(refreshAfterLogin&&!busy){refreshAfterLogin=false;setTimeout(()=>sync(),50)}else setTimeout(nextTerm,20);
  }
}
$('sync').onclick=()=>sync();
$('pause').onclick=()=>{manualQueue=[];syncStop=true;$('pause').disabled=true;$('state').textContent='正在停止…'};
function selectCourse(c){
  if(busy)return;
  course=c;header();nav();switchTab('works');document.querySelector('main').scrollTop=0;
}
function switchTab(t){
  if(busy)return;
  tab=t;if(t==='works')workFiles.delete(course);selected.clear();$('search').value='';$('status').selectedIndex=0;
  render();note();queueSave();
}
for(const t of Object.keys(labels))$(t).onclick=()=>switchTab(t);
$('original').onclick=()=>openPage(course.url);
$('refresh').onclick=()=>signed?refresh():openPage();
function refresh(){
  if(!course||busy||syncing)return;
  selected.clear();
  const c=course,t=tab;
  return run(async()=>{
    note('正在更新'+labels[t]+'…');
    const p=c.context||await read('course',c.url);
    await loadData(c,'grades',false);
    await loadData(c,t,false,p);
    note();await rememberView();
  });
}

async function fetchWorks(c,automatic){
  const p=c.context||await read('course',c.url);
  if(!p.enc&&!p.work?.includes('enc='))throw Error('课程页未提供作业入口。');
  const args={courseId:c.cid,classId:c.bid,cpi:c.cpi,ut:'s',openc:p.openc,enc:p.enc,stuenc:p.stuenc,isdisplaytable:2,t:Date.now()};
  const endpoint=p.work&&/\/work\/list/.test(p.work)?p.work:'https://mooc1.chaoxing.com/mooc2/work/list';
  const list=await pages('works',url(endpoint,args));
  if(!list.rows.length&&!list.empty&&!list.peerCount)throw Error('未识别到作业清单，请打开课程原页核对。');
  const prev=new Map((c.works||[]).filter(r=>r.id).map(r=>[r.id,r]));
  c.works=list.rows;c.total=list.total;c.partial=list.partial;
  let failed=0;c.peer=list.peerCount;
  for(const row of c.works){
    const old=prev.get(row.id);
    if(old&&old.status===row.status){
      if(old.score!=null)row.score=old.score;
      for(const k of ['full','questions','start','published','due','points','count','images','checked'])if(old[k]!=null&&!row[k])row[k]=old[k];
    }
  }
  for(const [i,row] of c.works.entries()){
    check();
    if(!row.url||/未开始/.test(row.status)){row.issue=row.url?'作业尚未开放。':'列表没有提供详情链接。';continue}
    if(!/\/work\/(?:task|view|detail)(?:\?|\/|$)/i.test(row.url)){row.issue='请从原页查看详情。';failed++;continue}
    if(automatic&&row.score!=null&&row.questions?.length&&(!row.questions.some(x=>x.includes('⟦图'))||row.images?.length)&&Date.now()-row.checked<1800000)continue;
    if(automatic&&row.checked&&Date.now()-row.checked<280000&&(!row.questions?.some(x=>x.includes('⟦图'))||row.images?.length))continue;
    if(!syncing&&tab==='works')note('正在补充题目和成绩　'+(i+1)+' / '+c.works.length);
    await sleep(380);
    try{
      const detail=await read('detail',row.url);
      mergeDetail(row,detail);row.checked=Date.now();
      if(row.questions?.length&&!exportable(row,'works'))row.issue='未读到完整原题，已保留作业记录。';
      if(!row.questions?.length&&row.score==null&&!row.due&&!row.count){row.issue='原页未显示可识别的详情。';failed++}
    }catch(e){if(halt(e))throw e;row.issue=e.message;failed++}

  }
  return [list.partial?'共读到 '+c.works.length+' 份，平台总数为 '+(list.total??'未知')+'，请核对。':'',failed?failed+' 份作业未读到详情。':''].filter(Boolean).join(' ');
}
async function fetchExams(c,automatic){
  const p=c.context||await read('course',c.url);
  if(!p.nav.考试)throw Error('该课程未显示考试入口。');
  const address=url(p.nav.考试,{courseid:c.cid,clazzid:c.bid,cpi:c.cpi,ut:'s',t:Date.now(),enc:p.examEnc,openc:p.openc});
  const a=await pages('exams',address);
  if(!a.rows.length&&!a.empty)throw Error('页面未显示可识别的考试，请核对课程原页。');
  const previous=new Map((c.exams||[]).map(r=>[r.id,r]));
  c.exams=a.rows.map(r=>({...r,url:r.review||address}));
  for(const row of c.exams){
    check();if(!row.review)continue;
    try{
      await sleep(320);
      const result=await read('paper',row.review);
      if(result.score!=null)row.score=result.score;
      if(result.submitted)row.submittedAt=result.submitted;
      if(result.issue){row.issue=result.issue;continue}
      let detail=result;
      if(result.paper){
        row.url=result.paper;
        const old=previous.get(row.id);
        if(automatic&&old?.paperVerified&&old.score===row.score&&Date.now()-old.paperChecked<1800000){
          mergeDetail(row,old);row.paperChecked=old.paperChecked;row.paperVerified=true;continue;
        }
        await sleep(320);detail=await read('paper',result.paper);
      }
      if(detail.issue){row.issue=detail.issue;continue}
      if(!detail.questions?.length){row.issue='未读到原题，仅显示考试记录';continue}
      mergeDetail(row,detail);
      if(result.score!=null)row.score=result.score;
      row.paperVerified=!detail.count||+detail.count===detail.questions.length;
      row.paperChecked=Date.now();
      if(!exportable(row,'exams'))row.issue='试题未读完整，暂不导出';
    }catch(e){
      if(/验证|请先登录|已停止|限制访问/.test(e.message))throw e;
      row.issue='无法读取试卷，请在原页核对。';
    }
  }
  return a.partial?'考试列表可能未读全。':'';
}

async function readDiscussion(c,p,row){
  if(!/^\d+$/.test(row.id)||![5,50].includes(row.type))return;
  const info=await read('topicInfo',url('https://mobilelearn.chaoxing.com/v2/apis/discuss/getTopicDiscussInfo',{activeId:row.id}));
  if(!info?.uuid||String(info.activeId)!==row.id)return;
  const {uuid,activeId,startTime,timeLong,activeStatus}=info;
  const domain='https://groupweb.chaoxing.com',root=domain+'/course/topicDiscuss/';
  row.url=url(root+'info',{uuid,activeId,startTime,timeLong,activeStatus,courseId:c.cid});
  const text=await read('topicText',root+encodeURIComponent(uuid)+'/getTopic');
  const thread=text.bbsid||info.bbsid;
  if(text.prompt)row.prompt=text.prompt;
  if(text.title&&!/^(主题讨论|讨论|课堂讨论)$/.test(text.title))row.name=text.title;
  else if(row.prompt)row.name=row.prompt.slice(0,64)+(row.prompt.length>64?'…':'');
  if(text.own!=null){row.status=text.own>0?'已回复':'未回复';return}
  if(row.status!=='待核实')return;
  if(text.total===0){row.status='未回复';return}
  if(!thread||!p.extra.userId)return;
  const kind='replyPage:'+p.extra.userId;
  const path=root+encodeURIComponent(thread)+'/'+encodeURIComponent(uuid)+'/getReplyList';
  const seen=new Set();let cursor='null',count=0,ambiguous=false;
  while(!seen.has(cursor)&&seen.size<80){
    seen.add(cursor);
    if(!syncing)await sleep(240);
    const reply=await read(kind,path+'?order=1&kw=&lastValue='+encodeURIComponent(cursor));
    if(!reply.ok)return;
    if(reply.own){row.status='已回复';return}
    count+=reply.count;ambiguous=ambiguous||reply.ambiguous;
    if(reply.last){
      if(text.total==null||count<text.total){
        const top=await read(kind,url(domain+'/pc/invitation/getTopReplyList',{bbsid:thread,uuid,order:1})+'&kw=');
        if(!top.ok)return;
        if(top.own){row.status='已回复';return}
        count+=top.count;ambiguous=ambiguous||top.ambiguous;
      }
      if(!ambiguous&&text.total!=null&&count>=text.total)row.status='未回复';
      return;
    }
    if(reply.next==null||!reply.count)return;
    cursor=String(reply.next);
  }
}
async function fetchTalks(c){
  const p=c.context||await read('course',c.url);
  if(!p.nav.任务)throw Error('该课程未显示任务入口。');
  const taskUrl=url(p.nav.任务,{courseid:c.cid,clazzid:c.bid,cpi:c.cpi,ut:'s',fid:p.fid,t:p.extra.t,stuenc:p.stuenc,userId:p.extra.userId,enc2:p.extra.enc2});
  const address=url(new URL('/v2/apis/active/student/activelist',taskUrl).href,{courseId:c.cid,classId:c.bid,fid:p.fid,showNotStartedActive:1});
  const list=await read('talks',address);
  const old=new Map((c.talks||[]).filter(r=>r.id).map(r=>[r.id,r]));
  for(const row of list){
    check();row.url=taskUrl;
    try{await readDiscussion(c,p,row)}catch(e){if(stopCycle(e))throw e}
    const last=old.get(row.id);
    if(row.status==='待核实'&&last?.status==='已回复'){row.status='已回复';row.issue='上次已确认，本轮未能复核'}
  }
  c.talks=list.sort((a,b)=>talkGroup(a)-talkGroup(b));
}
function talkGroup(r){return r.status==='未回复'?1:r.status==='已回复'?2:3}
const isVideo=r=>/\.(mp4|webm|avi|mkv|mov|wmv|flv|m4v|mpg|mpeg|ts|m3u8)$/i.test(r.name)||/^(video|mp4|mov|flv|avi|wmv|mkv)$/i.test(r.type);
async function fetchChapters(c){
  const p=c.context||await read('course',c.url);
  if(!p.nav.章节)throw Error('该课程未显示章节入口。');
  const cat=await read('chapters',url(p.nav.章节,{courseid:c.cid,clazzid:c.bid,cpi:c.cpi,ut:'s',enc:p.stuenc,openc:p.openc,fromMiddle:1,t:Date.now()}));
  if(!cat.rows?.length){if(cat.empty){c.chapters=[];return}throw Error('未识别到开放的小节，请核对课程原页。')}
  const results=[],objects=new Map();let failures=0;
  const cursor=c.owner?.chapterCursor;
  const signature=cat.rows.map(k=>k.id).join(',');
  const resume=syncing&&cursor?.run===checkpoint&&cursor.signature===signature;
  if(resume)for(const item of cursor.results){
    const copy={...item};results.push(copy);if(copy.object||copy.download)objects.set(copy.object||copy.download,copy);
  }
  if(syncing&&c.owner)c.owner.chapterCursor={run:checkpoint,signature,results,n:resume?cursor.n:0};
  for(const [n,k] of cat.rows.entries()){
    if(resume&&n<cursor.n)continue;
    check();if(syncing){$('phase').textContent=c.name+' · '+(n+1)+' / '+cat.rows.length+' 节'}else note('章节资料　'+(n+1)+' / '+cat.rows.length+'　'+k.name);
    let origin=url('https://mooc1.chaoxing.com/mycourse/studentstudy',{chapterId:k.id,courseId:c.cid,clazzid:c.bid,cpi:c.cpi,enc:cat.enc,mooc2:1,hidetype:0,fanyaVersion:0});
    const path=[k.unit,k.name].filter(Boolean).join(' / ');
    try{
      await sleep(100);
      const sections=await read('sections',url('https://mooc1.chaoxing.com/mooc-ans/mycourse/studentstudyAjax',{courseId:c.cid,clazzid:c.bid,chapterId:k.id,cpi:c.cpi,mooc2:1,microTopicId:0,editorPreview:0,isPreviewVideo:false,cardIndex:0}));
      if(!sections.known){failures++;continue}
      for(const v of sections.pages){
        await sleep(125);
        const card=await read('card',v.url);
        for(const r of card.files){
          if(isVideo(r))continue;
          let key=r.object||r.download;
          if(objects.has(key)){const old=objects.get(key);if(!old.path.includes(path))old.path+='、'+path;continue}
          const item={...r,path,origin,card:v.url};objects.set(key,item);results.push(item);
        }
        if(card.images.length||card.parts.join('').length>=10){
          results.push({name:k.name+' · '+(v.title||card.title||'讲义')+'.pdf',type:'图文 PDF',path,origin,parts:card.parts,images:card.images,card:v.url});
        }
      }
      if(syncing&&c.owner){
        c.owner.chapterCursor.n=n+1;
        if((n+1)%8===0)queueSave();
      }
    }catch(e){if(halt(e))throw e;failures++}
  }
  if(failures===cat.rows.length&&!results.length)throw Error('章节页暂时无法读取，已保留原记录。');
  c.chapters=results;
  if(c.owner)delete c.owner.chapterCursor;
  return failures?failures+' 个小节可能不完整。':'';
}
async function fetchFiles(c) {
  const queue=[{path:'',id:'',enc:''}],seen=new Set(),files=[];
  let incomplete=0;
  while(queue.length){
    check();const f=queue.shift();
    if(seen.has(f.id))continue;
    if(seen.size>=120){incomplete+=queue.length+1;break}
    seen.add(f.id);if(!syncing)note('正在读取资料目录　'+(f.path||'全部资料'));
    if(f.id)await sleep(500);
    const folderUrl=url(school+'coursedata/stu-datalist',{courseid:c.cid,clazzid:c.bid,cpi:c.cpi,ut:'s',dataId:f.id,enc:f.enc});
    let result;
    try{
      result=await pages('files',folderUrl);
      if(!result.rows.length&&!result.empty)throw Error('没有识别到资料列表，请打开课程原页查看。');
    }catch(e){if(!f.id||halt(e))throw e;incomplete++;continue}
    if(result.partial)incomplete++;
    for(const item of result.rows){
      if(item.folder)queue.push({...item,path:f.path+item.name+' / '});
      else {
        const download=item.unavailable?'':item.download||(/^\d+$/.test(item.id)&&!/link|url|web/i.test(item.type)?
          url('https://mooc1.chaoxing.com/coursedata/downloadData',{dataId:item.id,classId:c.bid,courseId:c.cid,cpi:c.cpi,ut:'s'}):'');
        if(!isVideo(item))files.push({name:item.name,path:f.path.replace(/ \/ $/,'')||'根目录',type:item.type,folderUrl,download});
      }
    }
    c.files=files;
  }
  return incomplete?incomplete+' 个目录可能未读全，请核对课程原页。':'';
}
function group(r) {
  if(r.score!=null)return 3;
  if(r.status==='已回复')return 3;
  if(r.status==='未回复')return 1;
  if(/未交|未提交|未完成|待完成|未做|待提交|未作答|进行中|待做|待作答|打回|退回|重做/.test(r.status))return 1;
  if(/已交|已提交|已完成|已批阅|待批阅|待评分|已作答|待评阅/.test(r.status))return 2;
  return 4;
}
function score(r){return r.score==null?'—':r.score+(r.full!=null?' / '+r.full:' 分')}
function tag(r){return '<span class="tag t'+group(r)+'">'+esc(r.status||(r.score!=null?'已评分':'状态未知'))+'</span>'}
function mergeDetail(row,detail) {
  for(const key of ['score','full','published','start','due','count','questions','images','points']){
    const v=detail[key];
    if(v==null||v===''||(key==='questions'&&(!Array.isArray(v)||!v.length)))continue;
    if((key==='score'||key==='full')&&!Number.isFinite(v))continue;
    row[key]=v;
  }
  if(row.questions?.length||row.score!=null)delete row.issue;
}
function stats(rows){
  const valid=rows.filter(r=>r.score!=null&&r.full>0);
  const sum=k=>valid.reduce((s,r)=>s+r[k],0);
  return {n:rows.length,todo:rows.filter(r=>group(r)===1).length,scored:rows.filter(r=>r.score!=null).length,
    valid:valid.length,rate:valid.length?Number((100*sum('score')/sum('full')).toFixed(3))+'%':'—'};
}

function rich(text,r){
  return esc(text).replace(/⟦图(\d+)⟧/g,(_,num)=>{
    const im=r.images?.[num-1];return im?.src?'<img class="'+(im.formula?'formula':'figure')+'" src="'+esc(im.src)+'" alt="[图片未加载]">':'[图片待同步]';
  });
}
function bodyOf(r,t){
  const terms=t==='works'?[['发布',r.published],['开始',r.start],['截止',r.due],['得分',score(r)]]:
    t==='talks'?[['类型',r.kind],['活动状态',r.phase],['开始',r.start],['截止',r.due]]:
    t==='exams'?[['开始时间',r.start],['截止时间',r.due],['提交时间',r.submittedAt],['成绩',examEstimate(course,r)==null?score(r):'约 '+pretty(examEstimate(course,r))+' 分（按权重估算）']]:[['位置',r.path]];
  const items=r.parts||(exportable(r,t)?r.questions:[])||[];
  return '<p class="facts">'+terms.map(([k,v])=>esc(k)+'　'+esc(v||'—')).join('　 ·　')+'</p>'+
    (t==='talks'&&r.prompt&&r.name!==r.prompt?'<article>'+esc(r.prompt)+'</article>':'')+
    (items.length?items.map((q,i)=>'<article>'+(r.parts?'':'<b>'+(i+1)+'. </b>')+rich(q,r)+(r.points?.[i]?'<span class="articlePoint">本题得分　'+esc(r.points[i])+'</span>':'')+'</article>').join(''):
    (t==='works'||t==='exams'?'<p>'+esc(r.issue||'未读到题目，请打开原页查看。')+'</p>':''));
}
function printable(rows,t){
  if(t==='works'){
    const items=rows.filter(r=>exportable(r,t)).slice().reverse();
    return '<style>body{font:11.5pt/1.75 "Microsoft YaHei",sans-serif;color:#17223d;margin:0}h1{font-size:17pt;margin:0 0 12px;padding:0 0 8px;border-bottom:2px solid #3b56b8;break-after:avoid}section+section{break-before:page}article{overflow-wrap:anywhere;white-space:pre-wrap;padding:11px 0;break-inside:avoid}article+article{border-top:1px solid #e4e9f2}img{max-width:100%;max-height:215mm;vertical-align:middle}.formula{max-height:13mm}.figure{margin:4px 0}</style>'+
      items.map(r=>'<section><h1>'+esc(r.name)+'</h1>'+r.questions.map((q,i)=>{
        const text=q.replace(/^([（(][^()（）\n]{1,12}?题)[,，]\s*\d+(?:\.\d+)?\s*分([)）])/,'$1$2')
          .replace(/^((?:[A-Za-z]+\d[\w-]*\s*)?)[（(]\s*(?:本题\s*)?\d+(?:\.\d+)?\s*分\s*[)）]\s*/,'$1')
          .replace(/^true\.\s*(?=对|正确)/gm,'A. ').replace(/^false\.\s*(?=错|错误)/gm,'B. ')
          .replace(/^([A-H])\.\s*\1$/gm,'$1');
        return '<article><b>'+(i+1)+'. </b>'+rich(text,r)+'</article>';
      }).join('')+'</section>').join('');
  }
  return '<style>body{font:11pt/1.75 "Microsoft YaHei",sans-serif;color:#17223d;margin:0}header{border-bottom:2px solid #3b56b8;padding-bottom:8px;color:#344ba6}h1{font-size:18pt;margin:14px 0 6px;break-after:avoid}section+section{break-before:page}section{overflow-wrap:anywhere}.facts{font-size:9.5pt;color:#455570}article{border-top:1px solid #e0e5f0;padding:12px 0;white-space:pre-wrap;break-inside:avoid}img{max-width:100%;max-height:220mm;vertical-align:middle}.formula{max-height:13mm}.figure{margin:4px 0}span{color:#3855ca;display:block;font-size:9pt}</style>'+
    rows.map(r=>'<section><header>'+esc(course.name)+'　/　'+esc(schoolYear(course))+'　/　'+labels[t]+'</header><h1>'+esc(r.name)+'</h1>'+esc(r.status)+bodyOf(r,t)+'</section>').join('');
}
async function saveRows(rows,t){
  if(t==='talks')return;
  if(t==='works')rows=(course.works||[]).filter(r=>exportable(r,t));
  if(t==='exams')rows=rows.filter(r=>exportable(r,t));
  if((t==='exams'||t==='works')&&!rows.some(r=>exportable(r,t))){note('没有可导出的原题。');return}
  if(busy||!rows.length)return;
  if($('detail').open)$('detail').close();
  await run(async()=>{
    const meta={course:course.name+'_'+schoolYear(course),kind:labels[t]};
    if(t==='works'&&await rpc('workExports',workbookMeta(course))){
      workFiles.set(course,true);note('这门课的作业合集已导出。');return;
    }
    const pdf=(list,name)=>rpc('pdf',{...meta,name,body:printable(list,t),requireImages:t==='exams'||t==='works'});
    if(!resources(t)){
      note('正在排版并加载题目图片…');
      const missing=rows.reduce((n,r)=>n+(r.images?.length?0:(r.questions||[]).join('').match(/⟦图/g)?.length||0),0);
      let result=await pdf(rows,t==='works'?workbookMeta(course).name:rows.length===1?rows[0].name+'.pdf':course.name+' · '+labels[t]+'.pdf');
      if(t==='works')workFiles.set(course,true);
      const absent=+result.missing+missing;
      note('已保存到 '+result.path+(absent?'。有 '+absent+' 张图片未能加载。':''),absent>0);return;
    }
    let done=0,errors=[],incomplete=0;
    for(const [i,r] of rows.entries()){
      if(cancel)throw Error('已停止导出。');note('正在保存 '+(i+1)+' / '+rows.length+'　'+r.name);
      try{
        let result;
        if(r.parts){
          if(!r.images&&r.parts.some(s=>s.includes('⟦图')))throw Error('图片尚未同步，请先更新章节。');
          result=await pdf([r],r.name);
        }else{
          let addr=r.download,alt='';
          if(r.object){
            const access=await rpc('read',{kind:'asset',url:r.card});
            const file=access.items.find(x=>x.id===r.object);
            addr=file?.download;alt=file?.pdf;
          }
          const download=(src,name)=>rpc('download',{...meta,url:src.replace(/^http:/i,'https:'),name,body:r.card||r.folderUrl});
          if(addr){
            try{result=await download(addr,r.name)}
            catch(e){if(!alt||alt===addr)throw e}
          }
          if(!result&&alt){result=await download(alt,r.name.replace(/\.[^.]+$/,'')+'.pdf');r.fallback=true}
          if(!result)throw Error('未获得文件链接，请先更新或打开原页。');
        }
        r.saved=result.path;r.problem='';if(+result.missing)incomplete++;done++;
      }catch(e){if(halt(e))throw e;r.problem=e.message;errors.push(r.name)}
      render();
    }
    note('已保存 '+done+' 份到桌面「课簿导出」。'+(errors.length?errors.length+' 份未保存，原因见文件名下方。':'')+(incomplete?incomplete+' 份 PDF 有图片未加载。':''),!!errors.length||!!incomplete);
  });
}
function render(){
  if(!course)return;
  if(!$('status').options.length||$('status').dataset.t!==tab){
    $('status').dataset.t=tab;
    $('status').innerHTML=(tab==='talks'?['全部回复状态','未回复','已回复','待核实']:['全部状态','待完成','已提交','已评分','其他']).map(s=>'<option>'+s+'</option>').join('');
  }
  const c=course,t=tab,res=resources(t),s=stats(c.works||[]),rows=c[t]||[],g=$('status').selectedIndex;
  const info=t==='works'?[['作业总数',c.partial?s.n+' / '+(c.total??'?'):s.n],['待完成',s.todo],['已公布分数',s.scored],['已评分作业得分率',s.rate]]:
    res?[['资料数',rows.length],['PDF',rows.filter(r=>/\.pdf$/i.test(r.name)).length],['演示文稿',rows.filter(r=>/\.pptx?$/i.test(r.name)).length],['本次已保存',rows.filter(r=>r.saved).length]]:
    t==='talks'?[['讨论任务',rows.length],['未回复',rows.filter(r=>talkGroup(r)===1).length],['已回复',rows.filter(r=>talkGroup(r)===2).length],['待核实',rows.filter(r=>talkGroup(r)===3).length]]:
    [['考试总数',rows.length],['可导出试卷',rows.filter(r=>exportable(r,t)).length],['进行中',rows.filter(r=>/进行中/.test(r.status)).length],['已完成',rows.filter(r=>/已完成|已提交|已批阅/.test(r.status)).length]];
  gradePanel(c);
  const inScope=syncing&&schoolYear(c)===scope;
  const historical=schoolYear(c)!==activeTerm();
  const statusNote=c.loading===t?'正在更新'+labels[t]+'…':c[t+'Note']||(!c[t]&&historical&&!inScope?'本学期以外的课程仅手动更新，点击左侧学期旁的「同步」即可读取。':'');
  $('moduleInfo').textContent=statusNote;$('moduleInfo').hidden=!statusNote;
  $('cards').innerHTML=info.map(([k,v])=>'<div class="card">'+k+'<strong>'+(c[t]?v:'—')+'</strong></div>').join('');
  $('refresh').textContent='更新'+labels[t];
  for(const k of Object.keys(labels))$(k).className=k===t?'active':'';
  $('status').hidden=res||t==='exams';$('search').placeholder=res?'搜索文件名或章节':'搜索'+labels[t]+(t==='works'?'或题目':'');
  const kw=$('search').value.trim().toLowerCase();
  shown=rows.filter(r=>(!g||res||t==='exams'||(t==='talks'?talkGroup(r):group(r))===g)&&[r.name,r.status,r.phase,r.prompt,r.path,...(r.questions||[])].join(' ').toLowerCase().includes(kw));
  $('hits').textContent='显示 '+shown.length+' / '+(c[t]?.length??'—');
  const pickable=t==='works'?[]:shown.filter(r=>exportable(r,t));
  $('table').classList.toggle('noExport',!pickable.length);
  const heads=res?['文件名','位置','类型','']:t==='talks'?['讨论任务','我的回复','截止时间','活动状态','']:[labels[t]+'名称','状态','截止时间','得分',''];
  $('table').innerHTML=!shown.length?'<div class="empty">'+(!c[t]?(inScope?'正在同步 '+esc(scope)+'，完成后会自动显示。':busy?'正在读取…':'尚未读到数据。'):rows.length?'没有匹配的记录。':'当前没有'+labels[t]+'记录。')+'</div>':
    '<table><thead><tr><th>'+(pickable.length?'<input id="all" type="checkbox" aria-label="选择当前结果" '+(pickable.every(r=>selected.has(r))?'checked':'')+'>':'')+'</th>'+heads.map(k=>'<th>'+k+'</th>').join('')+'</tr></thead><tbody>'+
    shown.map((r,i)=>'<tr tabindex="0" data-row="'+i+'"><td>'+(t!=='works'&&exportable(r,t)?'<input type="checkbox" aria-label="选择此项" '+(selected.has(r)?'checked':'')+'>':'')+'</td><td>'+esc(r.name)+'<small>'+esc(r.problem||(r.saved?(r.fallback?'已保存 PDF':'已保存'):'')||r.issue||(t==='exams'&&r.paperVerified?r.questions.length+' 道原题':''))+'</small></td>'+
      (res?'<td>'+esc(r.path)+'</td><td>'+esc(r.type)+'</td>':'<td>'+tag(r)+'</td><td>'+esc(r.due||'—')+'</td><td>'+(t==='exams'?examCell(c,r):esc(t==='talks'?r.phase:score(r)))+'</td>')+
      '<td>'+(t!=='works'&&exportable(r,t)?'<button class="flat rowSave" '+(busy?'disabled':'')+'>'+(res?'下载':'PDF')+'</button>':'')+'</td></tr>').join('')+'</tbody></table>';
  $('foot').textContent=t==='works'?'得分率按 '+s.valid+' 份已知得分与满分的作业计算。'+(c.peer?'已排除 '+c.peer+' 条给同学打分的互评任务。':'')+'合集按列表倒序收录可读取的原题，不含成绩、时间和作业清单。':
    t==='talks'?'「我的回复」按本人回复记录判断。讨论结束不影响回复状态，无法核实的记录标为「待核实」。':
    t==='exams'?'只有读到原题的试卷才能导出。点击考试可查看记录。':'勾选后下载所选文件。未勾选时下载当前栏目全部资料，保存在桌面「课簿导出」。视频已跳过。';
  controls();
}
$('search').oninput=$('status').onchange=render;
function show(r){
  const t=tab,src=r.url||r.origin||r.folderUrl||course.url;
  $('detailBody').innerHTML=(r.status?tag(r):'<div class="kicker">'+labels[t]+'</div>')+'<h2>'+esc(r.name)+'</h2><div class="line">'+(t!=='works'&&exportable(r,t)?'<button class="primary" id="single" '+(busy?'disabled':'')+'>'+(resources(t)?'保存到桌面':'导出 PDF')+'</button>':'')+'<button id="source" '+(!src?'disabled':'')+'>打开原页 ↗</button></div>'+(t==='exams'?estimateNote(course,r):'')+bodyOf(r,t);
  if($('single'))$('single').onclick=()=>saveRows([r],t);
  $('source').onclick=async()=>{
    if(t!=='works'||!r.url||r.url.includes('eval-list'))return openPage(src);
    try{
      const detail=await rpc('open',{url:r.url,kind:'detail'});
      if(!detail||!course?.works?.includes(r))return;
      if(!detail.questions?.length&&detail.score==null)throw Error('未识别到题目或得分。');
      mergeDetail(r,detail);render();await rememberView();
      if($('detail').open){$('detail').close();show(r)}
    }catch(e){note(e.message,true);$('detail').close()}
  };
  $('detail').showModal();
}
$('table').onclick=e=>{
  if(e.target.id==='all'){for(const r of shown.filter(x=>exportable(x,tab)))e.target.checked?selected.add(r):selected.delete(r);render();return}
  const tr=e.target.closest('[data-row]');if(!tr)return;const r=shown[+tr.dataset.row];
  if(e.target.closest('td')?.cellIndex===0){if(!exportable(r,tab))return;selected.has(r)?selected.delete(r):selected.add(r);render();return}
  if(e.target.closest('button'))return saveRows([r],tab);
  show(r);
};
$('table').onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='TR')e.target.click()};
$('close').onclick=()=>$('detail').close();
$('save').onclick=()=>saveRows(selected.size?[...selected]:course[tab],tab);
async function boot(){
  try{
    const cached=await rpc('cache');
    if(cached?.courses?.length){
      courses=cached.courses;
      for(const c of courses)if(c.works){
        c.works=c.works.filter(r=>!r.issue?.startsWith('这是互评入口'));
        for(const r of c.works)if(r.questions?.length&&!exportable(r,'works'))r.issue='未读到完整原题，已保留作业记录。';
      }
      // The previous version's unscoped checkpoint must never resume all semesters.
      scopes=cached.scopes||{};useScope(activeTerm());
      for(const c of courses)for(const r of c.talks||[]){
        if(!r.phase){
          r.phase=r.status?.includes('已结束')?'已结束':r.status?.includes('进行中')?'进行中':'—';
          r.status='待核实';delete r.info;
        }
      }
      $('blocked').hidden=!verificationUrl;
      course=courses.find(c=>c.key===cached.key)||courses[0];
      tab=labels[cached.tab]?cached.tab:'works';header();nav();render();
      $('courses').querySelector('.active')?.scrollIntoView({block:'nearest'});
      $('updated').textContent='已载入本机记录 · 正在同步';
    }
  }catch{}
  setInterval(()=>{
    const t=activeTerm();
    if(signed&&!busy&&!syncing&&!verificationUrl&&!(scope===t?paused:scopes[t]?.paused))sync(t)
  },300000);
  if(verificationUrl&&courses.length){loginState(true);controls();return}
  await sync();
}
boot();
