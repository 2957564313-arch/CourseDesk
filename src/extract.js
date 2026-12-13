function extract(kind) {
  const $=(s,el=document)=>el.querySelector(s), all=(s,el=document)=>[...el.querySelectorAll(s)];
  const norm=s=>(s||'').replace(/\s+/g,' ').trim();
  const txt=el=>norm(el?.innerText||el?.textContent);
  const field=k=>$('#'+k+',input[name="'+k+'"]')?.value||'';
  const visible=norm(document.body?.innerText);
  const unquote=s=>{try{return decodeURIComponent(s)}catch{return s}};
  function link(s) {
    if(!s)return '';
    if(/^(?:https?%3a|%2f)|%3f.+%3d/i.test(s)&&!s.includes('?')) s=unquote(s);
    try {
      let u=new URL(s.replace(/&amp;/g,'&'),location.href);
      if(!/^https?:$/.test(u.protocol)||!/(^|\.)chaoxing\.com$/i.test(u.hostname)||u.username||u.password||u.port)return '';
      u.protocol='https:'; return u.href;
    } catch {return ''}
  }
  if(/antispider|showverify/i.test(location.pathname)||/请输入验证码|访问过于频繁|请完成安全验证|操作频繁/.test(visible.slice(0,300)))
    return {error:'平台要求验证，请先在官网完成验证。'};
  if(/没有此页面访问权限|无权访问|暂无访问权限|您没有权限|你没有权限操作/.test(visible.slice(0,300)))
    return {error:'当前账号没有此页面的访问权限。'};
  if(/用户登录|超星学习通登录/.test(document.title)||/请先登录/.test(visible.slice(0,180)))
    return {error:'请先登录学习通，再读取课程。'};
  if(kind==='base') {
    const js=all('script:not([src])').map(x=>x.textContent).join('\n');
    return {fid:field('fid')||js.match(/(?:["']fid["']\s*:|\bfid\s*=)\s*["']?(\d+)/)?.[1]||''};
  }
  const pageLink=$('a[rel=next],a.next,.next a,a[title="下一页"]')||all('a').find(a=>txt(a)==='下一页');
  let next=pageLink&&!pageLink.closest('.disabled,[disabled],[aria-disabled=true]')&&pageLink.getAttribute('href')||'';
  const pagination={next:next&&!next.startsWith('#')?link(next):'',more:!!next};
  const scripts=all('script:not([src])').map(x=>x.textContent).join('\n');
  const pageInfo=scripts.match(/nowPage\s*:\s*['"]?(\d+)['"]?\s*,\s*pageNum\s*:\s*['"]?(\d+)/);
  if(pageInfo) {
    const u=new URL(location.href), n=+pageInfo[1], requested=+(u.searchParams.get('pageNum')||1);
    if(n!==requested)return {error:'平台没有返回请求的页码，请稍后再读。'};
    u.searchParams.set('pageNum',n+1);pagination.more=n<+pageInfo[2];pagination.next=pagination.more?u.href:'';
  }
  if(kind==='courses') {
    const out=new Map();
    for(const el of all('[href*="stucoursemiddle" i],[data-url*="stucoursemiddle" i],[onclick*="stucoursemiddle" i]')) {
      const raw=el.getAttribute('href')?.includes('stucoursemiddle')?el.getAttribute('href'):
        el.getAttribute('data-url')||el.getAttribute('onclick')?.match(/['"]([^'"]*stucoursemiddle[^'"]*)['"]/i)?.[1];
      let url=link(raw); if(!url)continue;
      let u=new URL(url),params=Object.fromEntries([...u.searchParams].map(([k,v])=>[k.toLowerCase(),v]));
      let {courseid:cid,clazzid:bid,cpi=''}=params;
      if(!cid||!bid)continue;
      const key=cid+'-'+bid+'-'+cpi;
      let box=el.closest('li,.course,.course-item,.courseItem,.course-list-item')||el.parentNode;
      let title=$('.course-name,.courseName,.course_name,[class*=course-name]',box)||$('span[title]',el);
      let name=norm(title?.title||txt(title)||el.title||txt(el));
      let teacher=txt($('p.line2.color3,p.overHidden2,.teacher',box));
      if(!out.has(key)||out.get(key).name.startsWith('课程 #'))out.set(key,{key,cid,bid,cpi,name:name||'课程 #'+cid,teacher,url});
    }
    return {rows:[...out.values()],...pagination};
  }
  if(kind==='course') {
    const menu=$('[data-url*="/work/list"],[title="作业"][data-url]');
    const nav=Object.fromEntries(all('[title][data-url]').map(x=>[x.title,link(x.dataset.url)]));
    return {work:link(menu?.getAttribute('data-url')),enc:field('workEnc'),openc:field('openc'),stuenc:field('enc'),nav,
      bbsid:field('bbsid'),examEnc:field('examEnc'),oldenc:field('oldenc'),app:field('courseApp'),bbs:field('bbsUrlSwitch'),fid:field('cfid'),
      extra:Object.fromEntries(['userId','enc2','t','learnSilverStartTime','learnSilverEndTime','showAIEnc','showAiAssistantTea'].map(k=>[k,field(k)]))};
  }
  const stamp='(?:\\d{4}[-/.年])?\\d{1,2}[-/.月]\\d{1,2}日?(?:\\s*\\d{1,2}:\\d{2}(?::\\d{2})?)?';
  function times(s) {
    const get=label=>s.match(new RegExp('(?:'+label+')\\s*[:：]?\\s*('+stamp+')'))?.[1]||'';
    const range=s.match(new RegExp('(?:作答时间|起止时间|作业时间|开放时间)\\s*[:：]?\\s*('+stamp+')\\s*(?:至|到|[-~～—])\\s*('+stamp+')'));
    return {published:get('发布时间|发布于|布置时间|发布'),start:range?.[1]||get('开始时间|开放时间'),due:range?.[2]||get('截止时间|结束时间|截止至|截止|提交期限')};
  }
  function marks(s) {
    let full=s.match(/满分\s*[:：]?\s*(\d+(?:\.\d+)?)/)?.[1];
    let score=s.match(/(?:智能分析|作业得分|我的得分|最终得分|实际得分|总得分|总评|成绩|得分)\s*[:：]?\s*(\d+(?:\.\d+)?)(?=\s*(?:分|\/|$|[^\d.]))/)?.[1];
    return {full:full==null?null:+full,score:score==null?null:+score};
  }
  if(kind==='grades'){
    // Read only the student's own row. The adjacent AveragePoint row is the class average.
    const cells=label=>{
      const start=new RegExp('["\\x27]username["\\x27]\\s*:\\s*I18N\\.'+label+'\\b([^}]+)').exec(scripts);
      if(!start)return null;
      const out={};
      for(const m of start[1].matchAll(/["']([\w-]+)["']\s*:\s*(?:['"]([^'"]*)['"]|(-?\d+(?:\.\d+)?))/g)){
        const raw=norm(m[2]??m[3]).replace(/[%％]$/,'');
        out[m[1]]=/^-?\d+(?:\.\d+)?$/.test(raw)?Number(raw):null;
      }
      return out;
    };
    const weights=cells('Weight'),mine=cells('MyPoint');
    const names={video:'章节任务点',ceyan:'章节测验',work:'作业',test:'考试',pbl:'分组任务',attend:'签到',active:'课堂互动',bbs:'讨论',visitTime:'章节学习次数',readTime:'阅读',liveTime:'直播',cxClass:'课堂',offline:'线下成绩',videoTest:'互动测验',aiEvaluate:'AI 实践',topic:'主题讨论',agentSession:'智能体会话'};
    const rules=all('.decDialog .module').map(el=>{
      const title=txt($('h2',el)),matched=title.match(/^(.+?)[：:]\s*(\d+(?:\.\d+)?)\s*[%％]/);
      if(!matched)return null;
      return {name:matched[1].trim(),weight:+matched[2],rule:all('p',el).map(txt).filter(Boolean).join(' ')};
    }).filter(Boolean);
    if(!weights&&!rules.length)return {unavailable:true,items:[],total:null,reason:/不允许|不展示|不可见|未开放/.test(visible)?'课程未开放成绩查看':'未读到考核标准'};
    const fields=[...new Set(Array.from(scripts.matchAll(/field\s*:\s*['"]([\w-]+)['"]/g),m=>m[1]).filter(k=>k!=='score'&&weights?.[k]>0))];
    for(const k of Object.keys(weights||{}))if(k!=='score'&&weights[k]>0&&!fields.includes(k))fields.push(k);
    const free=new Set(rules);
    const items=fields.map(k=>{
      const same=[...free].filter(x=>x.weight===weights[k]);
      const r=same.find(x=>x.name===names[k])||same[0];
      if(r)free.delete(r);
      return {key:k,name:r?.name||names[k]||'其他考核项',weight:weights[k],earned:mine?.[k]??null,rule:r?.rule||''};
    });
    for(const r of free)items.push({...r,key:Object.keys(names).find(k=>names[k]===r.name)||'other',earned:null});
    const value=txt($('.leftC .num,.user-info .num')).match(/^(\d+(?:\.\d+)?)\s*分?$/);
    return {items,total:mine?.score??(value?+value[1]:null),unavailable:!mine,reason:mine?'':'尚未显示个人分项成绩'};
  }
  if(kind==='terms'){
    const list=JSON.parse(document.body.innerText).channelList||[];
    return list.map(x=>x.content).filter(Boolean).map(c=>({bid:String(c.id),title:c.name,start:c.beginDate}));
  }
  if(kind==='exams'){
    // Only follow completed-paper review actions exposed by the exam list.
    const params=new URL(location.href).searchParams;
    const courseId=field('courseId')||params.get('courseid'),classId=field('classId')||params.get('clazzid'),cpi=field('cpi')||params.get('cpi');
    const openc=field('openc')||params.get('openc')||'';
    const rows=all('li').filter(e=>$('.right-content',e)).map((e,i)=>{
      const name=txt($('.overHidden2,.examName',e)),status=txt($('.status',e)),body=txt(e).replace(name,'');
      const actions=[e,...all('[onclick]',e)].map(x=>(x.getAttribute('onclick')||'').trim()).filter(Boolean);
      const action=actions.find(x=>/^(?:viewExamAnswer|viewPaper|lookUpPaper|notAllowRviewPaper)/.test(x))||'';
      const completed=/已完成|已交卷|已提交|已批阅|已结束|待批阅/.test(status);
      // The same .time wrapper can hold a button or a countdown. Only read date fields.
      // goTest(courseId, tId, id, endTime, ...) exposes the deadline. Do not invoke it.
      const dates=times(body);
      const end=actions.map(x=>x.match(/^goTest\s*\(\s*(?:[^,]*,\s*){3}['"](\d{4}-\d{2}-\d{2} \d\d:\d\d)(?::(\d\d)(?:\.\d+)?)?['"]\s*,/)).find(Boolean);
      const endText=txt($('.endTime',e));
      if(!dates.due&&end)dates.due=end[1]+(end[2]&&end[2]!=='00'?':'+end[2]:'');
      if(!dates.due&&new RegExp('^'+stamp+'$').test(endText))dates.due=endText;
      const fn=action.match(/^(viewExamAnswer|viewPaper|lookUpPaper)\s*\(([^)]*)\)/);
      let review='',issue='';
      if(completed&&fn&&courseId&&classId&&cpi){
        const values=fn[2].split(',').map(v=>v.trim().replace(/^['"]|['"]$/g,''));
        const [a,b,d,pos,enc]=values;
        const path=(route,extra)=>link('/exam-ans/exam/'+route+'?'+new URLSearchParams({courseId,classId,cpi,...extra}));
        if(fn[1]==='viewExamAnswer'&&/^\d+$/.test(a)&&/^\d+$/.test(b))review=path('test/look',{examId:a,examAnswerId:b});
        if(fn[1]==='viewPaper'&&/^\d+$/.test(a))review=path('test/reVersionPaperMarkContentNew',{id:a,ut:'s',p:1,newMooc:true,openc});
        if(fn[1]==='lookUpPaper'&&b===courseId&&/^\d+$/.test(a)&&/^\d+$/.test(d)&&enc)review=path('lookPaper',{paperId:d,p:pos,ut:'s',examRelationId:a,enc,newMooc:true,openc});
      }
      if(!review)issue=/notAllowRviewPaper/.test(action)?'未开放网页阅卷':completed?'未提供试卷回看入口':'暂无可回看的试卷';
      return {id:review?fn[1]+'-'+fn[2].split(',').slice(0,2).join('-'):location.pathname+'#'+(params.get('pageNum')||1)+'-'+i,name,status,...dates,...marks(body),review,issue};
    }).filter(e=>e.name);
    const size=Number(field('pageCount')||field('totalPage')||0);
    const n=Number(field('pageNum')||new URL(location.href).searchParams.get('pageNum')||1);
    if(size>n){const u=new URL(location.href);u.searchParams.set('pageNum',n+1);pagination.next=u.href;pagination.more=true}
    return {rows,empty:/暂无考试|没有考试|暂无数据/.test(visible),...pagination};
  }
  if(kind==='talks'){
    const a=JSON.parse(document.body.innerText);
    if(!Array.isArray(a.data?.activeList))return {error:'无法读取讨论任务，请查看课程的任务栏。'};
    const date=t=>t>0&&Number.isFinite(+t)?new Date(+t*(t<1e11?1000:1)).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'';
    return a.data.activeList.filter(t=>[5,50,82].includes(+t.activeType)).map(t=>{
        const state=norm(t.nameTwo);
        const phase=+t.status===2?'已结束':+t.status===1?'进行中':'未开始';
        const status=/未回复|尚未回复/.test(state)?'未回复':/已回复/.test(state)?'已回复':'待核实';
        return {id:String(t.id),type:+t.activeType,name:t.nameOne||'主题讨论',status,phase,start:date(t.startTime),due:date(t.endTime),kind:+t.activeType===82?'分组讨论':'主题讨论'};
    });
  }
  if(kind==='topicInfo'){
    const result=JSON.parse(document.body.innerText),o=result.data;
    if(+result.result!==1||!o?.uuid)return {};
    const {uuid,activeId,startTime,timeLong,activeStatus,bbsid}=o;
    return {uuid,activeId,startTime,timeLong,activeStatus,bbsid};
  }
  if(kind==='topicText'){
    const result=JSON.parse(document.body.innerText),t=result.datas;
    if(!result.status||!t)return {};
    const count=n=>n!=null&&/^\d+$/.test(String(n))?Number(n):null;
    return {title:norm(t.title),prompt:norm(t.text_content).slice(0,320),bbsid:t.bbsid,
      total:count(t.reply_count),own:count(t.myReplysCount)};
  }
  if(kind.startsWith('replyPage:')){
    // Match the signed-in student's ID inside this page. No replies or author lists are stored.
    const uid=kind.slice('replyPage:'.length),result=JSON.parse(document.body.innerText);
    if(!/^[1-9]\d*$/.test(uid)||!result.status||!Array.isArray(result.datas))return {ok:false};
    let own=false,ambiguous=false,count=0;
    function checkAuthor(row){
      if(!row)return;
      const author=[row.create_puid,row.createrPuid,row.puid].find(x=>/^[1-9]\d*$/.test(String(x)));
      if(!author)ambiguous=true;
      else if(String(author)===uid)own=true;
      count++;
      if(Array.isArray(row.second_data))row.second_data.forEach(checkAuthor);
    }
    result.datas.forEach(checkAuthor);
    return {ok:true,own,ambiguous,count,last:+result.poff?.lastPage===1,next:result.poff?.lastValue};
  }
  if(kind==='chapters'){
    const rows=[];
    let unit='';
    for(const e of all('.chapter_item')){
      const n=$('.catalog_sbar',e),id=$('input[name=checkbox]',e)?.value||e.id.replace(/^cur/,'');
      if(!id){unit=txt($('.clicktitle',e));continue}
      if(!/^\d+$/.test(id)||/暂未开放|未解锁|未开放章节/.test(txt(e)))continue;
      rows.push({id,name:[txt(n),e.title||txt($('.clicktitle',e))].filter(Boolean).join(' '),unit});
    }
    const enc=scripts.match(/var enc\s*=\s*["']([^"']+)/)?.[1]||field('enc');
    return {rows,enc,empty:!rows.length&&/暂无章节|没有章节|尚未添加章节|暂无目录|暂无内容/.test(visible)};
  }
  if(kind==='sections'){
    const src=link($('#iframe')?.getAttribute('src'));
    const size=Number(field('cardcount'));
    if(!src||!size)return {pages:[]};
    const pages=[];
    for(let i=0;i<size;i++){
      let title=txt($('#dct'+(i+1))).replace(/^\d+\s*/,'');
      if(/^(?:教学)?视频(?:课)?$|^音频$|^章节测验$|^测验$|^作业$/.test(title))continue;
      const u=new URL(src);u.searchParams.set('num',i);pages.push({title,url:u.href});
    }
    return {pages,known:true};
  }
  if(kind==='card'){
    const files=[],images=[],parts=[];
    const root=$('.ans-cc,.ans-cc-content,.ans-cc-main,.ans-cc-area,.ans-cc-body,#content')||document.body;
    for(const e of all('iframe[module],iframe[data]')){
      let obj;try{obj=JSON.parse(e.getAttribute('data')||'{}')}catch{continue}
      const type=e.getAttribute('module')||obj.module||'';
      if(/video|audio|insertimage|exam|work|live|discuss|quiz/i.test(type))continue;
      const id=obj.objectid||obj.objectId;
      if(!/^[a-z0-9_-]{12,100}$/i.test(id||'')||!obj.name)continue;
      if(obj.download===false||obj.allowDownload===false||obj.download===0)continue;
      files.push({name:obj.name,object:id,type:(obj.type||obj.name.split('.').pop()).replace(/^\./,'')});
    }
    for(const a of all('a[href]',root)){
      const download=link(a.getAttribute('href'));
      if(download&&(/\.(?:pdf|pptx?|docx?|xlsx?|zip|rar)(?:[?#]|$)/i.test(download)||a.hasAttribute('download')))
        files.push({name:a.download||txt(a)||'附件',download,type:'附件'});
    }
    const body=root.cloneNode(true);
    all('iframe,video,audio,style,script,noscript,template,button,input,object,header,footer,[hidden],.ans-job-icon',body).forEach(x=>x.remove());
    all('img',body).forEach(img=>{
      const src=link(img.getAttribute('data-original')||img.getAttribute('data-src')||img.getAttribute('src'));
      if(!src||/icon|loading\.gif/.test(src)){img.remove();return}
      images.push({src,formula:/formula/.test(img.className)});img.replaceWith('⟦图'+images.length+'⟧');
    });
    all('p,div,br,li,tr',body).forEach(x=>x.append('\n'));
    for(const line of body.textContent.split(/\n+/).map(norm).filter(Boolean))parts.push(line);
    return {files,images,parts,title:document.title};
  }
  if(kind==='works') {
    const rows=[];let peerCount=0;
    for(const el of all('li[data],li[onclick*="goTask"],li[data-url*="/work/"],li[aria-label*=";"],li[aria-label*="；"],.workItem,.work-item')) {
      const label=el.getAttribute('aria-label')||'', parts=label.split(/[;；]/).map(norm);
      const name=txt($('.overHidden2.fl,.work-name,.workName,.work-title,h3',el))||parts[0];
      const status=txt($('.status,.workStatus,.work-status',el))||parts[1]||'';
      const url=link(el.getAttribute('data')||el.getAttribute('data-url')||$('a[href]',el)?.getAttribute('href'));
      // A personal task and a peer assignment share workId, even across pages.
      if(/\/work\/eval-list(?:[/?#]|$)/i.test(url)||(!url&&/^(?:已|待|去|未)互评$/.test(status))){peerCount++;continue}
      if(!name||(!status&&!/\/work\//i.test(url)&&!el.getAttribute('onclick')?.includes('goTask')))continue;
      const meta=parts.slice(1).join(' ')+' '+txt(el).replace(name,'');
      const id=url&&[...new URL(url).searchParams].find(([k])=>/^workid$/i.test(k))?.[1];
      rows.push({id,name,status,url:/\/work\//i.test(url)?url:'',...times(meta),...marks(meta)});
    }
    let total=visible.match(/共\s*(\d+)\s*(?:份|个|项|条)/)?.[1]||
      all('span').map(txt).find(t=>/^\d+\s*\/\s*\d+$/.test(t))?.split('/')[1];
    return {rows,peerCount,total:total==null?null:+total,term:visible.slice(0,100).match(/20\d\d[-—]20\d\d[-—][12]/)?.[0],empty:/暂无(?:相关|任何)?作业|没有(?:相关|任何)?作业|尚未发布作业/.test(visible)||total==='0',...pagination};
  }
  if(kind==='detail'||kind==='paper') {
    if(/互评列表|作业互评/.test(document.title)||/\/eval-list/.test(location.pathname))return {peer:true};
    let reviewMeta={};
    if(kind==='paper'){
      const result=visible.split(/(?:一[.、]|第\s*1\s*题)/)[0].slice(0,800);
      const grade=result.match(/最终成绩\s*[:：]?\s*(\d+(?:\.\d+)?)\s*分/)||result.match(/本次成绩\s*[:：]?\s*(\d+(?:\.\d+)?)\s*分/);
      const submitted=result.match(/提交时间\s*[:：]?\s*(\d{4}-\d\d-\d\d\s+\d\d:\d\d)/)?.[1];
      if(grade)reviewMeta.score=+grade[1];
      if(submitted)reviewMeta.submitted=submitted;
      if(/本试卷考后不允许查看|不允许查看试卷|暂不支持查看试卷|不允许回看|不可查看试卷/.test(result))
        return {...reviewMeta,issue:'本试卷考后不允许查看'};
      const paper=all('a[href]').find(x=>/^(查看试卷详情|查看试卷|查看答卷)$/.test(txt(x)));
      const dest=link(paper?.getAttribute('href'));
      if(dest&&/\/exam-ans\/(?:mycourse\/transfer|exam\/test\/reVersionPaperMarkContentNew|exam\/lookPaper)(?:\?|$)/.test(new URL(dest).pathname+new URL(dest).search))reviewMeta.paper=dest;
    }
    const images=[];
    let blocks=all('.questionLi,.question-item,.singleQuesId,.questionItem');
    blocks=blocks.filter(el=>!blocks.some(other=>other!==el&&other.contains(el)));
    const first=blocks[0]||$('.qtContent,.mark_name,.question-title');
    const range=document.createRange();
    range.selectNodeContents(document.body);
    if(first)range.setEndBefore(first);
    const header=range.cloneContents();
    all('script,style,noscript,template,[hidden],.totalScore',header).forEach(n=>n.remove());
    all('br,p,div,li,h1,h2,h3,h4,dt,dd',header).forEach(el=>el.append(' '));
    const head=norm([...header.childNodes].map(n=>n.textContent).join(' ')).slice(0,1500);
    const info=marks(head);
    if(first==null && !/作业详情|题量|作答时间|满分/.test(head))info.score=null;
    const big=txt($('.marking_score,.markingScore,.workScore,.mark_score,.resultScore,.achievement',header));
    if(info.score==null&&/^\d+(\.\d+)?\s*分?$/.test(big)) info.score=parseFloat(big);
    function content(n) {
      if(!n)return '';
      let copy=n.cloneNode(true);
      all('script,style,textarea,input,button,.totalScore,.answer_detail,.mark_answer,.stuAnswerContent,.rightAnswerContent',copy).forEach(e=>e.remove());
      all('img',copy).forEach(e=>{
        const src=link(e.getAttribute('data-original')||e.getAttribute('data-src')||e.getAttribute('src'));
        if(!src){e.replaceWith(' ['+(e.alt||'图片，请看原页')+'] ');return}
        images.push({src,formula:e.classList.contains('ans-formula-moudle')});
        e.replaceWith('⟦图'+images.length+'⟧');
      });
      all('br,p,div',copy).forEach(e=>e.append(' '));
      return norm(copy.textContent);
    }
    let questions=blocks.map(b=>{
      const text=content($('.qtContent',b)||$('.mark_name,.question-title,.questionTitle,.stem,h3',b)).replace(/^\d+(?:、|[.．](?!\d))\s*/,'');
      const options=all('.mark_letter li,li.workTextWrap,ul.options>li,.stem_answer .answerBg',b).map((e,i)=>{
        const value=content($('.answer_p',e)||e);
        const letter=$('[data].num_option',e)?.getAttribute('data')||String.fromCharCode(65+i);
        return /^[A-H][.、\s]/.test(value)?value:letter+'. '+value;
      }).filter(Boolean);
      return [text,...options].filter(Boolean).join('\n');
    }).filter(Boolean);
    if(!questions.length)questions=all('.qtContent,.mark_name,.question-title,.workContent,.work-content,.workDescription,.work-description').map(content).filter(Boolean);
    return {...info,...times(head),questions,images,points:blocks.map(b=>txt($('.totalScore',b))),count:head.match(/题量\s*[:：]?\s*(\d+)/)?.[1]||'',...reviewMeta};
  }
  if(kind==='files') {
    let rows=[];
    for(const node of all('[onclick*="toOpen("]')) {
      let body=node.getAttribute('onclick').match(/toOpen\((.*)\)/s)?.[1]; if(!body)continue;
      const fields=Array.from(body.matchAll(/(?:^|,)\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|([^,]*))/g),m=>m[1]??m[2]??m[3].trim());
      const [raw,type,id]=fields;
      if(!/^\d+$/.test(id||'')||!raw)continue;
      const name=unquote(raw).replace(/\\'/g,"'");
      const box=node.closest('.dataBody_td,li,tr')||node.closest('dl')||node.parentElement;
      const dl=$('a[href*="downloadData"],a[download][href]',box);
      const unavailable=/不允许下载|禁止下载|不可下载|仅供预览|不支持下载|无下载权限/.test(txt(box))||!!$('[title*="禁止下载"],[title*="不允许下载"]',box);
      rows.push({name,type,id,folder:/folder/i.test(type),enc:fields[9]||'',download:link(dl?.getAttribute('href')),unavailable});
    }
    for(const a of all('a[href*="downloadData"],a[download][href]')) {
      if(a.closest('.dataBody_td,.dataBody_name_stu')?.querySelector('dt[onclick*="toOpen("]'))continue;
      const download=link(a.getAttribute('href'));
      if(!download||rows.some(r=>r.download===download))continue;
      rows.push({name:a.download||a.title||txt(a)||'附件',type:'file',id:download,folder:false,download});
    }
    return {rows,empty:/当前页共\s*0\s*个|暂无(?:任何|相关)?(?:资料|文件|数据)|没有(?:资料|文件)|空文件夹|文件夹为空|暂无内容/.test(visible),...pagination};
  }
  return {error:'未知页面类型。'};
}
