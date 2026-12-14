(function(){
'use strict';
/* =========================================================
   Fuel 2 — calorie + body tracker
   ========================================================= */
var VERSION='7.0';
/* numbers and dates follow the phone's own region settings */
var LOC=undefined;
var $=function(id){return document.getElementById(id)};
var esc=function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})};
var fmt=function(n){return Math.round(n||0).toLocaleString(LOC)};
var r1=function(n){return Math.round(n*10)/10};
var clamp=function(v,a,b){return Math.max(a,Math.min(b,v))};
var ico=function(n,cls){return'<svg class="i'+(cls?' '+cls:'')+'"><use href="#i-'+n+'"/></svg>'};
function dk(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}
function pd(k){var a=k.split('-');return new Date(+a[0],+a[1]-1,+a[2])}
function sh(k,n){var d=pd(k);d.setDate(d.getDate()+n);return dk(d)}
function today(){return dk(new Date())}
function daysBetween(a,b){return Math.round((pd(b)-pd(a))/864e5)}
function uid(p){return(p||'e_')+Date.now().toString(36)+Math.random().toString(36).slice(2,7)}
var MEALS=[['breakfast','Breakfast','☀️'],['lunch','Lunch','🍛'],['snacks','Snacks','🍌'],['dinner','Dinner','🌙']];
function mealName(m){for(var i=0;i<MEALS.length;i++)if(MEALS[i][0]===m)return MEALS[i][1];return'Snacks'}
function autoMeal(){var h=new Date().getHours();return h<11?'breakfast':h<16?'lunch':h<19?'snacks':'dinner'}
var FOODS=(window.FOODS_RAW||[]).map(function(r){return{name:r[0],unit:r[1],k:r[2],p:r[3],c:r[4],f:r[5]}});

/* ---------- native bridge ---------- */
var CAP=window.Capacitor||null;
var NATIVE=!!(CAP&&CAP.isNativePlatform&&CAP.isNativePlatform());
/* step counting, Apple Health and the Shortcuts action exist only in the iPhone build */
var IOS=NATIVE&&!!(CAP.getPlatform&&CAP.getPlatform()==='ios');
var plugCache={};
function plug(name){
  if(!NATIVE)return null;
  if(plugCache[name]!==undefined)return plugCache[name];
  var p=null;
  try{if(CAP.isPluginAvailable&&!CAP.isPluginAvailable(name)){plugCache[name]=null;return null}}catch(e){}
  try{p=CAP.registerPlugin?CAP.registerPlugin(name):(CAP.Plugins&&CAP.Plugins[name])}catch(e){p=null}
  plugCache[name]=p||null;return plugCache[name];
}
function call(name,method,opts){
  var p=plug(name);
  if(p&&typeof p[method]==='function')return Promise.resolve(p[method](opts||{}));
  if(NATIVE&&CAP.nativePromise)return CAP.nativePromise(name,method,opts||{});
  return Promise.reject(new Error('unavailable'));
}
var lastHap=0;
function hap(kind){
  if(!NATIVE)return;
  var now=Date.now();if(kind==='tick'&&now-lastHap<45)return;lastHap=now;
  var pr;
  if(kind==='success'||kind==='warning'||kind==='error')pr=call('Haptics','notification',{type:kind.toUpperCase()});
  else if(kind==='tick')pr=call('Haptics','selectionChanged');
  else pr=call('Haptics','impact',{style:kind==='heavy'?'HEAVY':kind==='medium'?'MEDIUM':'LIGHT'});
  pr.catch(function(){});
}

/* ---------- state + storage ---------- */
var KEY='fuel.v3';
var S={entries:[],weights:{},water:{},profile:null,prefs:{health:false,writeFood:false,addExercise:false,custom:null},health:{},lastSync:0};
function cleanEntry(e){
  var m=MEALS.some(function(x){return x[0]===e.meal})?e.meal:'snacks';
  var qty=Number(e.qty)>0?Number(e.qty):1;
  var o={id:String(e.id||uid()),date:String(e.date||today()),meal:m,name:String(e.name||'Food').slice(0,80),unit:String(e.unit||'serving').slice(0,60),
    qty:qty,step:Number(e.step)>0?Number(e.step):(e.unit==='g'?10:0.5),src:String(e.src||'db'),ts:Number(e.ts)||0,label:e.label?String(e.label).slice(0,40):''};
  if(e.k===undefined&&e.kcal!==undefined){o.k=(Number(e.kcal)||0)/qty;o.p=(Number(e.p)||0)/qty;o.c=(Number(e.c)||0)/qty;o.f=(Number(e.f)||0)/qty;o.fi=0}
  else{o.k=Number(e.k)||0;o.p=Number(e.p)||0;o.c=Number(e.c)||0;o.f=Number(e.f)||0;o.fi=Number(e.fi)||0}
  return o;
}
function applyLoaded(j){
  if(!j||typeof j!=='object')return false;
  if(Array.isArray(j.entries))S.entries=j.entries.map(cleanEntry);
  if(j.weights&&typeof j.weights==='object')S.weights=j.weights;
  if(j.water&&typeof j.water==='object')S.water=j.water;
  if(j.profile&&typeof j.profile==='object')S.profile=j.profile;
  if(j.prefs&&typeof j.prefs==='object')S.prefs=Object.assign(S.prefs,j.prefs);
  if(j.health&&typeof j.health==='object')S.health=j.health;
  if(Array.isArray(j.myFoods))S.myFoods=j.myFoods;if(Array.isArray(j.feed))S.feed=j.feed;if(j.badges&&typeof j.badges==='object')S.badges=j.badges;S.badgesSeen=!!j.badgesSeen;if(j.ev)S.ev=j.ev;if(j.lastDigest)S.lastDigest=j.lastDigest;
  S.fast=j.fast&&+j.fast.start>0&&+j.fast.goalH>0?{start:+j.fast.start,goalH:+j.fast.goalH}:null;
  S.fasts=Array.isArray(j.fasts)?j.fasts.filter(function(f){return f&&+f.start>0&&+f.end>=+f.start}).slice(0,60):[];
  return true;
}
function loadSync(){
  try{
    var j=JSON.parse(localStorage.getItem(KEY)||'null');
    if(j){applyLoaded(j);return true}
    var o=JSON.parse(localStorage.getItem('fuel.v2')||localStorage.getItem('caltrack.v1')||'null');
    if(o&&Array.isArray(o.entries)){S.entries=o.entries.map(cleanEntry);return true}
  }catch(e){}
  return false;
}
function snapshot(){return JSON.stringify({v:3,entries:S.entries,weights:S.weights,water:S.water,profile:S.profile,prefs:S.prefs,health:S.health,myFoods:S.myFoods||[],feed:S.feed||[],badges:S.badges||{},badgesSeen:!!S.badgesSeen,ev:S.ev||{},lastDigest:S.lastDigest||'',fast:S.fast||null,fasts:S.fasts||[]})}
var saveT=null;
function save(){
  var s=snapshot();
  try{localStorage.setItem(KEY,s)}catch(e){}
  clearTimeout(saveT);
  saveT=setTimeout(function(){call('Preferences','set',{key:KEY,value:snapshot()}).catch(function(){})},300);
  if(typeof queueEval==='function')queueEval();
  if(typeof queueReminders==='function')queueReminders();
}
function loadDurable(){
  /* Preferences (UserDefaults) survives iOS clearing web storage */
  return call('Preferences','get',{key:KEY}).then(function(r){
    if(!r||!r.value)return false;
    var j=JSON.parse(r.value);
    var local=null;try{local=localStorage.getItem(KEY)}catch(e){}
    if(!local){applyLoaded(j);try{localStorage.setItem(KEY,r.value)}catch(e){}return true}
    return false;
  }).catch(function(){return false});
}

/* ---------- plan maths ---------- */
var ACT=[[1.2,'Mostly sitting','Desk job, little walking','<b class="num">1</b>'],[1.375,'Lightly active','Walks, 1–3 workouts a week','<b class="num">2</b>'],[1.55,'Active','3–5 workouts a week','<b class="num">3</b>'],[1.725,'Very active','Hard training most days','<b class="num">4</b>']];
function plan(p){
  p=p||S.profile;
  if(!p)return{kcal:2000,p:125,c:235,f:62,fi:28,water:8,tdee:2000,bmr:1600};
  var w=+p.weight,h=+p.height,a=+p.age,male=p.sex!=='f';
  var bmr=10*w+6.25*h-5*a+(male?5:-161);
  var tdee=bmr*(+p.activity||1.375);
  var pace=+p.pace||0.5,delta=p.goal==='lose'?-pace*7700/7:p.goal==='gain'?pace*7700/7:0;
  var kcal=Math.round((tdee+delta)/10)*10;
  kcal=Math.max(kcal,male?1500:1200,Math.round((tdee-1000)/10)*10);
  var refW=p.goal==='lose'&&+p.target?Math.max(+p.target,w-20):w;
  var pro=Math.round(refW*(p.goal==='maintain'?1.6:1.8));
  var fat=Math.round(kcal*0.28/9);
  var carb=Math.max(50,Math.round((kcal-pro*4-fat*9)/4));
  var water=clamp(Math.round(w*35/250),6,14);
  var out={kcal:kcal,p:pro,c:carb,f:fat,fi:Math.round(kcal/1000*14),water:water,tdee:Math.round(tdee),bmr:Math.round(bmr)};
  if(p===S.profile&&S.prefs.custom){var c=S.prefs.custom;out.kcal=+c.kcal||out.kcal;out.p=+c.p||out.p;out.c=+c.c||out.c;out.f=+c.f||out.f;out.fi=Math.round(out.kcal/1000*14);out.custom=true}
  return out;
}
function eta(p){
  p=p||S.profile;if(!p||p.goal==='maintain'||!+p.target)return null;
  var cur=currentWeight()||+p.weight,diff=Math.abs(cur-+p.target);
  if((p.goal==='lose'&&cur<=+p.target)||(p.goal==='gain'&&cur>=+p.target))return{done:true};
  var weeks=diff/(+p.pace||0.5),d=new Date();d.setDate(d.getDate()+Math.round(weeks*7));
  return{weeks:weeks,date:d};
}
function bmi(){var h=S.profile&&+S.profile.height,w=currentWeight();if(!h||!w)return null;return w/Math.pow(h/100,2)}
function bmiCat(b){return b<18.5?['Underweight','var(--ink2)']:b<25?['Healthy','var(--ink)']:b<30?['Overweight','var(--ink2)']:['Obese','var(--bad)']}

/* ---------- data helpers ---------- */
function tot(e){return{k:e.k*e.qty,p:e.p*e.qty,c:e.c*e.qty,f:e.f*e.qty,fi:(e.fi||0)*e.qty}}
function sum(list){return list.reduce(function(a,e){var t=tot(e);a.k+=t.k;a.p+=t.p;a.c+=t.c;a.f+=t.f;a.fi+=t.fi;return a},{k:0,p:0,c:0,f:0,fi:0})}
var dayCache=null;
function byDay(){
  if(dayCache)return dayCache;dayCache={};
  S.entries.forEach(function(e){(dayCache[e.date]=dayCache[e.date]||[]).push(e)});return dayCache;
}
function dayList(k){return byDay()[k]||[]}
function dirty(){dayCache=null}
function weightList(){return Object.keys(S.weights).sort().map(function(d){return{d:d,kg:+S.weights[d].kg,src:S.weights[d].src}}).filter(function(x){return x.kg>0})}
function currentWeight(){var l=weightList();return l.length?l[l.length-1].kg:(S.profile?+S.profile.weight:0)}
function startWeight(){var p=S.profile;if(p&&+p.startWeight)return+p.startWeight;var l=weightList();return l.length?l[0].kg:(p?+p.weight:0)}
function streak(){
  var d=today(),n=0;if(!dayList(d).length)d=sh(d,-1);
  while(dayList(d).length){n++;d=sh(d,-1)}return n;
}
function budget(k){var b=plan().kcal;if(S.prefs.addExercise&&k===today()&&S.health.active&&S.health.activeDay===today())b+=Math.round(S.health.active);return b}

/* ---------- animated numbers ---------- */
function countTo(el,to,dur){
  if(!el)return;to=Math.round(to);
  var from=+(el.getAttribute('data-v')||0);el.setAttribute('data-v',to);
  if(from===to){el.textContent=fmt(to);return}
  var t0=performance.now();dur=dur||700;
  (function step(t){var x=Math.min(1,(t-t0)/dur),e=1-Math.pow(1-x,4);el.textContent=fmt(from+(to-from)*e);if(x<1)requestAnimationFrame(step)})(t0);
}

/* =========================================================
   TODAY
   ========================================================= */
var viewDate=today();
function greet(){var h=new Date().getHours();return h<5?'Late night':h<12?'Good morning':h<17?'Good afternoon':h<21?'Good evening':'Good night'}
var TW=['2 eggs, 1 slice toast','1 bowl oatmeal, 1 banana','2 roti, 1 bowl dal','chicken caesar salad','1 slice pizza, 1 can coke','200g salmon, 1 cup rice','1 burrito bowl','6 dumplings, 1 bubble tea'],twT=null;
function typewriter(){
  clearTimeout(twT);var i=0,j=0,del=false;
  (function step(){
    var el=$('askT');if(!el)return;
    if(cur!=='today'||document.visibilityState!=='visible'||sheetOpen){twT=setTimeout(step,800);return}
    var w=TW[i%TW.length];
    if(!del){j++;el.innerHTML='<b>'+esc(w.slice(0,j))+'</b>';if(j>=w.length){del=true;twT=setTimeout(step,1800);return}twT=setTimeout(step,55+Math.random()*45)}
    else{j-=2;if(j<=0){j=0;del=false;i++;el.innerHTML='<b></b>';twT=setTimeout(step,320);return}el.innerHTML='<b>'+esc(w.slice(0,j))+'</b>';twT=setTimeout(step,22)}
  })();
}
function setDay(k){
  var dir=k>viewDate?1:-1;viewDate=k;renderToday();
  var els=$('today').querySelectorAll('.hero6,#quests,#actTiles,#waterCard,#meals');
  [].forEach.call(els,function(el,i){if(el.animate)el.animate([{opacity:0,transform:'translate3d('+(dir*18)+'px,0,0)'},{opacity:1,transform:'none'}],{duration:420,delay:i*20,easing:'cubic-bezier(.32,.72,0,1)',fill:'backwards'})});
}
function renderWeek(){
  var t=today(),end=viewDate>=sh(t,-6)?t:sh(viewDate,3);if(end>t)end=t;
  var h='';
  for(var i=6;i>=0;i--){
    var k=sh(end,-i),d=pd(k),v=sum(dayList(k)).k;
    h+='<button class="dy2 press'+(k===viewDate?' sel':'')+(k===t?' today':'')+(v>0?' has':'')+(v>budget(k)*1.05?' over':'')+'" data-day="'+k+'"><small>'+d.toLocaleDateString(LOC,{weekday:'narrow'})+'</small><b>'+d.getDate()+'</b><i></i></button>';
  }
  $('week').innerHTML=h;
}
function buildToday(){
  $('today').innerHTML=
  '<div class="ah"><div class="d"><small id="tDate"></small><h1 id="tTitle">Today</h1></div>'+
    '<button class="circ press" id="tGo" aria-label="Jump to today" hidden>'+ico('cal')+'</button>'+
    '<span class="pchip" id="tStreak" aria-label="Day streak"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c1 4-4 5-4 10a4 4 0 008 0c0-2-1-3-1-5 3 2 5 5 5 8a8 8 0 01-16 0c0-6 6-8 8-13z"/></svg><span id="tStreakN">0</span></span>'+
    '<span class="pchip"><em>LV</em><span id="tLv">1</span></span>'+
    '<button class="circ press bell" id="tBell" aria-label="Notifications">'+ico('bell')+'<i id="bellN" hidden></i></button></div>'+
  '<div class="xp"><i id="xpB"></i></div><div class="xpl"><span id="xpT">0 XP</span><span id="xpN"></span></div>'+
  '<div class="days" id="week"></div>'+
  '<section class="hero6 rise" id="ring"><div class="hrow"><div class="rg"><svg viewBox="0 0 172 172" id="rings"></svg><div class="cen"><b class="num" id="hLeft">0</b><span id="hLbl">kcal left</span></div></div>'+
    '<div class="bud"><svg viewBox="0 0 92 84" id="bud"></svg><div class="say" id="say">Feed me.</div></div></div>'+
    '<div class="legend"><span><i style="background:var(--acc)"></i>kcal</span><span><i style="background:var(--pro)"></i>Protein</span><span><i style="background:var(--carb)"></i>Carbs</span><span><i style="background:var(--fat)"></i>Fat</span></div>'+
    '<div class="mac6">'+[['p','Protein','pro'],['c','Carbs','carb'],['f','Fat','fat']].map(function(m){return'<div class="mc"><small><span>'+m[1]+'</span><span id="'+m[0]+'P">0%</span></small><b class="num" id="'+m[0]+'V">0</b><span class="of" id="'+m[0]+'T"></span><div class="br"><i id="'+m[0]+'B" style="background:var(--'+m[2]+')"></i></div></div>'}).join('')+'</div>'+
    '<div class="tri"><div><small>Eaten</small><b class="num" id="hEaten">0</b></div><div><small>Budget</small><b class="num" id="hGoal">0</b></div><div><small>Fibre</small><b class="num"><span id="fiV">0</span><em id="fiT"></em></b></div></div></section>'+
  '<button class="ask6 press rise" id="askC"><span class="q" id="askT"><b>2 eggs, 1 slice toast</b></span><span class="go">'+ico('plus')+'Log</span></button>'+
  '<div class="sug" id="sug">'+['2 eggs','1 banana','1 bowl oatmeal','1 cup coffee','2 roti','1 bowl dal','200g chicken breast','1 slice pizza','1 cup rice','1 scoop whey','1 apple','1 greek yogurt'].map(function(s){return'<button class="press" data-sug="'+s+'">'+s+'</button>'}).join('')+'</div>'+
  '<div class="sh6"><h3>Daily quests</h3><span id="qS">0 of 3</span></div><div id="quests" style="display:flex;flex-direction:column;gap:14px"></div>'+
  '<div class="sh6"><h3>Water</h3><span id="wSub"></span></div><div class="wcard rise" id="waterCard"><div class="glasses" id="wDots"></div><div class="wfoot"><span id="wTxt"></span><span style="display:flex;gap:6px"><button class="pm press" id="wMinus" aria-label="Remove a glass">−</button><button class="pm press" id="wPlus" aria-label="Add a glass">+</button></span></div></div>'+
  '<div class="sh6"><h3>Fasting</h3><span id="fSub"></span></div><div class="fcard rise" id="fastCard"></div>'+
  '<div class="sh6"><h3>Activity</h3></div><div id="actTiles"></div>'+
  '<div class="sh6"><h3>Today’s log</h3><span id="logN"></span></div><div id="meals"></div>';
  $('tGo').onclick=function(){hap('light');setDay(today())};
  $('tBell').onclick=function(){hap('light');openFeed()};
  $('askC').onclick=function(){hap('light');composer(autoMeal())};
  $('sug').onclick=function(e){var b=e.target.closest('[data-sug]');if(!b)return;hap('light');composer(autoMeal(),b.getAttribute('data-sug'))};
  /* 60 tick marks around the outside, like a gauge dial */
  var r=[[74,8,'acc','rk'],[64,5,'pro','rp'],[57,5,'carb','rc'],[50,5,'fat','rf']],h='';
  for(var ti=0;ti<60;ti++){var a0=ti/60*2*Math.PI,maj=ti%5===0,r0=maj?81:82.5,r1x=85;
    h+='<line class="tick'+(maj?' maj':'')+'" x1="'+(86+r0*Math.cos(a0)).toFixed(2)+'" y1="'+(86+r0*Math.sin(a0)).toFixed(2)+'" x2="'+(86+r1x*Math.cos(a0)).toFixed(2)+'" y2="'+(86+r1x*Math.sin(a0)).toFixed(2)+'" stroke-width="'+(maj?1.4:1)+'"/>'}
  r.forEach(function(a){var L=(2*Math.PI*a[0]).toFixed(1);h+='<circle class="tr" cx="86" cy="86" r="'+a[0]+'" stroke-width="'+a[1]+'"/><circle id="'+a[3]+'" cx="86" cy="86" r="'+a[0]+'" stroke-width="'+a[1]+'" style="stroke:var(--'+a[2]+')" stroke-dasharray="'+L+'" stroke-dashoffset="'+L+'" data-l="'+L+'"/>'});
  $('rings').innerHTML=h;
  typewriter();
}
function setRing(id,f){var e=$(id);if(!e)return;var L=+e.getAttribute('data-l');requestAnimationFrame(function(){e.style.strokeDashoffset=(L*(1-Math.min(1,Math.max(0,f)))).toFixed(1)})}
var budMood='';
function buddy(m){
  if(m===budMood)return;var el=$('bud');if(!el)return;var first=!budMood;budMood=m;
  var col=m==='over'?'var(--bad)':m==='star'?'var(--acc)':'var(--ink)',k='var(--bg)';
  var eyes=m==='hungry'?'<ellipse cx="34" cy="38" rx="4" ry="6" fill="'+k+'"/><ellipse cx="58" cy="38" rx="4" ry="6" fill="'+k+'"/>'
    :m==='over'?'<path d="M29 34l10 8M39 34l-10 8M53 34l10 8M63 34l-10 8" stroke="'+k+'" stroke-width="3" stroke-linecap="round"/>'
    :m==='sleep'?'<path d="M29 39q5 4 10 0M53 39q5 4 10 0" stroke="'+k+'" stroke-width="3" fill="none" stroke-linecap="round"/>'
    :'<ellipse cx="34" cy="38" rx="4.5" ry="6.5" style="fill:'+k+'"/><ellipse cx="58" cy="38" rx="4.5" ry="6.5" style="fill:'+k+'"/><circle cx="35.5" cy="36" r="1.6" style="fill:'+col+'"/><circle cx="59.5" cy="36" r="1.6" style="fill:'+col+'"/>';
  var mouth=m==='hungry'?'<ellipse cx="46" cy="58" rx="6" ry="7" fill="'+k+'"/>'
    :m==='over'?'<path d="M36 61q10-8 20 0" stroke="'+k+'" stroke-width="3" fill="none" stroke-linecap="round"/>'
    :m==='full'||m==='star'?'<path d="M34 54q12 14 24 0z" fill="'+k+'"/>'
    :m==='sleep'?'<path d="M42 58h8" stroke="'+k+'" stroke-width="3" stroke-linecap="round"/>'
    :'<path d="M36 55q10 9 20 0" stroke="'+k+'" stroke-width="3" fill="none" stroke-linecap="round"/>';
  var extra=m==='star'?'<path d="M78 10l2.5 5 5.5.8-4 3.9 1 5.5-5-2.6-5 2.6 1-5.5-4-3.9 5.5-.8z" style="fill:var(--acc2)"/>':m==='sleep'?'<text x="72" y="16" font-size="13" font-weight="900" style="fill:var(--ink3)">z</text><text x="80" y="8" font-size="9" font-weight="900" style="fill:var(--ink3)">z</text>':'';
  /* SVG presentation attributes can't read CSS variables, so colours go through style */
  var html=('<path d="M10 52C10 22 28 8 46 8s36 14 36 44c0 18-14 26-36 26S10 70 10 52z" style="fill:'+col+'"/>'+eyes+mouth+extra)
    .replace(/fill="var\(([^)]*)\)"/g,'style="fill:var($1)"').replace(/stroke="var\(([^)]*)\)"/g,'style="stroke:var($1)"');
  el.innerHTML=html;
  if(!first){el.classList.remove('jump');void el.getBoundingClientRect();el.classList.add('jump')}
}
function budSay(s,P,B,list,isT){
  var f=s.k/B,pp=s.p/P.p,h=new Date().getHours(),m,t;
  if(!isT){m=list.length?(f>1.05?'over':f>.85?'full':'ok'):'sleep';t=list.length?(f>1.05?'Went '+fmt(s.k-B)+' over that day.':'That day: '+fmt(s.k)+' kcal, '+fmt(s.p)+' g protein.'):'Nothing logged that day.'}
  else if(!list.length){m=h<5?'sleep':'hungry';t=h<11?'Morning! What’s for breakfast?':'My tummy is empty. Log something.'}
  else if(f>1.05){m='over';t=fmt(s.k-B)+' over. A walk would help.'}
  else if(f>=.9&&pp>=.9){m='star';t='Goals smashed. Perfect day.'}
  else if(f>.85){m='full';t='Nearly full. Keep dinner light.'}
  else if(pp<.4&&f>.35){m='ok';t='Low on protein. Eggs, yogurt, chicken or lentils next?'}
  else if(pp>=1){m='star';t='Protein goal hit. Beast mode.'}
  else if(f<.3){m='hungry';t='Still hungry. '+fmt(B-s.k)+' to go.'}
  else{m='ok';t=pp>.7?'Protein is flying. Keep it up.':'Good pace. Add some protein.'}
  buddy(m);$('say').textContent=t;
}
/* XP: earned from logging, water and quests across all days */
function lvlNeed(L){return 50*L*(L+1)}
function questList(k){var list=dayList(k),s=sum(list),P=plan(),g=P.water,gl=Math.round((+S.water[k]||0)/250);
  return[['Log 4 foods',list.length,4,20,'pen','acc'],['Hit '+P.p+' g protein',s.p,P.p,30,'bolt','pro'],['Drink '+g+' glasses',gl,g,20,'drop','water']]}
function xpInfo(){var x=0,days={};Object.keys(byDay()).forEach(function(k){days[k]=1});Object.keys(S.water||{}).forEach(function(k){days[k]=1});
  Object.keys(days).forEach(function(k){x+=Math.min(dayList(k).length,12)*10+Math.min(Math.round((+S.water[k]||0)/250),12)*2;questList(k).forEach(function(q){if(q[1]>=q[2])x+=q[3]})});
  var L=1;while(x>=lvlNeed(L))L++;var lo=lvlNeed(L-1),hi=lvlNeed(L);return{xp:x,lv:L,f:(x-lo)/(hi-lo),to:hi-x}}
function xpPop(t){var d=document.createElement('div');d.className='xpop';d.textContent=t;document.body.appendChild(d);setTimeout(function(){d.remove()},1350)}
var lastXP=null;
function renderToday(){
  if(!$('ring'))buildToday();
  var t=today(),isT=viewDate===t,d=pd(viewDate),nm=S.profile&&S.profile.name?S.profile.name.split(' ')[0]:'';
  $('tTitle').textContent=isT?(nm||'Today'):viewDate===sh(t,-1)?'Yesterday':d.toLocaleDateString(LOC,{weekday:'long'});
  $('tDate').textContent=isT?greet():d.toLocaleDateString(LOC,{weekday:'long',day:'numeric',month:'long'});
  $('m-today').textContent=isT?'Today':$('tTitle').textContent;
  $('tGo').hidden=isT;
  $('tStreakN').textContent=streak();
  var X=xpInfo();$('tLv').textContent=X.lv;$('xpT').textContent=fmt(X.xp)+' XP';$('xpN').textContent=fmt(X.to)+' XP to level '+(X.lv+1);
  var xb=$('xpB');requestAnimationFrame(function(){xb.style.transform='scaleX('+X.f.toFixed(3)+')'});
  if(lastXP!==null&&X.xp>lastXP.xp)xpPop('+'+(X.xp-lastXP.xp)+' XP');
  if(lastXP!==null&&X.lv>lastXP.lv){setTimeout(function(){try{confetti()}catch(e){}hap('success');toast('Level up! You’re now level '+X.lv)},500)}
  lastXP=X;
  renderWeek();
  var list=dayList(viewDate),s=sum(list),P=plan(),B=budget(viewDate),left=B-s.k,over=left<0;
  countTo($('hLeft'),Math.abs(left));countTo($('hEaten'),s.k);countTo($('hGoal'),B);
  $('hLbl').textContent=over?'kcal over':'kcal left';$('ring').classList.toggle('over',over);
  setRing('rk',s.k/B);setRing('rp',s.p/P.p);setRing('rc',s.c/P.c);setRing('rf',s.f/P.f);
  ['p','c','f'].forEach(function(m){var v=s[m],tg=P[m];countTo($(m+'V'),v);$(m+'T').textContent='of '+fmt(tg)+' g';$(m+'P').textContent=Math.round(v/tg*100)+'%';
    var b=$(m+'B');requestAnimationFrame(function(){b.style.transform='scaleX('+Math.min(1,v/tg).toFixed(3)+')'})});
  countTo($('fiV'),s.fi);$('fiT').textContent='/'+fmt(P.fi)+'g';
  /* the protein, carb and fat bars stop at 100%, so mark when they are over */
  ['p','c','f'].forEach(function(m){var b=$(m+'B');if(b)b.style.background=s[m]>P[m]*1.1&&m!=='p'?'var(--bad)':'var(--'+{p:'pro',c:'carb',f:'fat'}[m]+')'});
  budSay(s,P,B,list,isT);
  var Q=questList(viewDate),qh='',dn=0;
  Q.forEach(function(q){var ok=q[1]>=q[2];if(ok)dn++;
    qh+='<div class="qst'+(ok?' done':'')+'"><span class="qi">'+ico(ok?'check':q[4])+'</span><span class="qt"><b>'+q[0]+'</b><small>'+fmt(Math.min(q[1],q[2]))+' of '+fmt(q[2])+'</small><div class="qb"><i style="width:'+Math.min(100,q[1]/q[2]*100).toFixed(1)+'%"></i></div></span><span class="qx">+'+q[3]+' XP</span></div>'});
  $('quests').innerHTML=qh;$('qS').textContent=dn+' of 3';
  $('logN').textContent=fmt(s.k)+' kcal';
  renderActivity();renderWater();renderFast();renderMeals(list);updateBell();liveBudget();liveFast();
}
function renderActivity(){
  var t=today(),isT=viewDate===t,h=S.health,html;
  var steps=isT&&h.stepsDay===t?h.steps:(h.days&&h.days[viewDate]?h.days[viewDate].steps:null);
  var act=isT&&h.activeDay===t?h.active:(h.days&&h.days[viewDate]?h.days[viewDate].active:null);
  var on=NATIVE&&(S.prefs.health||S.prefs.shortcut||S.prefs.motion===true);
  /* Android has no step source in Fuel yet: hide the section instead of offering a button that can't work */
  var sec=$('actTiles');if(sec){var hd=sec.previousElementSibling;var hide=NATIVE&&!IOS;sec.hidden=hide;if(hd)hd.hidden=hide;if(hide)return}
  if(!on){
    var msg=!NATIVE?'Steps are counted automatically in the iPhone app':S.prefs.motion==='denied'?'Motion & Fitness is off. Tap to fix':'Tap to count steps automatically';
    html='<button class="at wide press" id="'+(S.prefs.motion==='denied'?'mdCta':'hkCta')+'"><span class="qi">'+ico('steps')+'</span><span>'+msg+'</span>'+ico('chev','chev')+'</button>';
  }else{
    var sf=steps==null?0:Math.min(1,steps/10000);
    html='<div class="acts"><div class="at"><small>'+ico('steps')+'Steps</small><b class="num">'+(steps==null?'—':fmt(steps))+'<em> /10k</em></b><div class="br"><i style="width:'+(sf*100).toFixed(1)+'%"></i></div></div>'+
      '<div class="at"><small>'+ico('fire')+'Burned</small><b class="num">'+(act==null?'—':fmt(act))+'<em> kcal</em></b><div class="br"><i style="width:'+Math.min(100,(act||0)/4).toFixed(1)+'%"></i></div></div></div>';
  }
  $('actTiles').innerHTML=html;
  var c=$('hkCta');if(c)c.onclick=function(){if(!NATIVE)return;hap('light');if(S.prefs.hkBlocked||!S.prefs.health)syncMotion(true);else connectHealth()};
  var md=$('mdCta');if(md)md.onclick=function(){hap('light');motionDeniedSheet()};
}
function heartSvg(){return'<svg viewBox="0 0 24 24" width="26" height="26"><path d="M12 21s-8-5-8-11a4.5 4.5 0 018-3 4.5 4.5 0 018 3c0 6-8 11-8 11z" fill="currentColor"/></svg>'}
function renderWater(){
  var ml=+S.water[viewDate]||0,g=plan().water,n=Math.round(ml/250),cells=Math.max(g,n),box=$('wDots');
  if(box.children.length!==cells){var h='';for(var i=0;i<cells;i++)h+='<button class="gl" data-gl="'+i+'" aria-label="Glass '+(i+1)+'"><i></i></button>';box.innerHTML=h}
  [].forEach.call(box.children,function(el,i){el.classList.toggle('f',i<n)});
  $('wSub').textContent=r1(ml/1000)+' of '+r1(g*0.25)+' L';
  $('wTxt').innerHTML='<b>'+n+'</b> of '+g+' glasses · 250 ml each';
}
var flashId=null;
function renderMeals(list){
  var h='';
  MEALS.forEach(function(m){
    var items=list.filter(function(e){return e.meal===m[0]}).sort(function(a,b){return a.ts-b.ts}),mt=sum(items);
    h+='<div class="mh3"><h3>'+m[1]+'</h3>'+(items.length?'<span class="kc num"><b>'+fmt(mt.k)+'</b> kcal</span>':'')+'<button class="ad press" data-add="'+m[0]+'" aria-label="Add to '+m[1]+'">'+ico('plus')+'</button></div>';
    if(!items.length)h+='<div class="mempty">Nothing yet</div>';
    items.forEach(function(e){
      var t=tot(e),amt=e.label?e.label+(e.unit==='g'?' · '+fmt(e.qty)+' g':''):e.unit==='g'?fmt(e.qty)+' g':(e.qty===1?'':r1(e.qty)+' × ')+e.unit;
      h+='<button class="en3'+(e.id===flashId?' new':'')+'" data-ed="'+esc(e.id)+'"><span class="n">'+esc(e.name)+(e.src==='ai'?'<span class="tag">AI</span>':'')+'<small>'+esc(amt)+' · P '+fmt(t.p)+' C '+fmt(t.c)+' F '+fmt(t.f)+'</small></span><span class="k">'+fmt(t.k)+'</span></button>';
    });
  });
  $('meals').innerHTML=h;flashId=null;
}

/* =========================================================
   PROGRESS
   ========================================================= */
var calRange=7,wRange=30;
function segHTML(id,opts,cur){return'<div class="seg" id="'+id+'"><span class="pill"></span>'+opts.map(function(o){return'<button data-v="'+o[0]+'" class="'+(o[0]==cur?'on':'')+'">'+o[1]+'</button>'}).join('')+'</div>'}
function placePills(root){
  (root||document).querySelectorAll('.seg').forEach(function(s){var on=s.querySelector('button.on'),p=s.querySelector('.pill');if(on&&p){p.style.width=on.offsetWidth+'px';p.style.transform='translateX('+(on.offsetLeft-2)+'px)'}});
}
function renderProgress(){
  var t=today(),P=plan(),days=[],i;
  for(i=calRange-1;i>=0;i--)days.push(sh(t,-i));
  var vals=days.map(function(k){return sum(dayList(k))});
  var logged=vals.filter(function(v){return v.k>0});
  var avg=logged.length?logged.reduce(function(a,v){return a+v.k},0)/logged.length:0;
  var onT=logged.filter(function(v){return Math.abs(v.k-P.kcal)<=P.kcal*0.1}).length;
  var aP=logged.length?logged.reduce(function(a,v){return a+v.p},0)/logged.length:0,aC=logged.length?logged.reduce(function(a,v){return a+v.c},0)/logged.length:0,aF=logged.length?logged.reduce(function(a,v){return a+v.f},0)/logged.length:0;
  var wDays=days.filter(function(k){return S.water[k]>0});
  var avgW=wDays.length?wDays.reduce(function(a,k){return a+S.water[k]},0)/wDays.length:0;
  var mk=aP*4+aC*4+aF*9||1;
  var h='<div class="lt"><div><small>'+(logged.length?logged.length+' days logged':'Start logging to see trends')+'</small><h1>Progress</h1></div></div>'+
  '<div class="card"><div class="ch"><h2>Calories</h2>'+segHTML('segCal',[[7,'7D'],[30,'30D']],calRange)+'</div>'+
    '<div class="big"><b class="num">'+fmt(avg)+'</b><span>avg kcal a day</span></div><div class="sub" style="margin:4px 0 10px">Goal '+fmt(P.kcal)+' · '+onT+' of '+logged.length+' days within 10%</div>'+calChart(days,vals,P.kcal)+'</div>'+
  '<div class="tiles">'+
    tile('fire','','Streak',streak(),'days','Days in a row with food logged')+
    tile('target','','On target',onT,'days','Within 10% of your goal')+
    tile('bolt','','Protein',aP,'g','Average a day · goal '+P.p+' g')+
    tile('drop','','Water',avgW/1000,'L','Average a day',1)+
  '</div>'+
  '<div class="card"><div class="ch"><h2>Macro balance</h2><span class="sub">'+calRange+'-day average</span></div>'+
    (logged.length?'<div class="macbar">'+
      '<i style="flex:'+(aP*4/mk)+';background:var(--pro)"></i><i style="flex:'+(aC*4/mk)+';background:var(--carb)"></i><i style="flex:'+(aF*9/mk)+';background:var(--fat)"></i></div>':'<div class="macbar" style="background:var(--trk)"></div>')+
    '<div class="g3" style="text-align:center">'+
      mrow('Protein','pro',aP*4/mk,P.p*4/P.kcal)+mrow('Carbs','carb',aC*4/mk,P.c*4/P.kcal)+mrow('Fat','fat',aF*9/mk,P.f*9/P.kcal)+'</div></div>'+
  '<button class="card press" id="toBody" style="display:flex;align-items:center;gap:14px;text-align:left;width:100%"><span class="circ">'+ico('scale')+'</span><span style="flex:1;min-width:0"><b style="display:block;font-size:16px;font-weight:600">Weight '+(currentWeight()?'<span class="num">'+r1(currentWeight())+'</span> kg':'not logged')+'</b><span class="sub">'+weightSummary()+'</span></span>'+ico('chev','chev')+'</button>';
  $('progress').innerHTML=h;placePills($('progress'));
  $('segCal').onclick=function(e){var b=e.target.closest('button');if(!b)return;hap('tick');calRange=+b.getAttribute('data-v');renderProgress()};
  $('toBody').onclick=function(){hap('light');go('body')};
}
function tile(icon,col,label,val,unit,note,dec){return'<div class="tile"><span class="tl">'+ico(icon)+label+'</span><b class="num">'+(dec?r1(val):fmt(val))+'<span> '+unit+'</span></b><span class="note">'+note+'</span></div>'}
function mrow(n,col,v,t){return'<div class="mrow"><b class="num">'+Math.round(v*100)+'%</b><div class="sub" style="font-size:12px;display:flex;align-items:center;justify-content:center;gap:5px"><i style="width:8px;height:8px;border-radius:2px;background:var(--'+col+')"></i>'+n+'</div><div class="lab" style="margin-top:2px">goal '+Math.round(t*100)+'%</div></div>'}
function weightSummary(){var l=weightList();if(l.length<2)return'Log your weight to track the trend';var d=l[l.length-1].kg-startWeight();return(d<=0?'Down ':'Up ')+r1(Math.abs(d))+' kg since you started'}
function calChart(days,vals,goal){
  /* the goal label sits in its own band above the bars so it never covers them */
  var W=340,H=184,top=24,bot=22,ph=H-top-bot,n=days.length,gap=n>10?3:8,bw=(W-gap*(n-1))/n,t=today();
  var mx=Math.max(goal*1.25,Math.max.apply(null,vals.map(function(v){return v.k})));
  var y=function(v){return top+ph-v/mx*ph};
  var s='<svg class="chart" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Calories by day">';
  s+='<line class="grid" x1="0" x2="'+W+'" y1="'+(top+ph)+'" y2="'+(top+ph)+'"/><g class="bars">';
  days.forEach(function(k,i){
    var v=vals[i].k,x=i*(bw+gap),bh=v>0?Math.max(4,v/mx*ph):2;
    s+='<rect x="'+x.toFixed(1)+'" y="'+(top+ph-bh).toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+bh.toFixed(1)+'" rx="'+Math.min(3,bw/2).toFixed(1)+'" class="'+(v===0?'b-none':v>goal*1.05?'b-over':k===t?'b-today':'b-on')+'" style="animation-delay:'+(i*(n>10?12:40))+'ms"/>';
    if(n<=10||i%5===4||i===n-1)s+='<text x="'+(x+bw/2).toFixed(1)+'" y="'+(H-5)+'" text-anchor="middle">'+(n<=10?pd(k).toLocaleDateString(LOC,{weekday:'short'}).slice(0,2):pd(k).getDate())+'</text>';
  });
  var gy=y(goal);
  s+='</g><line class="goal" x1="0" x2="'+W+'" y1="'+gy.toFixed(1)+'" y2="'+gy.toFixed(1)+'"/><line class="goal" x1="0" x2="16" y1="10" y2="10"/><text x="22" y="13.5">GOAL '+fmt(goal)+' KCAL</text></svg>';
  return s;
}

/* =========================================================
   BODY
   ========================================================= */
function renderBody(){
  var p=S.profile||{},cur=currentWeight(),st=startWeight(),tg=+p.target,b=bmi(),E=eta(),P=plan();
  var d=cur-st,prog=0;
  if(tg&&p.goal!=='maintain'&&st!==tg)prog=clamp((st-cur)/(st-tg),0,1);
  var h='<div class="lt"><div><small>'+(p.goal==='lose'?'Goal: lose weight':p.goal==='gain'?'Goal: gain weight':'Goal: maintain')+'</small><h1>Body</h1></div><button class="circ press" id="bAdd" aria-label="Log weight">'+ico('plus')+'</button></div>'+
  '<div class="card"><div class="sub">Current weight</div><div class="big" style="margin-top:2px"><b class="num" id="bCur">'+(cur?r1(cur):'—')+'</b><span>kg</span>'+
    (weightList().length>1&&Math.abs(d)>=0.05?'<span class="delta '+(d<0?(p.goal==='gain'?'up':'dn'):(p.goal==='gain'?'dn':'up'))+' num">'+(d<0?'↓ ':'↑ ')+r1(Math.abs(d))+' kg</span>':'')+'</div>'+
    (tg&&p.goal!=='maintain'?'<div class="prog"><i id="bProg"></i></div><div class="pl num"><span>Start '+r1(st)+' kg</span><span>'+Math.round(prog*100)+'%</span><span>Goal '+r1(tg)+' kg</span></div>'+
      '<div class="sub" style="margin-top:10px">'+(E&&E.done?'🎉 You reached your goal weight.':E?'At '+p.pace+' kg a week you reach it around <b style="color:var(--ink)">'+E.date.toLocaleDateString(LOC,{day:'numeric',month:'short',year:'numeric'})+'</b>.':'')+'</div>':'')+
    '<button class="btn press" id="bLog" style="margin-top:14px">Log weight</button></div>'+
  '<div class="card"><div class="ch"><h2>Weight trend</h2>'+segHTML('segW',[[30,'1M'],[90,'3M'],[180,'6M'],[9999,'All']],wRange)+'</div>'+weightChart()+'</div>'+
  '<div class="card"><div class="ch"><h2>BMI</h2><span class="num" style="font-weight:750;color:'+(b?bmiCat(b)[1]:'var(--ink3)')+'">'+(b?r1(b)+' · '+bmiCat(b)[0]:'Add height')+'</span></div>'+
    '<div class="bmi"><i id="bmiDot" style="left:0%"></i></div><div class="num" style="position:relative;height:14px;font-size:11px;color:var(--ink3)">'+[[15,0],[18.5,14],[25,40],[30,60],[40,100]].map(function(x){return'<span style="position:absolute;left:'+x[1]+'%;transform:translateX('+(x[1]===0?'0':x[1]===100?'-100%':'-50%')+')">'+x[0]+'</span>'}).join('')+'</div>'+
    '<p class="hint" style="margin-top:10px">BMI ignores muscle mass, so treat it as a rough guide. For people of South and East Asian descent, many doctors use 23 as the upper healthy limit.</p></div>'+
  '<div class="tiles">'+
    tile('body','','Height',+p.height||0,'cm',p.height?ftIn(p.height):'Set in your plan')+
    tile('target','','Goal weight',tg||cur||0,'kg',p.goal==='maintain'?'Maintaining':'Target',1)+
    tile('fire','','Maintenance',P.tdee,'kcal','Calories to stay the same')+
    tile('bolt','','Base burn',P.bmr,'kcal','At complete rest (BMR)')+
  '</div>'+
  '<div class="card"><div class="ch"><h2>History</h2><span class="sub">'+weightList().length+' entries</span></div><div class="list" id="wHist">'+weightHistory()+'</div></div>';
  $('body').innerHTML=h;placePills($('body'));
  requestAnimationFrame(function(){requestAnimationFrame(function(){
    var bp=$('bProg');if(bp)bp.style.transform='scaleX('+prog.toFixed(3)+')';
    if(b)$('bmiDot').style.left=clamp((b-15)/25*100,0,100)+'%';
  })});
  $('bLog').onclick=$('bAdd').onclick=function(){hap('light');logWeight()};
  $('segW').onclick=function(e){var bt=e.target.closest('button');if(!bt)return;hap('tick');wRange=+bt.getAttribute('data-v');renderBody()};
  $('wHist').onclick=function(e){var r=e.target.closest('[data-wd]');if(r){hap('light');weightEntrySheet(r.getAttribute('data-wd'))}};
}
/* 177.8 cm used to show as "5 ft 12 in"; carry the 12 inches into feet */
function ftIn(cm){var t=Math.round(cm/2.54),f=Math.floor(t/12);return f+' ft '+(t-f*12)+' in'}
function weightHistory(){
  var l=weightList().reverse().slice(0,20);
  if(!l.length)return'<p class="hint">No weigh-ins yet. Weigh yourself in the morning, before eating, for the steadiest numbers.</p>';
  return l.map(function(w,i){var prev=l[i+1],d=prev?w.kg-prev.kg:0;
    return'<button class="row press" data-wd="'+w.d+'"><span class="rl"><b>'+pd(w.d).toLocaleDateString(LOC,{weekday:'short',day:'numeric',month:'short'})+'</b><small>'+(w.src==='health'?'From Apple Health':'Logged in Fuel')+'</small></span><span class="rv num">'+r1(w.kg)+' kg</span>'+
      (prev&&Math.abs(d)>=0.05?'<span class="num" style="font-size:12px;width:52px;text-align:right;color:var(--ink3)">'+(d<0?'−':'+')+r1(Math.abs(d))+'</span>':'<span style="width:52px"></span>')+'</button>'}).join('');
}
function smoothPath(pts){
  if(pts.length<2)return'';
  var d='M'+pts[0][0].toFixed(1)+','+pts[0][1].toFixed(1);
  for(var i=0;i<pts.length-1;i++){
    var p0=pts[i-1]||pts[i],p1=pts[i],p2=pts[i+1],p3=pts[i+2]||p2;
    var c1x=p1[0]+(p2[0]-p0[0])/6,c1y=p1[1]+(p2[1]-p0[1])/6,c2x=p2[0]-(p3[0]-p1[0])/6,c2y=p2[1]-(p3[1]-p1[1])/6;
    d+='C'+c1x.toFixed(1)+','+c1y.toFixed(1)+' '+c2x.toFixed(1)+','+c2y.toFixed(1)+' '+p2[0].toFixed(1)+','+p2[1].toFixed(1);
  }
  return d;
}
function weightChart(){
  var all=weightList(),t=today(),from=wRange>9000?(all[0]?all[0].d:t):sh(t,-wRange);
  var l=all.filter(function(w){return w.d>=from});
  if(l.length<2)return'<p class="hint" style="padding:30px 0;text-align:center">Log at least two weigh-ins to see your trend line.</p>';
  var tg=S.profile&&S.profile.goal!=='maintain'?+S.profile.target:0;
  var W=340,H=180,top=14,bot=22,left=0,right=44,ph=H-top-bot,pw=W-left-right;
  var span=Math.max(1,daysBetween(l[0].d,l[l.length-1].d));
  var ks=l.map(function(w){return w.kg});if(tg)ks.push(tg);
  var mn=Math.min.apply(null,ks)-0.8,mx=Math.max.apply(null,ks)+0.8;
  var X=function(d){return left+daysBetween(l[0].d,d)/span*pw},Y=function(v){return top+(mx-v)/(mx-mn)*ph};
  var ema=[],a=0.25;l.forEach(function(w,i){ema.push(i?ema[i-1]+a*(w.kg-ema[i-1]):w.kg)});
  var pts=l.map(function(w,i){return[X(w.d),Y(ema[i])]});
  var path=smoothPath(pts),len=Math.round(pw*2.2);
  var s='<svg class="chart" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Weight trend">';
  /* axis numbers live in the right-hand gutter, clear of the line */
  [0,.5,1].forEach(function(f){var v=mx-(mx-mn)*f,yy=top+ph*f;s+='<line class="grid" x1="0" x2="'+pw+'" y1="'+yy.toFixed(1)+'" y2="'+yy.toFixed(1)+'"/><text x="'+W+'" y="'+(yy+3.5).toFixed(1)+'" text-anchor="end">'+r1(v).toFixed(1)+'</text>'});
  if(tg)s+='<line class="goal acc" x1="0" x2="'+pw+'" y1="'+Y(tg).toFixed(1)+'" y2="'+Y(tg).toFixed(1)+'"/><text class="lbl acc" x="4" y="'+(Y(tg)+(Y(tg)<top+12?12:-5)).toFixed(1)+'">GOAL '+r1(tg)+'</text>';
  s+='<path class="warea" d="'+path+'L'+pts[pts.length-1][0].toFixed(1)+','+(top+ph)+'L'+pts[0][0].toFixed(1)+','+(top+ph)+'Z"/>';
  l.forEach(function(w){s+='<circle class="wdot" cx="'+X(w.d).toFixed(1)+'" cy="'+Y(w.kg).toFixed(1)+'" r="2.2"/>'});
  s+='<path class="draw wline" style="--len:'+len+'" d="'+path+'" fill="none" stroke-width="2.2" stroke-linecap="round"/>';
  var lp=pts[pts.length-1];s+='<circle class="wlast" cx="'+lp[0].toFixed(1)+'" cy="'+lp[1].toFixed(1)+'" r="5" stroke-width="3"/>';
  s+='<text x="0" y="'+(H-4)+'">'+pd(l[0].d).toLocaleDateString(LOC,{day:'numeric',month:'short'})+'</text><text x="'+pw+'" y="'+(H-4)+'" text-anchor="end">'+pd(l[l.length-1].d).toLocaleDateString(LOC,{day:'numeric',month:'short'})+'</text></svg>';
  return s+'<p class="hint" style="margin-top:6px">The line smooths out daily water swings. Dots are your weigh-ins.</p>';
}

/* =========================================================
   PROFILE
   ========================================================= */
function renderProfile(){
  var p=S.profile||{},P=plan(),key=getKey();
  var goalTxt=p.goal==='lose'?'Losing '+p.pace+' kg a week':p.goal==='gain'?'Gaining '+p.pace+' kg a week':'Maintaining weight';
  var h='<div class="lt"><div><small>Fuel</small><h1>Profile</h1></div></div>'+
  '<div class="card"><div class="me"><span class="av">'+esc((p.name||'You').trim().charAt(0).toUpperCase())+'</span><div style="flex:1;min-width:0"><b style="font-size:20px;display:block">'+esc(p.name||'You')+'</b><span class="sub">'+goalTxt+' · '+(p.age||'—')+' yrs · '+(p.height||'—')+' cm</span></div></div>'+
    '<div class="plan"><div><b class="num" style="color:var(--acc)">'+fmt(P.kcal)+'</b><small>kcal</small></div><div><b class="num">'+P.p+'g</b><small>Protein</small></div><div><b class="num">'+P.c+'g</b><small>Carbs</small></div><div><b class="num">'+P.f+'g</b><small>Fat</small></div></div>'+
    '<div class="g2" style="margin-top:12px"><button class="btn2 press" id="pfEdit">Edit plan</button><button class="btn2 press" id="pfCustom">'+(P.custom?'Custom targets':'Set targets')+'</button></div></div>';
  h+=themeCard();
  if(IOS){
    if(S.prefs.hkBlocked&&!S.prefs.health){
      h+='<div class="card"><div class="hk"><span class="circ" style="width:44px;height:44px;border-radius:12px">'+ico('steps')+'</span><div style="flex:1"><b style="display:block;font-size:17px">Activity</b><span class="status '+(S.prefs.motion===true?'ok':'off')+'">'+(S.prefs.motion===true?'Steps counted automatically'+(S.health.motionAt?' \u00b7 '+timeAgo(S.health.motionAt):''):S.prefs.motion==='denied'?'Motion & Fitness is off':'Not started')+'</span></div>'+(S.prefs.motion===true?'<button class="circ press" id="pfMo" aria-label="Refresh steps">'+ico('sync')+'</button>':'')+'</div>'+
        '<div class="list" style="margin-top:8px">'+swRow('addExercise','Add exercise calories','Calories burned walking raise today\u2019s budget')+'</div>'+
        '<p class="hint" style="margin:8px 0 12px">Steps come straight from your iPhone\u2019s motion sensor, the same source Apple Health uses, with no setup. Burned calories are estimated from distance and your weight.</p>'+
        (S.prefs.motion===true?'':'<button class="btn press" id="pfMoOn">'+(S.prefs.motion==='denied'?'Fix permission':'Count my steps')+'</button>')+
        '<button class="link" id="pfSC" style="margin-top:6px">Wear an Apple Watch or use a smart scale? Optional shortcut</button></div>';
    }else
    h+='<div class="card"><div class="hk"><span class="ico">'+heartSvg()+'</span><div style="flex:1"><b style="display:block;font-size:17px">Apple Health</b><span class="status '+(S.prefs.health?'ok':'off')+'">'+(S.prefs.health?'Connected'+(S.lastSync?' · synced '+timeAgo(S.lastSync):''):'Not connected')+'</span></div>'+
      (S.prefs.health?'<button class="circ press" id="pfSync" aria-label="Sync now">'+ico('sync')+'</button>':'')+'</div>'+
      (S.prefs.health?'<div class="list" style="margin-top:8px">'+
        swRow('writeFood','Save meals to Health','Adds calories you log as Dietary Energy')+
        swRow('addExercise','Add exercise calories','Active calories raise today’s budget')+'</div>'+
        '<p class="hint" style="margin-top:8px">Fuel reads steps, active calories, weight and height, and saves your weigh-ins and water. If you use Google Fit or a smartwatch, connect it to Apple Health and Fuel will see that data too.</p>'
      :'<p class="hint" style="margin:10px 0 12px">Bring in steps, burned calories, weight and height, and send your weigh-ins, water and meals back. Works with data from Google Fit, Fitbit or any watch that syncs to Apple Health.</p><button class="btn press" id="pfHK">Connect Apple Health</button>')+
    '</div>';
  }
  if(IOS)h+='<div class="card"><div class="ch" style="margin-bottom:4px"><div><h2>Dynamic Island</h2><span class="sub">Also on the Lock Screen</span></div></div><div class="list">'+
    swRow('live','Calories left','Live ring and kcal left, updated as you log')+
    swRow('liveFast','Fasting timer','Counts up while you fast, even with Fuel closed')+'</div>'+
    '<p class="hint" style="margin-top:8px">If nothing shows, check Settings → Fuel → Live Activities is on. iOS hides them after about 8 hours; opening Fuel brings them back.</p></div>';
  if(NATIVE)h+=remindersCard();
  h+=badgesCard();
  h+='<div class="card"><div class="ch"><div><h2>AI food lookup</h2><span class="sub">'+(sampleFn?'Using your Claude account':key?(key.indexOf('sk-ant-')===0?'Using your Anthropic key':'Using your Gemini key'):cloudOn()?'Fuel AI \u00b7 free, no key needed':'Off')+'</span></div>'+
    '<span class="status '+(aiReady()?'ok':'off')+'">'+(aiReady()?'On':'Off')+'</span></div>'+
    (sampleFn||key?'':'<div class="list">'+swRow('cloudAI','Fuel AI','Works out foods that aren\u2019t in the database, and reads meal photos. Only the food text or photo is sent.')+'</div>')+
    (sampleFn?'':'<button class="btn2 press" id="pfKey" style="margin-top:8px">'+(key?'Change your key':'Use my own Gemini key (optional)')+'</button>')+'</div>'+
  '<div class="card list">'+
    '<button class="row press" id="pfExport"><span class="rl"><b>Back up my data</b><small>A file or text with all your logs</small></span>'+ico('chev','chev')+'</button>'+
    '<button class="row press" id="pfRestore"><span class="rl"><b>Restore from backup</b><small>Move your data from another phone or PC</small></span>'+ico('chev','chev')+'</button>'+
    '<button class="row press" id="pfReset"><span class="rl"><b style="color:var(--bad)">Erase everything</b><small>Food, weight, water and plan on this phone</small></span>'+ico('chev','chev')+'</button>'+
  '</div>'+
  '<p class="hint" style="text-align:center;padding:4px 0 10px">Food values: USDA FoodData Central and IFCT 2017. Plan: Mifflin–St Jeor. Estimates, not medical advice.</p>';
  $('profile').innerHTML=h;
  $('pfEdit').onclick=function(){hap('light');openOnboarding(1)};
  placePills($('profile'));
  $('thg').onclick=function(e){var b=e.target.closest('[data-th]');if(!b)return;hap('medium');S.prefs.theme=b.getAttribute('data-th');save();applyTheme();$('thg').querySelectorAll('.thb').forEach(function(x){x.setAttribute('aria-pressed',x===b)});var sb=$('thg').parentNode.querySelector('.sub');if(sb)sb.textContent=themeNow()[1]+' \u00b7 one signal colour, everything else calm'};
  $('pfCustom').onclick=function(){hap('light');customSheet()};
  if($('pfHK'))$('pfHK').onclick=function(){hap('light');connectHealth()};
  if($('pfSync'))$('pfSync').onclick=function(){hap('light');syncHealth(true)};
  if($('pfSC'))$('pfSC').onclick=function(){hap('light');shortcutGuide()};
  if($('pfMo'))$('pfMo').onclick=function(){hap('light');syncMotion(true)};
  if($('pfMoOn'))$('pfMoOn').onclick=function(){hap('light');if(S.prefs.motion==='denied')motionDeniedSheet();else syncMotion(true)};
  if($('pfKey'))$('pfKey').onclick=function(){hap('light');keySheet()};
  $('pfExport').onclick=function(){hap('light');exportData()};
  bindBadges($('profile'));bindReminders($('profile'));
  $('pfReset').onclick=function(){hap('warning');resetSheet()};
  $('pfRestore').onclick=function(){hap('light');restoreSheet()};
  $('profile').querySelectorAll('.sw').forEach(function(sw){sw.onclick=function(){var k=sw.getAttribute('data-pref');S.prefs[k]=!S.prefs[k];sw.setAttribute('aria-checked',S.prefs[k]);hap('medium');save();if(k==='addExercise')renderToday();if(k==='live')liveBudget(true);if(k==='cloudAI')setTimeout(renderProfile,250);if(k==='liveFast'){liveFastKey='?';liveFast()}}});
}
function swRow(k,t,s){return'<div class="row"><span class="rl"><b>'+t+'</b><small>'+s+'</small></span><button class="sw" role="switch" data-pref="'+k+'" aria-checked="'+!!S.prefs[k]+'" aria-label="'+t+'"></button></div>'}
function timeAgo(ts){var m=Math.round((Date.now()-ts)/60000);return m<1?'just now':m<60?m+' min ago':Math.round(m/60)+' h ago'}

/* =========================================================
   NAVIGATION
   ========================================================= */
var cur='today',quietT=null;
var RENDER={today:renderToday,progress:renderProgress,body:renderBody,profile:renderProfile};
function go(tab){
  if(tab===cur){var sc=$('p-'+tab).querySelector('.scroll');sc.scrollTo({top:0,behavior:'smooth'});return}
  var ORDER=['today','progress','body','profile'],dir=ORDER.indexOf(tab)>ORDER.indexOf(cur)?1:-1;
  var prev=$('p-'+cur),next=$('p-'+tab);cur=tab;
  document.querySelectorAll('.tb').forEach(function(b){b.classList.toggle('on',b.getAttribute('data-tab')===tab)});placeTabPill();
  next.classList.remove('quiet');RENDER[tab]();
  next.classList.remove('toL','toR','fromL','fromR');next.classList.add(dir>0?'fromR':'fromL');
  void next.offsetWidth;
  prev.classList.add(dir>0?'toL':'toR');prev.classList.remove('on');
  next.classList.add('on');next.classList.remove('fromR','fromL');
  setTimeout(function(){prev.classList.remove('toL','toR')},420);
  clearTimeout(quietT);quietT=setTimeout(function(){next.classList.add('quiet')},800);
}
function refresh(){dirty();RENDER[cur]();if(cur!=='today')renderToday()}
document.querySelectorAll('.tb').forEach(function(b){b.onclick=function(){hap('tick');go(b.getAttribute('data-tab'))}});
function placeTabPill(){var on=document.querySelector('.tb.on'),p=$('tabPill');if(!on||!p)return;var w=Math.min(on.offsetWidth-6,74);p.style.width=w+'px';p.style.transform='translateX('+(on.offsetLeft+(on.offsetWidth-w)/2)+'px)'}
requestAnimationFrame(placeTabPill);window.addEventListener('resize',placeTabPill);
document.querySelectorAll('.page').forEach(function(pg){
  var sc=pg.querySelector('.scroll'),ticking=false;
  sc.addEventListener('scroll',function(){if(ticking)return;ticking=true;requestAnimationFrame(function(){pg.classList.toggle('scrolled',sc.scrollTop>44);ticking=false})},{passive:true});
});

/* =========================================================
   SHEET
   ========================================================= */
var sheetOpen=false,sheetOnClose=null;
function openSheet(title,html,mount,onClose){
  var wasOpen=sheetOpen;
  $('shT').textContent=title;$('shB').innerHTML=html;$('shB').scrollTop=0;
  sheetOnClose=onClose||null;
  if(!wasOpen){sheetOpen=true;$('sheet').style.visibility='visible';requestAnimationFrame(function(){$('scrim').classList.add('on');$('sheet').classList.add('on')})}
  else{$('shB').animate&&$('shB').animate([{opacity:0,transform:'translateX(18px)'},{opacity:1,transform:'none'}],{duration:320,easing:'cubic-bezier(.32,.72,0,1)'})}
  if(mount)mount($('shB'));
}
function closeSheet(){
  if(!sheetOpen)return;sheetOpen=false;
  var sht=$('sheet');sht.classList.remove('on','drag');setTimeout(function(){if(!sheetOpen)sht.classList.remove('full')},500);sht.style.transform='';$('scrim').classList.remove('on');$('fab').classList.remove('open');
  if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
  var cb=sheetOnClose;sheetOnClose=null;if(cb)cb();
  setTimeout(function(){if(!sheetOpen){sht.style.visibility='';$('shB').innerHTML=''}},520);
}
$('shX').onclick=function(){hap('light');closeSheet()};
$('scrim').onclick=closeSheet;
(function(){
  var sht=$('sheet'),y0=0,dy=0,t0=0,on=false;
  function down(e){if(e.target.closest('.x'))return;on=true;y0=e.clientY;dy=0;t0=performance.now();sht.classList.add('drag');try{e.target.setPointerCapture(e.pointerId)}catch(x){}}
  function move(e){if(!on)return;dy=Math.max(0,e.clientY-y0);var r=dy<0?dy/3:dy;sht.style.transform='translate3d(0,'+r+'px,0)';$('scrim').style.opacity=String(Math.max(0,1-dy/400))}
  function up(){if(!on)return;on=false;sht.classList.remove('drag');$('scrim').style.opacity='';var v=dy/Math.max(1,performance.now()-t0);
    if(dy>110||v>0.65){hap('light');closeSheet()}else sht.style.transform='';}
  ['.grab','.sh'].forEach(function(sel){var el=sht.querySelector(sel);el.addEventListener('pointerdown',down);el.addEventListener('pointermove',move);el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up)});
})();

/* toast */
var toastT=null;
function toast(msg,undo){
  $('toastMsg').textContent=msg;$('toastUndo').hidden=!undo;
  var t=$('toast');t.classList.add('on');
  $('toastUndo').onclick=function(){t.classList.remove('on');hap('light');if(undo)undo()};
  clearTimeout(toastT);toastT=setTimeout(function(){t.classList.remove('on')},3800);
}

/* =========================================================
   ADD FLOWS
   ========================================================= */
var meal=autoMeal();
function mealChips(){return'<div class="chips" id="mchips">'+MEALS.map(function(m){return'<button class="chip press" data-meal="'+m[0]+'" aria-pressed="'+(m[0]===meal)+'">'+m[1]+'</button>'}).join('')+'</div>'}
function bindChips(root,cb){var c=root.querySelector('#mchips');if(c)c.onclick=function(e){var b=e.target.closest('[data-meal]');if(!b)return;hap('tick');meal=b.getAttribute('data-meal');c.querySelectorAll('.chip').forEach(function(x){x.setAttribute('aria-pressed',x===b)});if(cb)cb()}}
function addMenu(){
  $('fab').classList.add('open');
  var dayLbl=viewDate===today()?'today':pd(viewDate).toLocaleDateString(LOC,{day:'numeric',month:'short'});
  openSheet('Add for '+dayLbl,
    '<div class="actions">'+
    '<button class="act hero2 press" data-a="snap"><span class="ai" style="background:linear-gradient(135deg,var(--hot2),var(--hot));color:#1d0b03">'+ico('cam')+'</span><span><b>Snap a meal</b><small>AI finds each food, its grams and calories</small></span></button>'+
    act('search','Search food','#7aa2ff','search')+act('pen','Describe','#c4b5fd','describe')+act('bolt','Quick kcal','#fbbf24','quick')+
    act('scale','Weight','#34d399','weight')+act('drop','Water','#4cc3ff','water')+act('img','From photos','#f472b6','lib')+
    '</div>',function(root){root.querySelector('.actions').onclick=function(e){var b=e.target.closest('[data-a]');if(!b)return;hap('light');
      var a=b.getAttribute('data-a');meal=autoMeal();
      if(a==='snap')aiSheet('photo',true);else if(a==='lib')aiSheet('photo',false,true);else if(a==='describe')aiSheet('describe');else if(a==='search')searchSheet();else if(a==='quick')quickSheet();else if(a==='weight')logWeight();else if(a==='water'){closeSheet();addWater(250)}}});
}
function act(icon,label,col,a){return'<button class="act press" data-a="'+a+'"><span class="ai" style="background:'+col+'22;color:'+col+'">'+ico(icon)+'</span>'+label+'</button>'}
$('fab').onclick=function(){hap('medium');if(sheetOpen)closeSheet();else composer(autoMeal())};

function addEntries(list,msg){
  var ids=[];
  list.forEach(function(x){var e=cleanEntry(Object.assign({id:uid(),date:viewDate,meal:meal,ts:Date.now()},x));S.entries.push(e);ids.push(e.id);flashId=e.id;
    if(S.prefs.health&&S.prefs.writeFood)healthSave('dietaryEnergyConsumed',r1(e.k*e.qty),e.date);});
  dirty();save();hap('success');
  if(cur!=='today')go('today');else renderToday();
  toast(msg,function(){S.entries=S.entries.filter(function(e){return ids.indexOf(e.id)<0});dirty();save();renderToday()});
}

/* search */
/* =========================================================
   PACKAGED FOODS  (Open Food Facts: free, no key; values from the product's own label)
   ========================================================= */
var OFF_FIELDS='code,product_name,product_name_en,brands,nutriments,serving_quantity,product_quantity';
function offBrand(b){b=Array.isArray(b)?b[0]:String(b||'').split(',')[0];b=String(b||'').replace(/^[a-z]{2}:/,'').replace(/-/g,' ').trim();return b?b.replace(/\b\w/g,function(c){return c.toUpperCase()}):''}
function offFood(p){
  if(!p)return null;var n=p.nutriments||{},k=+n['energy-kcal_100g'];
  if(!(k>0)&&+n.energy_100g>0)k=+n.energy_100g/4.184;
  var nm=String(p.product_name_en||p.product_name||'').trim();if(!(k>0)||!nm)return null;
  var brand=offBrand(p.brands),name=(brand&&nm.toLowerCase().indexOf(brand.toLowerCase())<0?brand+' ':'')+nm;
  var units=[],sv=+p.serving_quantity,pk=+p.product_quantity;
  if(sv>=3&&sv<=1500)units.push(['serving',r1(sv)]);
  if(pk>=5&&pk<=3000&&(!sv||Math.abs(pk-sv)>1))units.push(['pack',r1(pk)]);
  if(!units.length)units.push(['serving',100]);
  return{id:'o'+p.code,name:name.slice(0,70),al:[nm.toLowerCase().slice(0,60),name.toLowerCase().slice(0,60)],k:r1(k),p:r1(+n.proteins_100g||0),c:r1(+n.carbohydrates_100g||0),f:r1(+n.fat_100g||0),fi:r1(+n.fiber_100g||0),units:units,pri:2,src:'off',code:String(p.code||'')};
}
function offFetch(url){
  var ctl=window.AbortController?new AbortController():null,tm=ctl?setTimeout(function(){ctl.abort()},15000):null;
  return fetch(url,{signal:ctl?ctl.signal:undefined}).then(function(r){if(tm)clearTimeout(tm);
    if(r.status===404)return{};if(r.status===429)throw new Error('Too many searches. Wait a minute and try again.');if(!r.ok)throw new Error('The product database didn’t answer. Try again.');return r.json()},
    function(e){if(tm)clearTimeout(tm);throw new Error(e&&e.name==='AbortError'?'The product database took too long.':'No internet connection.')});
}
function offSearch(q){
  return offFetch('https://search.openfoodfacts.org/search?q='+encodeURIComponent(q)+'&page_size=20&fields='+OFF_FIELDS).then(function(j){
    var seen={};return(j.hits||[]).map(offFood).filter(function(f){if(!f||seen[f.name.toLowerCase()])return false;seen[f.name.toLowerCase()]=1;return true}).slice(0,12)});
}
function offBarcode(code){
  return offFetch('https://world.openfoodfacts.org/api/v2/product/'+encodeURIComponent(code)+'.json?fields='+OFF_FIELDS).then(function(j){return j&&j.status===1?offFood(j.product):null});
}
/* keep a picked product, so typing its name later finds it instantly */
function keepFood(f){
  if(!f||(f.src!=='off'))return;
  S.myFoods=(S.myFoods||[]).filter(function(x){return x.id!==f.id});S.myFoods.push(f);save();buildDB();
}

/* ---------- barcode scanner (camera, ZXing; loaded only when used) ---------- */
var zxLoading=null;
function loadZX(){
  if(window.ZXing)return Promise.resolve(window.ZXing);
  if(zxLoading)return zxLoading;
  zxLoading=new Promise(function(res,rej){var s=document.createElement('script');s.src='vendor/zxing.min.js';s.onload=function(){res(window.ZXing)};s.onerror=function(){zxLoading=null;rej(new Error('The scanner couldn’t load.'))};document.body.appendChild(s)});
  return zxLoading;
}
var scanReader=null;
function stopScan(){try{if(scanReader)scanReader.reset()}catch(e){}scanReader=null}
function scanSheet(){
  openSheet('Scan a barcode',mealChips()+
    '<div class="scanbox"><video id="scV" playsinline muted autoplay></video><i class="scanline"></i></div>'+
    '<p class="hint" id="scMsg" style="text-align:center">Point the camera at the barcode on the pack.</p>'+
    '<div class="fld"><input id="scCode" inputmode="numeric" placeholder="Or type the barcode number" autocomplete="off"></div>'+
    '<button class="btn2 press" id="scGo">Look up number</button>',function(root){
    bindChips(root);
    var done=false,msg=$('scMsg');
    function found(code){
      if(done)return;done=true;stopScan();hap('success');msg.textContent='Looking up '+code+'…';
      offBarcode(code).then(function(f){
        if(!f){done=false;msg.innerHTML='Barcode '+esc(code)+' isn’t in the product database yet. Try searching by name, or <button class="link" id="scQ">enter the calories yourself</button>.';
          var q=$('scQ');if(q)q.onclick=function(){quickSheet('')};return}
        keepFood(f);servingSheet(packServ(f));
      },function(e){done=false;msg.textContent=e.message});
    }
    $('scGo').onclick=function(){var c=$('scCode').value.replace(/\D/g,'');if(c.length<6){toast('Type the full barcode number');return}found(c)};
    if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){msg.textContent='This device can’t use the camera here. Type the barcode number instead.';$('scV').parentNode.hidden=true;return}
    loadZX().then(function(ZX){
      if(done||!$('scV'))return;
      var hints=new Map();hints.set(ZX.DecodeHintType.POSSIBLE_FORMATS,[ZX.BarcodeFormat.EAN_13,ZX.BarcodeFormat.EAN_8,ZX.BarcodeFormat.UPC_A,ZX.BarcodeFormat.UPC_E]);
      scanReader=new ZX.BrowserMultiFormatReader(hints,300);
      return scanReader.decodeFromConstraints({video:{facingMode:'environment',width:{ideal:1280}}},'scV',function(res){if(res&&res.getText)found(res.getText())});
    }).catch(function(e){
      var denied=e&&/NotAllowed|Permission/i.test(e.name+e.message);
      msg.textContent=denied?'Camera access is off for Fuel. Allow it in your phone’s settings, or type the barcode number.':'The camera couldn’t start. Type the barcode number instead.';
      var v=$('scV');if(v)v.parentNode.hidden=true;
    });
  },stopScan);
}
function packServ(d){var u=d.units[0],g=u[1]<=1?100:u[1],m=g/100;return{name:d.name,unit:u[0]==='serving'?fmt(g)+' g':'1 '+u[0]+' ('+fmt(g)+' g)',k:d.k*m,p:d.p*m,c:d.c*m,f:d.f*m,fi:d.fi*m}}

function searchSheet(m){
  if(m)meal=m;var picked=null,shown=[];
  openSheet('Find food',mealChips()+
    '<div class="srow"><div class="fld search">'+ico('search')+'<input id="q" type="search" placeholder="Oats, chicken, Maggi, Big Mac" autocomplete="off" enterkeyhint="search"></div>'+
    '<button class="circ press" id="scan" aria-label="Scan a barcode">'+ico('scan')+'</button></div>'+
    '<div class="res" id="results"></div><button class="btn2 press" id="toQuick">Enter calories yourself</button>',function(root){
    bindChips(root);
    function fd(f,i){return'<button class="fd" data-i="'+i+'"><span><b>'+esc(f.name)+'</b><small>'+esc(f.unit)+'</small></span><span class="k num">'+fmt(f.k)+'</span></button>'}
    function asServ(d){var u=d.units[0],g=u[1]<=1?100:u[1],m=g/100;return{name:d.name,unit:u[0]==='serving'||u[0]==='g'?fmt(g)+' g':'1 '+u[0]+' ('+fmt(g)+' g)',k:d.k*m,p:d.p*m,c:d.c*m,f:d.f*m,fi:d.fi*m}}
    function draw(){
      var q=$('q').value.trim().toLowerCase(),h='';shown=[];
      if(!q){
        var seen={},rec=[];
        S.entries.slice().sort(function(a,b){return b.ts-a.ts}).forEach(function(e){if(seen[e.name]||rec.length>=6)return;seen[e.name]=1;
          rec.push(e.unit==='g'?{name:e.name,unit:'100 g',k:e.k*100,p:e.p*100,c:e.c*100,f:e.f*100}:{name:e.name,unit:e.unit,k:e.k,p:e.p,c:e.c,f:e.f})});
        if(rec.length){h+='<h4>Recent</h4>';rec.forEach(function(f){shown.push(f);h+=fd(f,shown.length-1)});h+='<h4>All foods</h4>'}
        DB.filter(function(d){return d.pri===1}).forEach(function(d){var f=asServ(d);shown.push(f);h+=fd(f,shown.length-1)});
      }else{
        search(q,40).forEach(function(r){shown.push(asServ(r.f))});
        shown.forEach(function(f,i){h+=fd(f,i)});
        if(!shown.length)h='<p class="hint" style="padding:14px 4px 4px">No match for “'+esc(q)+'” in Fuel’s foods.</p>';
        /* packaged products: one search when asked (the free database allows only a few a minute) */
        if(/^\d{8,14}$/.test(q))h='<button class="offbtn press" id="offCode">'+ico('scan')+'<span><b>Look up barcode '+esc(q)+'</b><small>Packaged foods database</small></span></button>'+h;
        else h+=offRes&&offRes.q===q?offRes.html:'<button class="offbtn press" id="offGo">'+ico('search')+'<span><b>Search packaged foods for “'+esc(q)+'”</b><small>Brands and products from their labels, like Maggi, Amul, Oreo</small></span></button>';
      }
      $('results').innerHTML=h;
      var og=$('offGo');if(og)og.onclick=function(){offRun(q)};
      var oc=$('offCode');if(oc)oc.onclick=function(){hap('light');oc.disabled=true;offBarcode(q).then(function(f){if(!f){toast('That barcode isn’t in the database yet');oc.disabled=false;return}keepFood(f);servingSheet(packServ(f))},function(e){toast(e.message);oc.disabled=false})};
    }
    var offRes=null,offList=[];
    function offRun(q){
      hap('light');offRes={q:q,html:'<h4>Packaged foods</h4><p class="hint" style="padding:6px 4px">Searching…</p>'};draw();
      offSearch(q).then(function(list){
        if(!offRes||offRes.q!==q)return;offList=list;
        offRes.html='<h4>Packaged foods</h4>'+(list.length?list.map(function(f,i){var s=packServ(f);return'<button class="fd" data-o="'+i+'"><span><b>'+esc(f.name)+'</b><small>'+esc(s.unit)+'</small></span><span class="k num">'+fmt(s.k)+'</span></button>'}).join(''):'<p class="hint" style="padding:6px 4px">No packaged food found. Try fewer words or the brand name.</p>');
        draw();
      },function(e){if(!offRes||offRes.q!==q)return;offRes.html='<h4>Packaged foods</h4><p class="hint" style="padding:6px 4px">'+esc(e.message)+'</p>';draw()});
    }
    draw();$('q').addEventListener('input',draw);
    $('scan').onclick=function(){hap('light');scanSheet()};
    $('results').onclick=function(e){var o=e.target.closest('[data-o]');if(o){hap('light');var f=offList[+o.getAttribute('data-o')];keepFood(f);servingSheet(packServ(f));return}
      var b=e.target.closest('.fd');if(!b)return;hap('light');servingSheet(shown[+b.getAttribute('data-i')])};
    $('toQuick').onclick=function(){hap('light');quickSheet($('q').value)};
  });
}
function totBox(t){return'<div><b style="color:var(--acc)">'+fmt(t.k)+'</b><small>kcal</small></div><div><b>'+fmt(t.p)+'g</b><small>Protein</small></div><div><b>'+fmt(t.c)+'g</b><small>Carbs</small></div><div><b>'+fmt(t.f)+'g</b><small>Fat</small></div>'}
function servingSheet(f){
  openSheet(f.name,'<p class="hint" style="margin-top:-6px">1 serving = '+esc(f.unit)+'</p>'+mealChips()+
    '<div class="stp"><button class="press" id="mi" aria-label="Less">−</button><input id="qty" type="number" inputmode="decimal" value="1" aria-label="Servings"><button class="press" id="pl" aria-label="More">+</button><span>servings</span></div>'+
    '<div class="tot num" id="tt"></div><button class="btn press" id="go">Add</button><button class="btn2 press" id="back">Back to search</button>',function(root){
    function q(){var v=parseFloat($('qty').value);return v>0?v:0}
    function upd(){var v=q();$('tt').innerHTML=totBox({k:f.k*v,p:f.p*v,c:f.c*v,f:f.f*v});$('go').textContent='Add to '+mealName(meal);$('go').disabled=!v}
    bindChips(root,upd);upd();
    $('qty').addEventListener('input',upd);
    $('mi').onclick=function(){hap('tick');$('qty').value=Math.max(0.5,q()-0.5);upd()};
    $('pl').onclick=function(){hap('tick');$('qty').value=q()+0.5;upd()};
    $('back').onclick=function(){searchSheet()};
    $('go').onclick=function(){var v=q();if(!v)return;closeSheet();addEntries([{name:f.name,unit:f.unit,qty:v,step:0.5,k:f.k,p:f.p,c:f.c,f:f.f,fi:f.fi||0,src:'db'}],'Added '+f.name+' · '+fmt(f.k*v)+' kcal')};
  });
}
function quickSheet(name){
  openSheet('Quick add',mealChips()+
    '<div class="fld"><label for="cN">Name</label><input id="cN" type="text" placeholder="Office lunch" autocomplete="off" value="'+esc(name||'')+'"></div>'+
    '<div class="fld"><label for="cK">Calories</label><input id="cK" type="number" inputmode="decimal" placeholder="kcal"></div>'+
    '<div class="g3"><div class="fld"><label for="cP">Protein g</label><input id="cP" type="number" inputmode="decimal"></div><div class="fld"><label for="cC">Carbs g</label><input id="cC" type="number" inputmode="decimal"></div><div class="fld"><label for="cF">Fat g</label><input id="cF" type="number" inputmode="decimal"></div></div>'+
    '<p class="err" id="cE" hidden>Enter the calories first.</p><button class="btn press" id="go">Add</button>',function(root){
    bindChips(root);
    $('go').onclick=function(){var k=parseFloat($('cK').value);if(!(k>=0)){$('cE').hidden=false;hap('error');return}
      var n=function(id){return Math.max(0,parseFloat($(id).value)||0)},nm=$('cN').value.trim()||'Quick add';closeSheet();
      addEntries([{name:nm,unit:'serving',qty:1,k:k,p:n('cP'),c:n('cC'),f:n('cF'),src:'custom'}],'Added '+nm+' · '+fmt(k)+' kcal')};
  });
}
function editSheet(id){
  var e=S.entries.filter(function(x){return x.id===id})[0];if(!e)return;
  var m0=meal;meal=e.meal;
  openSheet(e.name,'<p class="hint" style="margin-top:-6px">'+(e.unit==='g'?'Amount in grams':'1 serving = '+esc(e.unit))+'</p>'+mealChips()+
    '<div class="stp"><button class="press" id="mi">−</button><input id="qty" type="number" inputmode="decimal" value="'+r1(e.qty)+'"><button class="press" id="pl">+</button><span>'+(e.unit==='g'?'grams':'servings')+'</span></div>'+
    '<div class="tot num" id="tt"></div><button class="btn press" id="go">Save</button><button class="btn2 danger press" id="del">Delete</button>',function(root){
    function q(){var v=parseFloat($('qty').value);return v>0?v:0}
    function upd(){var v=q();$('tt').innerHTML=totBox({k:e.k*v,p:e.p*v,c:e.c*v,f:e.f*v});$('go').disabled=!v}
    bindChips(root);upd();$('qty').addEventListener('input',upd);
    $('mi').onclick=function(){hap('tick');$('qty').value=r1(Math.max(e.step,q()-e.step));upd()};
    $('pl').onclick=function(){hap('tick');$('qty').value=r1(q()+e.step);upd()};
    $('go').onclick=function(){var v=q();if(!v)return;if(v!==e.qty)e.label='';e.qty=v;e.meal=meal;dirty();save();hap('success');closeSheet();renderToday();toast('Saved')};
    $('del').onclick=function(){var copy=Object.assign({},e);S.entries=S.entries.filter(function(x){return x.id!==id});dirty();save();hap('medium');closeSheet();renderToday();
      toast('Deleted '+copy.name,function(){S.entries.push(copy);dirty();save();renderToday()})};
  },function(){meal=m0});
}
$('today').addEventListener('click',function(ev){
  var d=ev.target.closest('[data-day]');if(d){hap('tick');setDay(d.getAttribute('data-day'));return}
  var a=ev.target.closest('[data-add]');if(a){hap('light');composer(a.getAttribute('data-add'));return}
  var e=ev.target.closest('[data-ed]');if(e){hap('light');editSheet(e.getAttribute('data-ed'));return}
  var gl=ev.target.closest('[data-gl]');if(gl){var i=+gl.getAttribute('data-gl'),n=Math.round((+S.water[viewDate]||0)/250);addWater(((i<n?i:i+1)-n)*250);renderToday();return}
  if(ev.target.closest('#wPlus')){addWater(250);renderToday()}
  if(ev.target.closest('#wMinus')){addWater(-250);renderToday()}
});
function addMenuFor(m){addMenu();meal=m}

/* water */
function addWater(ml){
  var cur0=+S.water[viewDate]||0,v=Math.max(0,cur0+ml);if(v===cur0){hap('error');return}
  S.water[viewDate]=v;save();renderWater();hap(ml>0?'light':'tick');
  if(ml>0&&S.prefs.health)healthSave('dietaryWater',ml/1000,viewDate);
}

/* weight */
function logWeight(date){
  var d=date||today(),start=r1((S.weights[d]&&S.weights[d].kg)||currentWeight()||70),MIN=30,MAX=200,val=start;
  var ticks='';for(var v=MIN*10;v<=MAX*10;v++)ticks+='<span class="t'+(v%10===0?' m':'')+'">'+(v%10===0?'<span>'+v/10+'</span>':'')+'</span>';
  openSheet('Log weight','<div class="wpick"><b class="num" id="wv">'+start.toFixed(1)+'<span>kg</span></b><span class="sub" id="wd2"></span></div>'+
    '<div class="ruler" id="ruler"><div class="tk" id="tk">'+ticks+'</div></div><div class="needle"></div>'+
    '<div class="g2" style="margin-top:6px"><button class="btn2 press" id="w-">− 0.1</button><button class="btn2 press" id="w+">+ 0.1</button></div>'+
    '<div class="fld"><label for="wdate">Date</label><input id="wdate" type="date" value="'+d+'" max="'+today()+'"></div>'+
    '<button class="btn press" id="go">Save weight</button>',function(){
    var ru=$('ruler'),tk=$('tk'),pad=0,lock=false;
    function layout(){pad=ru.clientWidth/2-5;tk.style.padding='0 '+pad+'px'}
    function show(){$('wv').innerHTML=val.toFixed(1)+'<span>kg</span>';var prev=weightList().filter(function(w){return w.d<$('wdate').value}).pop();
      $('wd2').textContent=prev?((val-prev.kg>=0?'+':'−')+Math.abs(val-prev.kg).toFixed(1)+' kg since '+pd(prev.d).toLocaleDateString(LOC,{day:'numeric',month:'short'})):'First weigh-in'}
    function toVal(sm){lock=true;ru.scrollTo({left:(val*10-MIN*10)*10,behavior:sm?'smooth':'auto'});setTimeout(function(){lock=false},sm?300:30)}
    layout();requestAnimationFrame(function(){layout();toVal(false)});show();
    var rt=false;ru.addEventListener('scroll',function(){if(rt||lock)return;rt=true;requestAnimationFrame(function(){rt=false;
      var nv=clamp(Math.round(ru.scrollLeft/10)/10+MIN,MIN,MAX);if(nv.toFixed(1)!==val.toFixed(1)){val=nv;hap('tick');show()}})},{passive:true});
    $('w-').onclick=function(){val=Math.max(MIN,r1(val-0.1));hap('tick');show();toVal(true)};
    $('w+').onclick=function(){val=Math.min(MAX,r1(val+0.1));hap('tick');show();toVal(true)};
    $('wdate').onchange=show;
    $('go').onclick=function(){
      var dd=$('wdate').value||today();if(dd>today())dd=today();
      var prevW=S.weights[dd];S.weights[dd]={kg:r1(val),src:'fuel',t:Date.now()};
      if(S.profile&&!S.profile.startWeight)S.profile.startWeight=currentWeight();
      if(S.profile&&dd===weightList().pop().d)S.profile.weight=r1(val);
      save();hap('success');closeSheet();
      if(S.prefs.health)healthSave('weight',r1(val),dd);
      if(cur==='body')renderBody();else if(cur==='progress')renderProgress();else if(cur==='profile')renderProfile();
      renderToday();
      toast('Saved '+val.toFixed(1)+' kg',function(){if(prevW)S.weights[dd]=prevW;else delete S.weights[dd];save();if(cur==='body')renderBody()});
    };
  });
}
function weightEntrySheet(d){
  var w=S.weights[d];if(!w)return;
  openSheet(pd(d).toLocaleDateString(LOC,{weekday:'long',day:'numeric',month:'long'}),'<div class="wpick"><b class="num">'+r1(w.kg).toFixed(1)+'<span>kg</span></b><span class="sub">'+(w.src==='health'?'Imported from Apple Health':'Logged in Fuel')+'</span></div>'+
    '<button class="btn2 press" id="ed">Change</button><button class="btn2 danger press" id="del">Delete</button>'+(w.src==='health'?'<p class="hint">Deleting here only removes it from Fuel. It may come back on the next Health sync unless you delete it in the Health app too.</p>':''),function(){
    $('ed').onclick=function(){logWeight(d)};
    $('del').onclick=function(){var copy=S.weights[d];delete S.weights[d];if(copy.src==='health'){S.health.hidden=S.health.hidden||{};S.health.hidden[d]=1}save();hap('medium');closeSheet();renderBody();
      toast('Weigh-in deleted',function(){S.weights[d]=copy;if(S.health.hidden)delete S.health.hidden[d];save();renderBody()})};
  });
}

/* custom targets */
function customSheet(){
  var P=plan(),R=plan(Object.assign({},S.profile||{}));
  openSheet('Daily targets','<p class="hint" style="margin-top:-6px">Recommended for you: '+fmt(R.kcal)+' kcal, '+R.p+' g protein, '+R.c+' g carbs, '+R.f+' g fat.</p>'+
    '<div class="fld"><label for="tK">Calories</label><input id="tK" type="number" inputmode="numeric" value="'+P.kcal+'"></div>'+
    '<div class="g3"><div class="fld"><label for="tP">Protein g</label><input id="tP" type="number" inputmode="numeric" value="'+P.p+'"></div><div class="fld"><label for="tC">Carbs g</label><input id="tC" type="number" inputmode="numeric" value="'+P.c+'"></div><div class="fld"><label for="tF">Fat g</label><input id="tF" type="number" inputmode="numeric" value="'+P.f+'"></div></div>'+
    '<p class="hint" id="tM"></p><p class="err" id="tE" hidden></p><button class="btn press" id="go">Save targets</button>'+(P.custom?'<button class="btn2 press" id="rs">Use recommended</button>':''),function(root){
    function chk(){var k=+$('tK').value,m=(+$('tP').value)*4+(+$('tC').value)*4+(+$('tF').value)*9;$('tM').textContent='Macros add up to '+fmt(m)+' kcal'+(k?' ('+(m>k?'+':'')+fmt(m-k)+' vs your calorie target)':'')}
    chk();root.addEventListener('input',chk);
    $('go').onclick=function(){var k=+$('tK').value;if(!(k>=800&&k<=6000)){$('tE').textContent='Choose between 800 and 6,000 kcal.';$('tE').hidden=false;hap('error');return}
      S.prefs.custom={kcal:k,p:+$('tP').value||R.p,c:+$('tC').value||R.c,f:+$('tF').value||R.f};save();hap('success');closeSheet();renderProfile();renderToday();toast('Targets saved')};
    if($('rs'))$('rs').onclick=function(){S.prefs.custom=null;save();hap('success');closeSheet();renderProfile();renderToday();toast('Using recommended targets')};
  });
}
function keySheet(){
  openSheet('AI food lookup','<p class="hint">When you type a food that isn\u2019t in Fuel\u2019s database, Google Gemini works out its nutrition and Fuel remembers it. A key is free:</p>'+
    '<ol class="hint" style="padding-left:18px;display:flex;flex-direction:column;gap:4px"><li>Open <b style="color:var(--ink)">aistudio.google.com/apikey</b> in Safari</li><li>Sign in with Google and tap <b style="color:var(--ink)">Create API key</b></li><li>Copy it and paste it below</li></ol>'+
    '<div class="fld"><label for="ak">Gemini API key</label><input id="ak" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="AIza…" value="'+esc(getKey())+'"></div>'+
    '<p class="hint">Stored only on this phone and sent only to Google. Free keys have daily limits. An Anthropic key (sk-ant-…) also works.</p><button class="btn press" id="go">Save key</button>'+(getKey()?'<button class="btn2 danger press" id="rm">Remove key</button>':''),function(){
    $('go').onclick=function(){var k=$('ak').value.trim();setKey(k);hap('success');closeSheet();renderProfile();toast(k?'Key saved':'Key removed')};
    if($('rm'))$('rm').onclick=function(){setKey('');hap('medium');closeSheet();renderProfile();toast('Key removed')};
  });
}
/* ---------- backup & restore (moves your data between phone and PC) ---------- */
function backupName(){return'fuel-backup-'+today()+'.json'}
function exportData(){
  var n=S.entries.length;
  openSheet('Back up your data','<p class="hint">'+fmt(n)+' food'+(n===1?'':'s')+', your weigh-ins, water, fasts and plan. Keep the backup somewhere safe, like Google Drive or OneDrive, then use <b style="color:var(--ink)">Restore from backup</b> on your other device.</p>'+
    (NATIVE?'':'<button class="btn press" id="bkFile">Save backup file</button>')+
    '<button class="'+(NATIVE?'btn':'btn2')+' press" id="bkCopy">Copy backup text</button>',function(){
    var f=$('bkFile');if(f)f.onclick=function(){
      try{var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([snapshot()],{type:'application/json'}));a.download=backupName();
        document.body.appendChild(a);a.click();setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},2000);hap('success');closeSheet();toast('Backup saved')}catch(e){toast('Couldn’t save the file')}};
    $('bkCopy').onclick=function(){var s=snapshot();
      (navigator.clipboard&&navigator.clipboard.writeText?navigator.clipboard.writeText(s):Promise.reject()).then(function(){hap('success');closeSheet();toast('Copied. Paste it into Notes or a file to keep it.')},function(){
        $('shB').querySelector('#bkCopy').outerHTML='<p class="hint">Select all and copy.</p><div class="fld"><textarea readonly style="min-height:200px;font-size:12px">'+esc(s)+'</textarea></div>'})};
  });
}
function parseBackup(txt){
  try{var j=JSON.parse(String(txt||'').trim().replace(/^﻿/,''));
    if(j&&typeof j==='object'&&Array.isArray(j.entries)&&(j.profile||j.entries.length||j.weights))return j}catch(e){}
  return null;
}
function restoreSheet(){
  openSheet('Restore from backup','<p class="hint">Open a Fuel backup file, or paste the backup text. This <b style="color:var(--ink)">replaces everything</b> in Fuel on this device.</p>'+
    '<label class="btn2 press" style="display:flex;align-items:center;justify-content:center;cursor:pointer">Open backup file<input type="file" id="rsFile" accept=".json,.txt,application/json,text/plain" hidden></label>'+
    '<div class="fld"><textarea id="rsTxt" placeholder="…or paste the backup text here" style="min-height:120px;font-size:12px"></textarea></div>'+
    '<p class="hint" id="rsMsg" hidden></p><button class="btn press" id="rsGo" disabled>Restore</button>',function(){
    var found=null,msg=$('rsMsg'),btn=$('rsGo');
    function check(txt){found=parseBackup(txt);msg.hidden=!txt;btn.disabled=!found;
      if(!txt)return;
      if(!found){msg.style.color='var(--bad)';msg.textContent='That isn’t a Fuel backup.';return}
      var days={};found.entries.forEach(function(e){days[e.date]=1});var ks=Object.keys(days).sort();
      var nf=found.entries.length,nw=Object.keys(found.weights||{}).length;
      msg.style.color='';msg.textContent='Found '+fmt(nf)+' food'+(nf===1?'':'s')+(ks.length?' from '+ks[0]+' to '+ks[ks.length-1]:'')+', '+nw+' weigh-in'+(nw===1?'':'s')+(found.profile?' and your plan':'')+'.'}
    $('rsTxt').oninput=function(){check(this.value)};
    $('rsFile').onchange=function(){var f=this.files&&this.files[0];if(!f)return;
      var r=new FileReader();r.onload=function(){$('rsTxt').value=r.result;check(r.result)};r.readAsText(f)};
    btn.onclick=function(){if(!found)return;hap('heavy');btn.disabled=true;
      S={entries:[],weights:{},water:{},profile:null,prefs:{health:false,writeFood:false,addExercise:false,custom:null},health:{},lastSync:0};
      applyLoaded(found);var s=snapshot();
      try{localStorage.setItem(KEY,s)}catch(e){}
      call('Preferences','set',{key:KEY,value:s}).catch(function(){}).then(function(){location.reload()});
    };
  });
}
function resetSheet(){
  openSheet('Erase everything?','<p class="hint">This deletes every food, weigh-in, water log and your plan from Fuel on this phone. Data already saved to Apple Health stays there. This can’t be undone.</p><button class="btn2 danger press" id="go" style="background:rgba(255,90,103,.14)">Erase all data</button><button class="btn2 press" id="no">Cancel</button>',function(){
    $('no').onclick=closeSheet;
    $('go').onclick=function(){hap('heavy');try{localStorage.removeItem(KEY);localStorage.removeItem('fuel.v2');localStorage.removeItem('caltrack.v1')}catch(e){}
      call('Preferences','remove',{key:KEY}).catch(function(){});
      S={entries:[],weights:{},water:{},profile:null,prefs:{health:false,writeFood:false,addExercise:false,custom:null},health:{},lastSync:0};dirty();closeSheet();
      setTimeout(function(){openOnboarding(0)},300)};
  });
}

/* =========================================================
   AI (photo / describe)
   ========================================================= */
var sampleFn=null,sampleImg=false,KEYK='fuel.apikey';
function getKey(){try{return localStorage.getItem(KEYK)||S.prefs.apikey||''}catch(e){return S.prefs.apikey||''}}
function setKey(k){try{k?localStorage.setItem(KEYK,k):localStorage.removeItem(KEYK)}catch(e){}S.prefs.apikey=k||'';save()}
/* Fuel AI: free, no key (Cloudflare Workers AI, see worker/). A personal Gemini/Anthropic key, if saved, is used instead. */
/* the real address is added at build time from a GitHub secret (scripts/inject-ai-url.js); 'fuel.aiurl' overrides it for testing */
var CLOUD_AI=(function(){try{return localStorage.getItem('fuel.aiurl')||''}catch(e){return''}})()||'https://fuel-ai.REPLACE.workers.dev';
function cloudOn(){return S.prefs.cloudAI!==false&&CLOUD_AI.indexOf('REPLACE')<0}
function aiReady(){return!!sampleFn||!!getKey()||cloudOn()}
function cloudAI(body){
  var ctl=window.AbortController?new AbortController():null,tm=ctl?setTimeout(function(){ctl.abort()},30000):null;
  return fetch(CLOUD_AI+'/v1/estimate',{method:'POST',signal:ctl?ctl.signal:undefined,headers:{'content-type':'application/json'},body:JSON.stringify(body)}).then(function(r){
    if(tm)clearTimeout(tm);
    return r.json().catch(function(){return{}}).then(function(j){
      if(r.status===429)throw new Error(j.error==='daily_limit'?'Fuel AI has used today’s free allowance. It’s back tomorrow, or add your own key in Profile.':'Too many AI requests. Wait a minute and try again.');
      if(!r.ok||typeof j.text!=='string')throw new Error('Fuel AI couldn’t answer. Try again.');
      return j.text;
    });
  },function(e){if(tm)clearTimeout(tm);if(e&&e.name==='AbortError')throw new Error('The AI took too long. Check your connection and try again.');throw new Error('No internet connection.')});
}
function initClaude(){
  if(NATIVE||!window.claude||!window.claude.use)return;
  window.claude.use('sample').then(function(s){if(!s)return;sampleFn=s;return Promise.resolve(s.limits?s.limits():{}).then(function(l){sampleImg=!!(l&&l.images)})}).catch(function(){}).then(function(){if(cur==='profile')renderProfile()});
}
function prompt(note,hasImg){
  return'You are a careful sports dietitian estimating a meal for a calorie log.\n'+
  (hasImg?'Look at the photo. Identify every distinct food and drink. Estimate each portion in grams (or ml for drinks) from visual cues: a dinner plate is about 26 cm across, a small bowl holds about 150 ml, a cup is about 240 ml, a tortilla or roti is about 15-20 cm. Count pieces you can see.\n':'The person describes what they ate below. Turn it into separate items with realistic gram amounts for the portions named.\n')+
  'Assume typical home or restaurant preparation for the cuisine each food comes from. Use USDA FoodData Central values (or the national food tables of that cuisine, such as IFCT for Indian dishes) for the prepared dish, and include visible oil, butter, sauces and dressings in that dish. Do not invent items you cannot see or that were not mentioned.\n'+
  (note?'What the person says about this meal (trust it over the photo): """'+note.slice(0,600)+'"""\n':'')+
  'Reply with JSON only, no prose, in exactly this shape:\n{"items":[{"name":"short food name","grams":number,"kcal":number,"protein_g":number,"carbs_g":number,"fat_g":number,"confidence":"high"|"medium"|"low"}],"note":"one short sentence on what would most change this estimate"}\n'+
  'Numbers are totals for the estimated portion. If there is no food, reply {"items":[],"note":"No food found."}';
}
function parseAI(text){
  var s=String(text||''),a=s.indexOf('{'),b=s.lastIndexOf('}');
  if(a<0||b<a)throw new Error('The AI reply could not be read. Try again.');
  var j=JSON.parse(s.slice(a,b+1));
  var items=(Array.isArray(j.items)?j.items:[]).map(function(x){var g=Math.max(1,Number(x.grams)||100);
    return{name:String(x.name||'Food').slice(0,60),grams:Math.round(g),pg:{k:(Number(x.kcal)||0)/g,p:(Number(x.protein_g)||0)/g,c:(Number(x.carbs_g)||0)/g,f:(Number(x.fat_g)||0)/g},conf:['high','medium','low'].indexOf(x.confidence)>-1?x.confidence:'medium'};
  }).filter(function(x){return x.pg.k>0});
  return{items:items,note:String(j.note||'').slice(0,200)};
}
function b64(blob){return new Promise(function(res,rej){var r=new FileReader();r.onload=function(){res(String(r.result).split(',')[1])};r.onerror=rej;r.readAsDataURL(blob)})}
var GEM=['gemini-flash-latest','gemini-3.8-flash','gemini-3.6-flash','gemini-3.5-flash','gemini-3.5-flash-lite','gemini-2.5-flash'];
function gemini(key,p,data,i){
  var parts=[];if(data)parts.push({inline_data:{mime_type:'image/jpeg',data:data}});parts.push({text:p});
  return fetch('https://generativelanguage.googleapis.com/v1beta/models/'+GEM[i]+':generateContent',{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':key},
    body:JSON.stringify({contents:[{role:'user',parts:parts}],generationConfig:{temperature:0.2,responseMimeType:'application/json'}})}).then(function(r){
    if(r.status===404&&i+1<GEM.length)return gemini(key,p,data,i+1);
    if(r.status===400||r.status===403)return r.json().catch(function(){return{}}).then(function(j){var m=(j.error&&j.error.message)||'';
      if(/not found|not supported|is not available/i.test(m)&&i+1<GEM.length)return gemini(key,p,data,i+1);
      throw new Error(/api key|API_KEY|permission/i.test(m)?'The Gemini key was refused. Check it in Profile.':'Gemini error: '+m.slice(0,120))});
    if(r.status===429)throw new Error('Free Gemini limit reached for now. Wait a minute and try again.');
    if(!r.ok)throw new Error('Gemini returned an error ('+r.status+'). Try again.');
    return r.json().then(function(j){var c=j.candidates&&j.candidates[0],t=c&&c.content&&c.content.parts?c.content.parts.map(function(x){return x.text||''}).join(''):'';
      if(!t)throw new Error('No answer for this photo. Try another angle.');return parseAI(t)});
  },function(e){if(e instanceof TypeError)throw new Error('No connection. Check your internet and try again.');throw e});
}
function askAI(note,blob){
  var p=prompt(note,!!blob);
  if(sampleFn){
    if(blob&&!sampleImg)return Promise.reject(new Error('Photos are not available here right now. Use Describe instead.'));
    return Promise.resolve(sampleFn(p,blob?{images:[blob],modelTier:'complex',cache:false}:{modelTier:'default',cache:false})).then(function(r){return parseAI(r&&r.text)},function(e){
      throw new Error(e&&e.code==='rate_limited'?'Too many requests. Wait a minute and try again.':'The AI could not answer. Try again.')});
  }
  var key=getKey();
  if(!key&&cloudOn())return(blob?b64(blob):Promise.resolve(null)).then(function(data){
    return cloudAI(data?{kind:'meal',note:note||'',image:data}:{kind:'meal',note:note||''})}).then(parseAI);
  if(!key)return Promise.reject(new Error('nokey'));
  return(blob?b64(blob):Promise.resolve(null)).then(function(data){
    if(key.indexOf('sk-ant-')!==0)return gemini(key,p,data,0);
    var content=[];if(data)content.push({type:'image',source:{type:'base64',media_type:'image/jpeg',data:data}});content.push({type:'text',text:p});
    return fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'content-type':'application/json','x-api-key':key,'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'},
      body:JSON.stringify({model:'claude-sonnet-5-5',max_tokens:1500,messages:[{role:'user',content:content}]})}).then(function(r){
      if(r.status===401)throw new Error('The API key was refused. Check it in Profile.');if(!r.ok)throw new Error('The AI service returned an error ('+r.status+').');
      return r.json()}).then(function(j){return parseAI((j.content||[]).map(function(c){return c.text||''}).join(''))});
  });
}
function shrink(file){
  return new Promise(function(res,rej){var url=URL.createObjectURL(file),img=new Image();
    img.onload=function(){var M=1280,w=img.naturalWidth,h=img.naturalHeight,s=Math.min(1,M/Math.max(w,h));var c=document.createElement('canvas');c.width=Math.round(w*s);c.height=Math.round(h*s);
      c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);c.toBlob(function(b){b?res(b):rej(new Error('Could not read that photo.'))},'image/jpeg',0.85)};
    img.onerror=function(){URL.revokeObjectURL(url);rej(new Error('Could not open that photo.'))};img.src=url});
}
var aiState=null;
function aiSheet(mode,camNow,libNow){
  if(!aiReady()){
    openSheet(mode==='photo'?'Snap a meal':'Describe a meal','<div style="text-align:center;padding:8px 0"><span class="circ" style="width:64px;height:64px;border-radius:20px;margin:0 auto 12px">'+ico('key')+'</span><h3 style="font-size:19px">Turn on Fuel AI</h3><p class="hint" style="margin-top:6px">Fuel AI is free and needs no key. It reads your plate from a photo and works out foods that aren’t in the database.</p></div><button class="btn press" id="go">Turn on Fuel AI</button>',function(){$('go').onclick=function(){
      if(CLOUD_AI.indexOf('REPLACE')>=0){keySheet();return}S.prefs.cloudAI=true;save();hap('success');closeSheet();setTimeout(function(){aiSheet(mode,camNow,libNow)},380)}});
    return;
  }
  aiState={mode:mode,blob:null,items:null,note:'',busy:false};
  openSheet(mode==='photo'?'Snap a meal':'Describe a meal',mealChips()+
    (mode==='photo'?'<div class="pick2" id="pick"><button class="big2 press" id="bCam">'+ico('cam')+'Take photo</button><button class="big2 press" id="bLib">'+ico('img')+'Choose photo</button></div>'+
      '<div class="shot" id="shot" hidden><img id="shotImg" alt="Your meal"><div class="scan" id="scan" hidden></div><div class="scanlbl" id="scanL" hidden><span class="dot"></span>Reading your plate</div></div>':'')+
    '<div class="fld"><label for="aiN">'+(mode==='photo'?'Anything the photo can’t show? (optional)':'What did you eat?')+'</label><textarea id="aiN" placeholder="'+(mode==='photo'?'Cooked in 2 tsp olive oil, no sugar in the coffee':'A chicken burrito with guacamole and a small coke')+'"></textarea></div>'+
    '<p class="err" id="aiE" hidden></p><button class="btn press" id="aiGo" disabled>Analyze</button>',function(root){
    bindChips(root);
    function setGo(){$('aiGo').disabled=aiState.busy||(mode==='photo'?!aiState.blob:!$('aiN').value.trim());$('aiGo').textContent=aiState.busy?'Analyzing…':'Analyze'}
    $('aiN').addEventListener('input',setGo);
    if(mode==='photo'){$('bCam').onclick=function(){hap('light');$('cam').value='';$('cam').click()};$('bLib').onclick=function(){hap('light');$('lib').value='';$('lib').click()};
      if(camNow)setTimeout(function(){$('cam').value='';$('cam').click()},380);if(libNow)setTimeout(function(){$('lib').value='';$('lib').click()},380)}
    aiState.setGo=setGo;
    $('aiGo').onclick=runAI;
  });
}
function gotFile(f){
  if(!f||!aiState)return;$('aiE').hidden=true;
  shrink(f).then(function(b){aiState.blob=b;$('shotImg').src=URL.createObjectURL(b);$('shot').hidden=false;$('pick').hidden=true;aiState.setGo();hap('light');
    if(!$('aiN').value.trim())runAI();},function(e){$('aiE').textContent=e.message;$('aiE').hidden=false});
}
$('cam').onchange=function(){gotFile(this.files&&this.files[0])};
$('lib').onchange=function(){gotFile(this.files&&this.files[0])};
function runAI(){
  var st=aiState;if(!st||st.busy)return;st.busy=true;st.setGo();$('aiE').hidden=true;
  if($('scan')){$('scan').hidden=!st.blob;$('scanL').hidden=!st.blob}
  askAI($('aiN').value.trim(),st.mode==='photo'?st.blob:null).then(function(r){
    if(aiState!==st)return;st.busy=false;
    if(!r.items.length){st.setGo();if($('scan')){$('scan').hidden=true;$('scanL').hidden=true}$('aiE').textContent=r.note||'No food found. Try a clearer photo from above.';$('aiE').hidden=false;hap('error');return}
    st.items=r.items;st.note=r.note;hap('success');aiResults();
  },function(e){if(aiState!==st)return;st.busy=false;st.setGo();if($('scan')){$('scan').hidden=true;$('scanL').hidden=true}
    if(e.message==='nokey'){keySheet();return}$('aiE').textContent=e.message||'Something went wrong. Try again.';$('aiE').hidden=false;hap('error')});
}
function aiResults(){
  var st=aiState;
  openSheet('Here’s your meal',(st.blob?'<div class="shot" style="aspect-ratio:16/9"><img src="'+$('shotImg').src+'" alt="Your meal"></div>':'')+mealChips()+
    '<div class="tot num" id="aT"></div><div id="aI" style="display:flex;flex-direction:column;gap:10px"></div><p class="hint" id="aN"></p><button class="btn press" id="aAdd"></button><button class="btn2 press" id="aRe">Start over</button>',function(root){
    bindChips(root,lbl);
    function lbl(){$('aAdd').textContent='Add '+st.items.length+(st.items.length===1?' item':' items')+' to '+mealName(meal);$('aAdd').disabled=!st.items.length}
    function totals(){var t={k:0,p:0,c:0,f:0};st.items.forEach(function(it){t.k+=it.pg.k*it.grams;t.p+=it.pg.p*it.grams;t.c+=it.pg.c*it.grams;t.f+=it.pg.f*it.grams});$('aT').innerHTML=totBox(t)}
    function draw(){
      $('aI').innerHTML=st.items.map(function(it,i){return'<div class="it" style="animation-delay:'+(i*50)+'ms"><div class="r1"><b>'+esc(it.name)+'<span class="conf '+it.conf+'">'+it.conf+'</span></b><span class="k num">'+fmt(it.pg.k*it.grams)+'</span><button class="x" data-rm="'+i+'" aria-label="Remove">'+ico('x')+'</button></div>'+
        '<div class="stp"><button class="press" data-g="'+i+'" data-d="-10">−</button><input class="num" type="number" inputmode="numeric" data-gi="'+i+'" value="'+it.grams+'" aria-label="Grams"><button class="press" data-g="'+i+'" data-d="10">+</button><span>grams</span></div>'+
        '<div class="s num">P '+r1(it.pg.p*it.grams)+' g · C '+r1(it.pg.c*it.grams)+' g · F '+r1(it.pg.f*it.grams)+' g</div></div>'}).join('');
      totals();lbl();
    }
    function upd(i){var it=st.items[i],card=$('aI').children[i];card.querySelector('.k').textContent=fmt(it.pg.k*it.grams);card.querySelector('.s').textContent='P '+r1(it.pg.p*it.grams)+' g · C '+r1(it.pg.c*it.grams)+' g · F '+r1(it.pg.f*it.grams)+' g';totals()}
    draw();
    $('aN').textContent=(st.note?st.note+' ':'')+'Photo estimates are usually within 20–30%. Fix the grams if you know them.';
    $('aI').onclick=function(e){var r=e.target.closest('[data-rm]');if(r){hap('medium');st.items.splice(+r.getAttribute('data-rm'),1);draw();return}
      var g=e.target.closest('[data-g]');if(g){hap('tick');var i=+g.getAttribute('data-g'),it=st.items[i];it.grams=Math.max(5,it.grams+(+g.getAttribute('data-d')));$('aI').children[i].querySelector('input').value=it.grams;upd(i)}};
    $('aI').addEventListener('input',function(e){var i=e.target.getAttribute('data-gi');if(i===null)return;var v=parseFloat(e.target.value);if(v>0){st.items[+i].grams=v;upd(+i)}});
    $('aRe').onclick=function(){aiSheet(st.mode)};
    $('aAdd').onclick=function(){if(!st.items.length)return;var k=0,list=st.items.map(function(it){k+=it.pg.k*it.grams;return{name:it.name,unit:'g',qty:it.grams,step:10,k:it.pg.k,p:it.pg.p,c:it.pg.c,f:it.pg.f,src:'ai'}});
      var n=list.length;aiState=null;closeSheet();addEntries(list,'Added '+n+(n===1?' item':' items')+' · '+fmt(k)+' kcal')};
  });
}

/* =========================================================
   APPLE HEALTH
   ========================================================= */
var HK_READ=['steps','calories','weight','height'],HK_WRITE=['weight','dietaryWater','dietaryEnergyConsumed'];
function connectHealth(){
  if(!NATIVE){toast('Apple Health works in the installed iPhone app.');return Promise.resolve(false)}
  return call('Health','isAvailable').then(function(r){
    if(!r||!r.available)throw new Error(r&&r.reason?r.reason:'Apple Health is not available on this device.');
    return call('Health','requestAuthorization',{read:HK_READ,write:HK_WRITE});
  }).then(function(){
    S.prefs.health=true;save();hap('success');toast('Apple Health connected');
    return syncHealth(true).then(function(){return true});
  }).catch(function(e){
    hap('error');
    var m=String(e&&e.message||e||'');
    if(/entitlement/i.test(m)){S.prefs.hkBlocked=true;S.prefs.health=false;save();renderToday();if(cur==='profile')renderProfile();shortcutGuide();return false}
    openSheet('Apple Health','<p class="hint">Fuel couldn’t connect to Apple Health.</p><p class="hint" style="color:var(--ink2)">'+esc(m.slice(0,200))+'</p><p class="hint">If you installed Fuel with a free Apple ID, your signing tool may have removed the HealthKit permission. Everything else in Fuel still works.</p><button class="btn2 press" id="ok">OK</button>',function(){$('ok').onclick=closeSheet});
    return false;
  });
}
function iso(d){return d.toISOString()}
function healthSave(type,value,date){
  if(!NATIVE||!S.prefs.health)return;
  var d=date&&date!==today()?pd(date):new Date();if(date&&date!==today())d.setHours(12,0,0,0);
  call('Health','saveSample',{dataType:type,value:value,startDate:iso(d),endDate:iso(d)}).catch(function(){});
}
var syncing=false;
function syncHealth(loud){
  if(!NATIVE||!S.prefs.health||syncing)return Promise.resolve();
  syncing=true;
  var now=new Date(),mid=new Date();mid.setHours(0,0,0,0);
  var wk=new Date(mid);wk.setDate(wk.getDate()-6);
  var t=today(),H=S.health;H.days=H.days||{};
  function agg(type){return call('Health','queryAggregated',{dataType:type,startDate:iso(wk),endDate:iso(now),bucket:'day',aggregation:'sum'}).then(function(r){return(r&&r.samples)||[]}).catch(function(){return[]})}
  var yr=new Date();yr.setFullYear(yr.getFullYear()-2);
  return Promise.all([
    agg('steps'),agg('calories'),
    call('Health','readSamples',{dataType:'weight',startDate:iso(yr),endDate:iso(now),limit:800,ascending:false}).then(function(r){return(r&&r.samples)||[]}).catch(function(){return[]}),
    call('Health','readSamples',{dataType:'height',startDate:iso(new Date(2000,0,1)),endDate:iso(now),limit:1,ascending:false}).then(function(r){return(r&&r.samples)||[]}).catch(function(){return[]})
  ]).then(function(res){
    res[0].forEach(function(s){var k=dk(new Date(s.startDate));(H.days[k]=H.days[k]||{}).steps=Math.round(s.value||0)});
    res[1].forEach(function(s){var k=dk(new Date(s.startDate));(H.days[k]=H.days[k]||{}).active=Math.round(s.value||0)});
    H.steps=H.days[t]?H.days[t].steps||0:0;H.stepsDay=t;H.active=H.days[t]?H.days[t].active||0:0;H.activeDay=t;
    var added=0,hidden=H.hidden||{};
    res[2].forEach(function(s){var k=dk(new Date(s.startDate)),ts=+new Date(s.startDate),kg=+s.value;if(!(kg>20)||hidden[k])return;
      var ex=S.weights[k];if(ex&&(ex.t||0)>=ts)return;if(ex&&ex.src==='fuel'&&Math.abs(ex.kg-kg)<0.05)return;
      S.weights[k]={kg:r1(kg),src:'health',t:ts};added++});
    if(res[3][0]&&S.profile&&+res[3][0].value>100)S.profile.height=Math.round(+res[3][0].value);
    if(S.profile&&added){var lw=weightList().pop();if(lw)S.profile.weight=lw.kg}
    var days=Object.keys(H.days).sort();while(days.length>40)delete H.days[days.shift()];
    S.lastSync=Date.now();save();syncing=false;
    renderToday();if(cur!=='today')RENDER[cur]();
    if(loud)toast(added?'Synced · '+added+' weigh-ins imported':'Synced with Apple Health');
  }).catch(function(){syncing=false});
}
function healthProfile(){
  /* used by onboarding: latest weight + height */
  var now=new Date(),yr=new Date();yr.setFullYear(yr.getFullYear()-5);
  return call('Health','isAvailable').then(function(r){if(!r||!r.available)throw new Error('na');return call('Health','requestAuthorization',{read:HK_READ,write:HK_WRITE})}).then(function(){
    S.prefs.health=true;save();
    return Promise.all([
      call('Health','readSamples',{dataType:'weight',startDate:iso(yr),endDate:iso(now),limit:1,ascending:false}).catch(function(){return{samples:[]}}),
      call('Health','readSamples',{dataType:'height',startDate:iso(new Date(2000,0,1)),endDate:iso(now),limit:1,ascending:false}).catch(function(){return{samples:[]}})]);
  }).then(function(r){var w=r[0].samples&&r[0].samples[0],h=r[1].samples&&r[1].samples[0];return{weight:w?r1(+w.value):0,height:h?Math.round(+h.value):0}});
}

/* =========================================================
   ONBOARDING
   ========================================================= */
var OB=null;
function openOnboarding(startStep){
  var p=S.profile||{};
  OB={step:startStep||0,first:!S.profile,d:{name:p.name||'',sex:p.sex||'m',age:p.age||25,height:p.height||170,weight:p.weight||currentWeight()||70,goal:p.goal||'lose',target:p.target||'',pace:p.pace||0.5,activity:p.activity||1.375,hu:'cm'}};
  var ob=$('ob');ob.hidden=false;ob.classList.remove('out');
  ob.innerHTML='<div class="obtop"><button class="circ press" id="obB" aria-label="Back">'+ico('back')+'</button><div class="obbar"><i id="obP"></i></div>'+(OB.first?'<span style="width:38px"></span>':'<button class="circ press" id="obX" aria-label="Close">'+ico('x')+'</button>')+'</div><div class="obstage" id="obS"></div><button class="btn press" id="obN">Continue</button>';
  $('obB').onclick=function(){hap('light');obGo(OB.step-1)};
  if($('obX'))$('obX').onclick=function(){hap('light');closeOnboarding()};
  $('obN').onclick=obNext;
  obGo(OB.step,true);
}
var OBN=6;
function obGo(n,instant){
  if(n<0)return;if(!OB.first&&n<1)return;
  var old=$('obS').querySelector('.step'),dir=n>=OB.step?1:-1;OB.step=n;
  var el=document.createElement('div');el.className='step '+(instant?'':(dir>0?'r':'l'));el.innerHTML=obHTML(n);$('obS').appendChild(el);
  if(old){old.className='step '+(dir>0?'l':'r');setTimeout(function(){old.remove()},500)}
  requestAnimationFrame(function(){requestAnimationFrame(function(){el.className='step'})});
  $('obP').style.width=(n/(OBN-1)*100)+'%';
  $('obB').style.visibility=n===0||(!OB.first&&n===1)?'hidden':'visible';
  $('obN').textContent=n===0?'Get started':n===OBN-1?(OB.first?'Start tracking':'Save plan'):'Continue';
  obMount(el,n);
}
function opt(val,cur0,icon,t,s,key){return'<button class="opt press" data-k="'+key+'" data-v="'+val+'" aria-pressed="'+(String(val)===String(cur0))+'"><span class="oi">'+icon+'</span><span><b>'+t+'</b>'+(s?'<small>'+s+'</small>':'')+'</span></button>'}
function obHTML(n){
  var d=OB.d;
  if(n===0)return'<div style="display:flex;flex-direction:column;align-items:center;gap:16px;text-align:center;padding-top:20px"><img class="logo" src="icon-192.png" alt=""><h1>Welcome to Fuel</h1><p>Your calorie, macro and body tracker. Let’s build a plan around you.</p></div>'+
    '<div style="display:flex;flex-direction:column;gap:16px;margin-top:14px">'+
    '<div class="feat"><span class="fi">'+ico('pen')+'</span><span><b>Type it, done</b><small>“2 eggs, 1 slice toast” or “2 roti, 1 bowl dal”: calories and macros appear as you type</small></span></div>'+
    '<div class="feat"><span class="fi">'+ico('target')+'</span><span><b>A plan for your body</b><small>Calories and macros from your height, weight and goal</small></span></div>'+
    (!IOS?'<div class="feat"><span class="fi">'+ico('drop')+'</span><span><b>Water and fasting</b><small>Glasses of water and a fasting timer, next to your food</small></span></div></div>':
    '<div class="feat"><span class="fi">'+ico('heart')+'</span><span><b>Apple Health sync</b><small>Steps, burned calories and weigh-ins in one place</small></span></div></div>')+
    '<button class="link press" id="obRestore" style="display:block;margin:22px auto 0;background:none;border:0;font-size:14px">I have a backup from another device</button>';
  if(n===1)return'<h1>About you</h1><p>Used to estimate how many calories your body burns.</p>'+
    '<div class="fld"><label for="oName">First name (optional)</label><input id="oName" type="text" autocomplete="given-name" value="'+esc(d.name)+'" placeholder="Your name"></div>'+
    '<div class="opts">'+opt('m',d.sex,'<b class="num">M</b>','Male','','sex')+opt('f',d.sex,'<b class="num">F</b>','Female','','sex')+'</div>'+
    '<div class="fld"><label for="oAge">Age</label><div class="stp"><button class="press" data-st="age" data-d="-1">−</button><input id="oAge" type="number" inputmode="numeric" value="'+d.age+'"><button class="press" data-st="age" data-d="1">+</button><span>years</span></div></div>';
  if(n===2)return'<h1>Height and weight</h1><p>Weigh yourself in the morning for the most accurate start.</p>'+
    (NATIVE?'<button class="btn2 press" id="oHK" style="display:flex;align-items:center;justify-content:center;gap:8px">'+heartSvg().replace('width="26" height="26"','width="20" height="20"')+'Fill in from Apple Health</button>':'')+
    '<div class="fld"><label>Height</label><div class="seg" id="oHU" style="margin-bottom:8px"><span class="pill"></span><button data-v="cm" class="'+(d.hu==='cm'?'on':'')+'">cm</button><button data-v="ft" class="'+(d.hu==='ft'?'on':'')+'">ft / in</button></div><div id="oHB"></div></div>'+
    '<div class="fld"><label for="oW">Weight</label><div class="stp"><button class="press" data-st="weight" data-d="-0.5">−</button><input id="oW" type="number" inputmode="decimal" value="'+d.weight+'"><button class="press" data-st="weight" data-d="0.5">+</button><span>kg</span></div></div>';
  if(n===3)return'<h1>Your goal</h1><p>Pick what you want, and how fast.</p><div class="opts">'+
    opt('lose',d.goal,ico('fire'),'Lose weight','Calorie deficit, high protein','goal')+opt('maintain',d.goal,ico('target'),'Maintain','Eat to your maintenance','goal')+opt('gain',d.goal,ico('bolt'),'Build muscle','Small surplus with training','goal')+'</div>'+
    '<div id="oGoalX"></div>';
  if(n===4)return'<h1>How active are you?</h1><p>Count daily movement and workouts, not steps alone.</p><div class="opts">'+ACT.map(function(a){return opt(a[0],d.activity,a[3],a[1],a[2],'activity')}).join('')+'</div>';
  if(n===5){var pr=obProfile(),P=plan(pr),E=eta(pr);
    return'<h1>'+(d.name?esc(d.name)+', your':'Your')+' plan</h1><div class="sumc"><div class="sub">Daily calories</div><div class="big"><b class="num" id="oK">0</b></div><div class="sub">Maintenance is '+fmt(P.tdee)+' kcal'+(d.goal!=='maintain'?' · '+(d.goal==='lose'?'−':'+')+fmt(Math.abs(P.kcal-P.tdee))+' a day':'')+'</div>'+
      '<div class="plan" style="margin-top:16px"><div><b class="num">'+P.p+'g</b><small>Protein</small></div><div><b class="num">'+P.c+'g</b><small>Carbs</small></div><div><b class="num">'+P.f+'g</b><small>Fat</small></div><div><b class="num">'+r1(P.water*0.25)+'L</b><small>Water</small></div></div></div>'+
      (E&&!E.done?'<div class="card" style="display:flex;gap:12px;align-items:center"><span class="circ">'+ico('cal')+'</span><span><b style="display:block">Reach '+r1(+d.target)+' kg around '+E.date.toLocaleDateString(LOC,{day:'numeric',month:'long',year:'numeric'})+'</b><span class="sub">About '+Math.round(E.weeks)+' weeks at '+d.pace+' kg a week</span></span></div>':'')+
      '<p class="hint">Mifflin–St Jeor estimate. Real needs vary by about 10%, so check your weight trend after 2–3 weeks and adjust.</p>';}
  return'';
}
function obMount(el,n){
  var d=OB.d;
  var rb=el.querySelector('#obRestore');if(rb)rb.onclick=function(){hap('light');restoreSheet()};
  el.addEventListener('click',function(e){
    var o=e.target.closest('.opt');if(o){hap('tick');var k=o.getAttribute('data-k'),v=o.getAttribute('data-v');d[k]=k==='activity'?+v:v;
      el.querySelectorAll('.opt[data-k="'+k+'"]').forEach(function(x){x.setAttribute('aria-pressed',x===o)});if(k==='goal')goalExtra();}
    var s=e.target.closest('[data-st]');if(s){hap('tick');var key=s.getAttribute('data-st'),inp=s.parentNode.querySelector('input');var v2=r1((parseFloat(inp.value)||0)+(+s.getAttribute('data-d')));inp.value=v2;inp.dispatchEvent(new Event('input',{bubbles:true}))}
  });
  if(n===1){$('oName').oninput=function(){d.name=this.value.trim().slice(0,30)};$('oAge').oninput=function(){d.age=+this.value}}
  if(n===2){
    function hb(){
      if(d.hu==='cm')$('oHB').innerHTML='<div class="stp"><button class="press" data-st="h" data-d="-1">−</button><input id="oH" type="number" inputmode="numeric" value="'+Math.round(d.height)+'"><button class="press" data-st="h" data-d="1">+</button><span>cm</span></div>';
      else{var tin=d.height/2.54,ft=Math.floor(tin/12),inch=Math.round(tin-ft*12);if(inch===12){ft++;inch=0}
        $('oHB').innerHTML='<div class="g2"><div class="stp"><input id="oFt" type="number" inputmode="numeric" value="'+ft+'" style="width:100%"><span>ft</span></div><div class="stp"><input id="oIn" type="number" inputmode="numeric" value="'+inch+'" style="width:100%"><span>in</span></div></div>'}
      var H=$('oH');if(H)H.oninput=function(){d.height=+this.value};
      var F=$('oFt'),I=$('oIn');if(F){var f=function(){d.height=Math.round(((+F.value||0)*12+(+I.value||0))*2.54)};F.oninput=f;I.oninput=f}
    }
    hb();placePills(el);
    $('oHU').onclick=function(e){var b=e.target.closest('button');if(!b)return;hap('tick');d.hu=b.getAttribute('data-v');$('oHU').querySelectorAll('button').forEach(function(x){x.classList.toggle('on',x===b)});placePills(el);hb()};
    $('oW').oninput=function(){d.weight=+this.value};
    if($('oHK'))$('oHK').onclick=function(){var b=this;b.textContent='Reading Apple Health…';healthProfile().then(function(r){
      if(r.height){d.height=r.height;hb()}if(r.weight){d.weight=r.weight;$('oW').value=r.weight}hap('success');
      b.textContent=r.height||r.weight?'Filled in from Apple Health':'No height or weight saved in Health yet';
    },function(e){hap('error');var m=String(e&&e.message||e||'');
      if(/entitlement/i.test(m)){S.prefs.hkBlocked=true;S.prefs.health=false;save();b.textContent='Health needs a shortcut on this install. Set it up later in Profile.'}
      else b.textContent='Apple Health isn\u2019t available'})};
  }
  if(n===3)goalExtra();
  if(n===5){hap('success');var P=plan(obProfile());setTimeout(function(){countTo($('oK'),P.kcal,1100)},250)}
}
function goalExtra(){
  var d=OB.d,x=$('oGoalX');if(!x)return;
  if(d.goal==='maintain'){x.innerHTML='';return}
  if(!d.target)d.target=d.goal==='lose'?r1(Math.max(40,d.weight-5)):r1(d.weight+3);
  if(d.goal==='lose'&&+d.target>=+d.weight)d.target=r1(d.weight-5);if(d.goal==='gain'&&+d.target<=+d.weight)d.target=r1(d.weight+3);
  var paces=d.goal==='lose'?[[0.25,'Relaxed','0.25 kg a week'],[0.5,'Recommended','0.5 kg a week'],[0.75,'Fast','0.75 kg a week, harder to keep']]:[[0.25,'Lean','0.25 kg a week, less fat gain'],[0.5,'Faster','0.5 kg a week']];
  if(!paces.some(function(p){return p[0]==d.pace}))d.pace=paces[Math.min(1,paces.length-1)][0];
  x.innerHTML='<div class="fld" style="margin-top:6px"><label for="oT">Target weight</label><div class="stp"><button class="press" data-st="t" data-d="-0.5">−</button><input id="oT" type="number" inputmode="decimal" value="'+d.target+'"><button class="press" data-st="t" data-d="0.5">+</button><span>kg</span></div></div>'+
    '<div class="fld"><label>Pace</label><div class="opts">'+paces.map(function(p){return opt(p[0],d.pace,'<b class="num" style="font-size:12px">'+p[0]+'</b>',p[1],p[2],'pace')}).join('')+'</div></div>';
  $('oT').oninput=function(){d.target=+this.value};
  x.querySelectorAll('.opt').forEach(function(o){o.addEventListener('click',function(){d.pace=+o.getAttribute('data-v')})});
}
function obProfile(){var d=OB.d;return{name:d.name,sex:d.sex,age:+d.age,height:+d.height,weight:+d.weight,goal:d.goal,target:d.goal==='maintain'?0:+d.target,pace:+d.pace,activity:+d.activity}}
function obValid(){
  var d=OB.d,n=OB.step;
  if(n===1&&!(d.age>=13&&d.age<=100))return'Enter an age between 13 and 100.';
  if(n===2&&!(d.height>=120&&d.height<=230))return'Enter a height between 120 and 230 cm.';
  if(n===2&&!(d.weight>=30&&d.weight<=250))return'Enter a weight between 30 and 250 kg.';
  if(n===3&&d.goal==='lose'&&!(+d.target<+d.weight&&+d.target>=35))return'Your target should be below your current weight.';
  if(n===3&&d.goal==='gain'&&!(+d.target>+d.weight))return'Your target should be above your current weight.';
  return'';
}
function obNext(){
  var e=obValid();if(e){hap('error');toastTop(e);return}
  hap('medium');
  if(OB.step<OBN-1){obGo(OB.step+1);return}
  var pr=obProfile(),old=S.profile;
  pr.startWeight=old&&old.startWeight?old.startWeight:pr.weight;
  S.profile=pr;
  var t=today();if(!S.weights[t]||Math.abs(S.weights[t].kg-pr.weight)>=0.05){if(!old||Math.abs((currentWeight()||0)-pr.weight)>=0.05)S.weights[t]={kg:pr.weight,src:'fuel',t:Date.now()}}
  if(OB.first)S.prefs.custom=null;
  save();hap('success');closeOnboarding();refresh();if(NATIVE&&!S.prefs.health)setTimeout(function(){syncMotion(false)},1200);
  if(OB.first){toast('Your plan is ready');if(NATIVE&&!S.prefs.health)setTimeout(function(){renderToday()},50)}else toast('Plan updated');
}
function closeOnboarding(){var ob=$('ob');ob.classList.add('out');setTimeout(function(){ob.hidden=true;ob.innerHTML=''},450)}
function toastTop(m){toast(m)}

/* =========================================================
   APPLE HEALTH VIA SHORTCUTS  (fuel://health?steps=..&active=..&weight=..)
   ========================================================= */
function num(v){
  if(v==null||v==='')return NaN;var s=String(v).toLowerCase().replace(/,/g,'').trim();
  var m=s.match(/-?\d+(\.\d+)?/);if(!m)return NaN;var n=parseFloat(m[0]);
  if(/lb/.test(s))n=n*0.45359237;
  return n;
}
function handleUrl(url){
  if(!url||String(url).indexOf('fuel:')!==0)return;
  /* buttons on the Dynamic Island / Lock Screen */
  var path=String(url).replace(/^fuel:\/*/i,'').split('?')[0].replace(/\/+$/,'').toLowerCase();
  if(path==='log'){if(sheetOpen)closeSheet();if(cur!=='today')go('today');setTimeout(function(){if(S.profile)composer(autoMeal())},sheetOpen?450:250);return}
  if(path==='fast'||path==='fast/end'){if(sheetOpen)closeSheet();if(cur!=='today')go('today');if(path==='fast/end'&&S.fast)setTimeout(function(){fastEnd(false)},300);return}
  var q={};
  try{(String(url).split('?')[1]||'').split('&').forEach(function(p){if(!p)return;var kv=p.split('=');q[decodeURIComponent(kv[0]).toLowerCase()]=decodeURIComponent((kv.slice(1).join('=')||'').replace(/\+/g,' '))})}catch(e){return}
  applyImport(q,/^\d{4}-\d{2}-\d{2}$/.test(q.date||'')?q.date:today(),true);
}
function applyImport(q,d,loud){
  var t=today(),H=S.health;H.days=H.days||{};
  var got=[],steps=num(q.steps),act=num(q.active),w=num(q.weight),ht=num(q.height);
  if(steps>=0){(H.days[d]=H.days[d]||{}).steps=Math.round(steps);H.days[d].src='shortcut';got.push(fmt(steps)+' steps')}
  if(act>=0){(H.days[d]=H.days[d]||{}).active=Math.round(act);got.push(fmt(act)+' active kcal')}
  if(d===t){if(steps>=0){H.steps=Math.round(steps);H.stepsDay=t}if(act>=0){H.active=Math.round(act);H.activeDay=t}H.importDay=t}
  if(w>20&&w<400){var ex=S.weights[d];
    if(!ex||ex.src!=='fuel'||Math.abs(ex.kg-w)>=0.05){S.weights[d]={kg:r1(w),src:'health',t:Date.now()};var last=weightList().slice(-1)[0];if(S.profile&&last&&last.d===d)S.profile.weight=r1(w)}
    got.push(r1(w)+' kg')}
  if(ht>100&&ht<250&&S.profile)S.profile.height=Math.round(ht);
  S.prefs.shortcut=true;S.prefs.hkBlocked=S.prefs.hkBlocked||!S.prefs.health;H.lastImport=Date.now();save();
  dirty();
  if(loud){if(sheetOpen)closeSheet();viewDate=d;if(cur!=='today')go('today');else renderToday()}
  else{renderToday();if(cur!=='today')RENDER[cur]()}
  hap(got.length?'success':'warning');
  toast(got.length?(loud?'From Apple Health: ':'Health updated: ')+got.join(' · '):'The shortcut sent no numbers. Check it in the setup guide.');
}
/* inbox written by the "Send Health Data to Fuel" Shortcuts action (runs without opening Fuel) */
var inboxBusy=false;
function checkInbox(){
  if(!NATIVE||inboxBusy)return;inboxBusy=true;
  call('Preferences','get',{key:'fuel.inbox'}).then(function(r){
    inboxBusy=false;if(!r||!r.value)return;
    var j;try{j=JSON.parse(r.value)}catch(e){return}
    var ts=+j.ts||0;if(ts&&ts<=(S.health.inboxTs||0))return;
    S.health.inboxTs=ts;
    call('Preferences','remove',{key:'fuel.inbox'}).catch(function(){});
    applyImport({steps:j.steps,active:j.active,weight:j.weight},dk(ts?new Date(ts):new Date()),false);
  },function(){inboxBusy=false});
}
var inboxTimers=[];
function burstInbox(){inboxTimers.forEach(clearTimeout);inboxTimers=[0,1500,4000,8000,15000].map(function(ms){return setTimeout(checkInbox,ms)})}
function shortcutGuide(){
  var base='fuel://health?steps=';
  function stp(n,t,b){return'<div class="feat"><span class="fi num" style="font-weight:800">'+n+'</span><span><b>'+t+'</b><small>'+b+'</small></span></div>'}
  openSheet('Health shortcut',
    '<p class="hint" style="margin-top:-4px">Build this once in Apple\u2019s <b style="color:var(--ink)">Shortcuts</b> app. It reads Apple Health and hands the numbers to Fuel in the background.</p>'+
    stp(1,'Create the shortcut','Open Shortcuts, tap <b>+</b>, and name it \u201cFuel Health\u201d.')+
    stp(2,'Add today\u2019s steps','Add <b>Find Health Samples</b>. Set Type to <b>Steps</b> and add the filter Start Date <b>is today</b>. Then add <b>Calculate Statistics</b> set to <b>Sum</b> of Health Samples.')+
    stp(3,'Add active calories','Add another <b>Find Health Samples</b> with Type <b>Active Energy</b> and Start Date <b>is today</b>, then another <b>Calculate Statistics</b> set to <b>Sum</b>.')+
    stp(4,'Add latest weight','Add <b>Find Health Samples</b> with Type <b>Weight</b>. Sort by <b>Start Date</b>, order <b>Latest First</b>, Limit <b>1</b>.')+
    stp(5,'Send it to Fuel','Search actions for <b>Fuel</b> and add <b>Send Health Data to Fuel</b>. Tap each blank and pick: Steps \u2192 first <b>Statistics</b>, Active Calories \u2192 second <b>Statistics</b>, Weight \u2192 <b>Health Samples</b> from step 4, then tap it again and choose <b>Value</b>.')+
    stp(6,'Test it','Tap \u25b6. The first time, tap <b>Allow</b> for Health access. Open Fuel and your numbers appear within a few seconds.')+
    stp(7,'Make it automatic','In the <b>Automation</b> tab tap <b>+</b> \u2192 <b>App</b> \u2192 choose <b>Fuel</b> \u2192 <b>Is Opened</b> \u2192 <b>Run Immediately</b> \u2192 pick \u201cFuel Health\u201d. Add <b>Time of Day</b> automations too (e.g. 1 PM and 9 PM); they run quietly without opening Fuel.')+
    '<p class="hint">Don\u2019t see the Fuel action? Open Fuel once, then restart the Shortcuts app.</p>'+
    '<p class="hint" style="margin-top:4px">Alternative: instead of step 5, add a <b>URL</b> action with <span style="font-family:ui-monospace,Menlo,monospace;color:var(--ink)">'+base+'[Statistics]&amp;active=[Statistics]&amp;weight=[Weight]</span> and then <b>Open URLs</b>. This opens Fuel each time.</p>'+
    '<button class="btn2 press" id="scCopy">Copy the link start</button>',
    function(){$('scCopy').onclick=function(){var p=navigator.clipboard&&navigator.clipboard.writeText?navigator.clipboard.writeText(base):Promise.reject();p.then(function(){hap('success');toast('Copied: '+base)},function(){toast(base)})}});
}
function initUrls(){
  if(!NATIVE)return;
  var app=plug('App');if(!app)return;
  try{app.addListener('appUrlOpen',function(ev){handleUrl(ev&&ev.url)})}catch(e){}
  /* Android Back: close the open sheet, then go back to Today, then leave the app */
  if(!IOS)try{app.addListener('backButton',function(){
    if(sheetOpen){closeSheet();return}
    var ob=$('ob');if(ob&&!ob.hidden)return;
    if(cur!=='today'){go('today');return}
    call('App','minimizeApp').catch(function(){call('App','exitApp').catch(function(){})});
  })}catch(e){}
  call('App','getLaunchUrl').then(function(r){if(r&&r.url)handleUrl(r.url)}).catch(function(){});
}

/* =========================================================
   PHONE NOTIFICATIONS (lock-screen pop-ups, content from your real numbers)
   ========================================================= */
var REM_DEF={on:false,meals:true,insights:true,water:true,reports:true,weigh:true,times:{breakfast:'08:45',lunch:'13:15',dinner:'20:30'}};
function rem(){var r=S.prefs.notif=Object.assign({},REM_DEF,S.prefs.notif||{});r.times=Object.assign({},REM_DEF.times,r.times||{});return r}
var remT=null;
function queueReminders(){if(!NATIVE)return;clearTimeout(remT);remT=setTimeout(scheduleReminders,1500)}
function at(k,hm){var d=pd(k),p=String(hm||'09:00').split(':');d.setHours(+p[0]||0,+p[1]||0,0,0);return d}
function pick(arr,n){return arr[Math.abs(n)%arr.length]}
var COPY={
  breakfast:[['Rise and dine ☀️','What’s for breakfast? “2 eggs, 1 slice toast” and you’re done.'],['Good morning, chef 🍳','Log breakfast in 5 seconds. Just type it like you’d say it.'],['Breakfast is calling 📞','Oats? Eggs? Idli? Tell Fuel and start the day on track.']],
  lunch:[['Lunch o’clock 🍽️','“1 chicken wrap, 1 apple”. That’s all it takes to log it.'],['Plate ready? 🍽️','Type your lunch before the first bite. Future you says thanks.'],['Lunch break 🥗','Salad, sandwich or rice and curry? Log it in one line.']],
  dinner:[['Dinner check-in 🌙','LEFT kcal left for today. Type what’s on the plate.'],['What’s cooking tonight? 🍲','You have LEFT kcal to play with. Log it in one line.'],['Last meal of the day ✨','LEFT kcal left. Close your day strong.']],
  tip:[['Snack smart 🥜','A cup of Greek yogurt = 17 g protein for about 125 kcal. Filling and quick.'],['Fibre check 🥗','An apple, a pear or a cup of berries adds 4–8 g fibre for under 100 kcal.'],['Protein hack 💪','Swap a slice of bread for 2 eggs to add about 10 g protein.'],['Drink math ☕','A large sweet coffee or bubble tea can be 300+ kcal. Try a smaller size today.'],['Hunger or thirst? 💧','Have a glass of water first. Thirst often feels like hunger.']],
  water:[['Hydration station 💧','ML so far. One glass now keeps you on track.'],['Sip check 🥤','ML of GOAL today. Time for a glass?'],['Water break 💦','You’re at ML. A quick glass, then tap + in Fuel.']]
};
function fill(t,o){return t.replace(/LEFT/g,fmt(o.left)).replace(/GOAL/g,o.goal).replace(/ML/g,o.ml)}
function insight(t){
  var s1=sum(dayList(t)),P=plan(),B=budget(t),gap=P.p-s1.p,left=B-s1.k;
  if(!dayList(t).length)return['Nothing logged yet today 👀','Type your meals in Fuel. “2 eggs, 1 slice toast” takes 5 seconds.'];
  if(gap>25){var sug=gap>45?'200 g chicken breast (62 g) or 1 scoop whey + 3 eggs (43 g)':gap>30?'150 g chicken breast (46 g) or 200 g tofu (32 g)':'2 boiled eggs (13 g) + 1 cup Greek yogurt (17 g)';return[fmt(gap)+' g protein to go 💪','Easy ways to close it: '+sug+'.']}
  if(left>700)return[fmt(left)+' kcal left today 🍽️','Plenty of room for a proper dinner. A plate of protein, rice and vegetables is about 550 kcal.'];
  if(left<0)return['You’re '+fmt(-left)+' kcal over 📊','No stress. Keep dinner light: soup and salad ≈ 200 kcal. One day won’t change your trend.'];
  return['On track today 🎯',fmt(left)+' kcal left and protein at '+Math.round(s1.p/P.p*100)+'%. Keep it going.'];
}
function wrap(t){
  var s1=sum(dayList(t)),P=plan(),B=budget(t);
  var pct=function(v,tg){return Math.round(v/tg*100)+'%'};
  var verdict=Math.abs(s1.k-B)<=B*0.1?'Right on target. 🔥':s1.k>B?'A bit over. Tomorrow’s a fresh start.':'Under budget. Make sure you’re eating enough protein.';
  return['Today: '+fmt(s1.k)+' / '+fmt(B)+' kcal 📊','Protein '+pct(s1.p,P.p)+' · Carbs '+pct(s1.c,P.c)+' · Fat '+pct(s1.f,P.f)+' · Fibre '+pct(s1.fi,P.fi)+'. '+verdict];
}
function scheduleReminders(){
  if(!NATIVE)return Promise.resolve();
  var R=rem(),list=[],now=Date.now()+60000,t=today(),P=plan();
  if(R.on&&S.profile){
    for(var d=0;d<7;d++){
      var k=sh(t,d),items=dayList(k),base=1000+d*20,n=pd(k).getDate();
      var push=function(id,when,pair,extra){if(+when<=now)return;list.push({id:id,title:pair[0],body:pair[1],schedule:{at:when},extra:extra})};
      var left=Math.max(0,budget(k)-sum(items).k);
      if(R.meals){
        if(!items.some(function(e){return e.meal==='breakfast'}))push(base+1,at(k,R.times.breakfast),pick(COPY.breakfast,n),{go:'meal',meal:'breakfast'});
        if(!items.some(function(e){return e.meal==='lunch'}))push(base+2,at(k,R.times.lunch),pick(COPY.lunch,n),{go:'meal',meal:'lunch'});
        if(!items.some(function(e){return e.meal==='dinner'})){var dp=pick(COPY.dinner,n);push(base+3,at(k,R.times.dinner),[dp[0],fill(dp[1],{left:left})],{go:'meal',meal:'dinner'})}
      }
      if(R.insights)push(base+4,at(k,'16:45'),d===0?insight(k):pick(COPY.tip,n),{go:'today'});
      if(R.reports){
        if(d===0&&items.length)push(base+5,at(k,'22:15'),wrap(k),{go:'progress'});
        else if(!items.length){var st=streak();push(base+5,at(k,'21:45'),[d===0&&st>1?'Your '+st+'-day streak is on the line 🔥':'Don’t break the chain 🔥','Nothing logged yet today. One line in Fuel keeps your streak alive.'],{go:'meal',meal:'dinner'})}
        if(pd(k).getDay()===0){var days=[],i;for(i=0;i<7;i++)days.push(sh(k,-i));var lg=days.filter(function(x){return dayList(x).length});
          if(lg.length)push(base+6,at(k,'19:00'),['Your week in Fuel 📅','Logged '+lg.length+' of 7 days, averaging '+fmt(lg.reduce(function(a,x){return a+sum(dayList(x)).k},0)/lg.length)+' kcal. Tap for the full picture.'],{go:'progress'})}
      }
      if(R.water&&d<3){var g=P.water*250,ml=+S.water[k]||0;
        [['11:30',0.3,7],['15:30',0.55,8],['18:30',0.8,9]].forEach(function(w){if(ml>=g*w[1])return;var c=pick(COPY.water,n+w[2]);push(base+w[2],at(k,w[0]),[c[0],fill(c[1],{ml:r1(ml/1000)+' L',goal:r1(g/1000)+' L'})],{go:'water'})})}
      if(R.weigh&&S.profile.goal!=='maintain'&&(pd(k).getDay()===1||pd(k).getDay()===4)&&!S.weights[k])
        push(base+10,at(k,'07:30'),['Weigh-in day ⚖️','Step on the scale before breakfast, then log it in Fuel. Twice a week shows your real trend.'],{go:'weigh'});
    }
  }
  return call('LocalNotifications','getPending').then(function(r){
    var old=((r&&r.notifications)||[]).filter(function(x){return x.id>=1000&&x.id<1200}).map(function(x){return{id:x.id}});
    return old.length?call('LocalNotifications','cancel',{notifications:old}):null;
  }).catch(function(){}).then(function(){return list.length?call('LocalNotifications','schedule',{notifications:list}):null}).catch(function(){});
}
function enableReminders(){
  return call('LocalNotifications','requestPermissions').then(function(r){
    if(r&&r.display==='granted'){rem().on=true;save();scheduleReminders();hap('success');toast('Notifications on');return true}
    rem().on=false;save();hap('error');
    openSheet('Notifications are off','<p class="hint">iOS has notifications switched off for Fuel. Open <b style="color:var(--ink)">Settings → Notifications → Fuel</b>, turn on Allow Notifications, then come back.</p><button class="btn2 press" id="ok">OK</button>',function(){$('ok').onclick=closeSheet});
    return false;
  }).catch(function(){toast('Notifications aren’t available here');return false});
}
function initNotifTaps(){
  var ln=plug('LocalNotifications');if(!ln)return;
  try{ln.addListener('localNotificationActionPerformed',function(a){
    var x=(a&&a.notification&&a.notification.extra)||{};
    setTimeout(function(){
      if(sheetOpen)closeSheet();viewDate=today();
      if(x.go==='progress'){go('progress');return}
      if(cur!=='today')go('today');else renderToday();
      if(x.go==='meal')setTimeout(function(){composer(x.meal||autoMeal())},350);
      else if(x.go==='weigh')setTimeout(function(){logWeight()},350);
      else if(x.go==='water'){var w=$('waterCard');if(w)w.scrollIntoView({behavior:'smooth',block:'center'})}
    },250);
  })}catch(e){}
}
function remindersCard(){
  var R=rem();
  function tr(key,label){return'<div class="row sub"><span class="rl"><b style="font-weight:600">'+label+'</b></span><input class="tin" type="time" data-rt="'+key+'" value="'+R.times[key]+'"></div>'}
  return'<div class="card"><div class="ch"><div><h2>Notifications</h2><span class="sub">Pop-ups on your phone, written from your real numbers</span></div><button class="sw" role="switch" id="remOn" aria-checked="'+R.on+'" aria-label="Notifications"></button></div>'+
    (R.on?'<div class="list">'+
      remRow('meals','Meal check-ins','Skipped when that meal is already logged')+(R.meals?tr('breakfast','Breakfast')+tr('lunch','Lunch')+tr('dinner','Dinner'):'')+
      remRow('insights','Smart insights','Protein gaps, calories left, food tips (4:45 PM)')+
      remRow('reports','Daily wrap and weekly report','10:15 PM recap, Sunday summary, streak saver')+
      remRow('water','Water','Only when you’re behind')+
      remRow('weigh','Weigh-in days','Monday and Thursday mornings')+'</div>':'<p class="hint">Like the apps you love: “48 g protein to go 💪”, “Today: 1,840 / 2,000 kcal 📊”, and a nudge at mealtimes.</p>')+'</div>';
}
function remRow(k,t,sub){return'<div class="row"><span class="rl"><b>'+t+'</b><small>'+sub+'</small></span><button class="sw" role="switch" data-rem="'+k+'" aria-checked="'+!!rem()[k]+'" aria-label="'+t+'"></button></div>'}
function bindReminders(root){
  var on=root.querySelector('#remOn');if(!on)return;
  on.onclick=function(){hap('medium');if(rem().on){rem().on=false;save();scheduleReminders();renderProfile()}else enableReminders().then(function(){renderProfile()})};
  root.querySelectorAll('[data-rem]').forEach(function(sw){sw.onclick=function(){var k=sw.getAttribute('data-rem');rem()[k]=!rem()[k];hap('medium');save();renderProfile()}});
  root.querySelectorAll('[data-rt]').forEach(function(inp){inp.onchange=function(){if(!inp.value)return;rem().times[inp.getAttribute('data-rt')]=inp.value;hap('tick');save();toast('Time saved')}});
}
function offerReminders(){
  if(!NATIVE||rem().on||S.prefs.notifAsked||!S.profile)return;
  S.prefs.notifAsked=true;save();
  openSheet('Turn on notifications?','<div class="npv"><div class="npc"><span class="npi"><img src="icon-192.png" alt=""></span><span class="bt"><b>48 g protein to go 💪</b><small>Easy ways to close it: 2 boiled eggs + 1 cup Greek yogurt.</small></span><span class="bn">now</span></div><div class="npc"><span class="npi"><img src="icon-192.png" alt=""></span><span class="bt"><b>Lunch o’clock 🍽️</b><small>“1 chicken wrap, 1 apple”. That’s all it takes to log it.</small></span><span class="bn">1h ago</span></div></div>'+
    '<p class="hint" style="text-align:center">Fuel sends pop-ups like these, written from your own numbers. It skips anything you’ve already done.</p><button class="btn press" id="yes">Turn on notifications</button><button class="btn2 press" id="no">Not now</button>',function(){
    $('yes').onclick=function(){closeSheet();enableReminders().then(function(){if(cur==='profile')renderProfile()})};$('no').onclick=closeSheet});
}

/* =========================================================
   IN-APP NOTIFICATIONS + BADGES
   ========================================================= */
function feed(){return S.feed=S.feed||[]}
function notify(n,opts){
  opts=opts||{};
  var item=Object.assign({id:uid('n_'),t:Date.now(),read:false},n);
  feed().unshift(item);if(feed().length>80)feed().length=80;
  if(!opts.quiet)banner(item);
  updateBell();
  return item;
}
function updateBell(){var b=$('bellN');if(!b)return;var n=feed().filter(function(x){return!x.read}).length;b.hidden=!n;b.textContent=n>9?'9+':n}
var bannerQ=[],bannerOn=false;
function banner(item){bannerQ.push(item);if(!bannerOn)nextBanner()}
function nextBanner(){
  var item=bannerQ.shift();if(!item){bannerOn=false;return}bannerOn=true;
  var el=document.createElement('button');el.className='banner';
  el.innerHTML='<span class="bi" style="background:'+(item.col||'#ff8a3a')+'22">'+esc(item.icon||'🔔')+'</span><span class="bt"><b>'+esc(item.title)+'</b><small>'+esc(item.body||'')+'</small></span><span class="bn">now</span>';
  document.body.appendChild(el);hap(item.kind==='badge'?'success':'light');
  requestAnimationFrame(function(){requestAnimationFrame(function(){el.classList.add('on')})});
  var gone=false,y0=null;
  function hide(){if(gone)return;gone=true;el.classList.remove('on');setTimeout(function(){el.remove();setTimeout(nextBanner,150)},450)}
  var t=setTimeout(hide,4200);
  el.onclick=function(){clearTimeout(t);hide();item.read=true;save();updateBell();openItem(item)};
  el.addEventListener('pointerdown',function(e){y0=e.clientY});
  el.addEventListener('pointermove',function(e){if(y0!==null&&e.clientY-y0<-25){clearTimeout(t);hide()}});
}
function openItem(it){
  var g=it.go||{};
  if(g.badge){badgeSheet(g.badge);return}
  if(g.tab&&g.tab!==cur){if(sheetOpen)closeSheet();go(g.tab)}else if(sheetOpen)closeSheet();
}
function ago(t){var m=Math.round((Date.now()-t)/60000);if(m<1)return'now';if(m<60)return m+'m';var h=Math.round(m/60);if(h<24)return h+'h';var d=Math.round(h/24);return d<7?d+'d':new Date(t).toLocaleDateString(LOC,{day:'numeric',month:'short'})}
function openFeed(){
  var f=feed(),t0=new Date();t0.setHours(0,0,0,0);
  function row(it){return'<button class="nrow press'+(it.read?'':' unread')+'" data-n="'+it.id+'"><span class="bi" style="background:'+(it.col||'#ff8a3a')+'22">'+esc(it.icon||'🔔')+'</span><span class="bt"><b>'+esc(it.title)+'</b><small>'+esc(it.body||'')+'</small></span><span class="bn">'+ago(it.t)+'</span></button>'}
  var td=f.filter(function(x){return x.t>=+t0}),old=f.filter(function(x){return x.t<+t0});
  var h=f.length?(td.length?'<h4 class="nh">Today</h4><div class="ncard">'+td.map(row).join('')+'</div>':'')+(old.length?'<h4 class="nh">Earlier</h4><div class="ncard">'+old.map(row).join('')+'</div>':'')
    :'<div style="text-align:center;padding:30px 10px"><div style="font-size:44px">🔔</div><h3 style="margin-top:10px">Nothing yet</h3><p class="hint" style="margin-top:6px">Goals you hit, badges you earn and your daily and weekly reports show up here.</p></div>';
  openSheet('Notifications',h,function(root){
    root.onclick=function(e){var r=e.target.closest('[data-n]');if(!r)return;hap('light');var it=f.filter(function(x){return x.id===r.getAttribute('data-n')})[0];if(it)openItem(it)};
  });
  setTimeout(function(){f.forEach(function(x){x.read=true});save();updateBell()},600);
}

/* ---- daily + weekly digests (created on first open of a new day) ---- */
function dailyDigest(){
  if(!S.profile)return;var t=today();
  if(S.lastDigest===t)return;var first=!S.lastDigest;S.lastDigest=t;
  if(first){save();return}
  var y=sh(t,-1),L=dayList(y);
  if(L.length){var s1=sum(L),P=plan(),diff=s1.k-P.kcal,ok=Math.abs(diff)<=P.kcal*0.1;
    notify({kind:'recap',icon:ok?'✅':diff>0?'📊':'📉',col:ok?'#34d399':'#fbbf24',title:'Yesterday: '+fmt(s1.k)+' kcal',
      body:(ok?'Right on target. ':diff>0?fmt(diff)+' over your goal. ':fmt(-diff)+' under your goal. ')+fmt(s1.p)+' g protein'+(S.water[y]?' · '+r1(S.water[y]/1000)+' L water':'')+'.',go:{tab:'progress'}},{quiet:false});
  }
  if(pd(t).getDay()===1){
    var days=[],i;for(i=1;i<=7;i++)days.push(sh(t,-i));
    var lg=days.filter(function(k){return dayList(k).length});
    if(lg.length){var avg=lg.reduce(function(a,k){return a+sum(dayList(k)).k},0)/lg.length;
      var ws=weightList().filter(function(w){return w.d>=days[6]&&w.d<=days[0]}),wtxt='';
      if(ws.length>1){var dw=ws[ws.length-1].kg-ws[0].kg;wtxt=' Weight '+(dw<=0?'down ':'up ')+r1(Math.abs(dw))+' kg.'}
      notify({kind:'weekly',icon:'📅',col:'#7aa2ff',title:'Your week in review',body:'Logged '+lg.length+' of 7 days, averaging '+fmt(avg)+' kcal.'+wtxt,go:{tab:'progress'}});
    }
  }
  save();
}

/* ---- live goal events for today ---- */
function goalEvents(){
  if(!S.profile)return;var t=today(),ev=S.ev=S.ev||{};
  if(ev.d!==t){S.ev=ev={d:t}}
  var s1=sum(dayList(t)),P=plan(),B=budget(t),ml=+S.water[t]||0;
  if(!ev.pro&&s1.p>=P.p){ev.pro=1;notify({kind:'goal',icon:'💪',col:'#7aa2ff',title:'Protein goal hit',body:fmt(s1.p)+' g today. Great for keeping muscle while you '+(S.profile.goal==='gain'?'build.':'cut.')})}
  if(!ev.water&&ml>=P.water*250){ev.water=1;notify({kind:'goal',icon:'💧',col:'#4cc3ff',title:'Water goal reached',body:r1(ml/1000)+' L today. Nicely done.'})}
  if(!ev.near&&s1.k>=B*0.9&&s1.k<=B){ev.near=1;notify({kind:'goal',icon:'🎯',col:'#34d399',title:'Almost at your budget',body:fmt(B-s1.k)+' kcal left for today.'})}
  if(!ev.over&&s1.k>B*1.05){ev.over=1;notify({kind:'goal',icon:'⚠️',col:'#fbbf24',title:'Over today’s budget',body:fmt(s1.k-B)+' kcal over. One day won’t change your trend; your weekly average matters more.'})}
}

/* ---- badges ---- */
function longest(keys){
  if(!keys.length)return 0;keys=keys.slice().sort();var best=1,run=1;
  for(var i=1;i<keys.length;i++){if(daysBetween(keys[i-1],keys[i])===1){run++;if(run>best)best=run}else if(keys[i]!==keys[i-1])run=1}
  return best;
}
function stats(){
  var P=plan(),dd=byDay(),keys=Object.keys(dd).sort(),t=today();
  var proD=[],calD=[],watD=[];
  keys.forEach(function(k){var s1=sum(dd[k]);if(s1.p>=P.p)proD.push(k);if(k<t||s1.k>=P.kcal*0.9){if(Math.abs(s1.k-P.kcal)<=P.kcal*0.1)calD.push(k)}});
  Object.keys(S.water).forEach(function(k){if(S.water[k]>=P.water*250)watD.push(k)});
  var g=S.profile&&S.profile.goal,ch=g==='gain'?currentWeight()-startWeight():startWeight()-currentWeight();
  return{foods:S.entries.length,ai:S.entries.filter(function(e){return e.src==='ai'}).length,
    streak:Math.max(longest(keys),streak()),pro:proD.length,proRun:longest(proD),cal:calD.length,water:watD.length,waterRun:longest(watD),
    weighs:weightList().length,change:g&&g!=='maintain'?ch:0,goalDone:!!(eta()&&eta().done),
    early:S.entries.some(function(e){return e.meal==='breakfast'&&e.ts&&new Date(e.ts).getHours()<9}),days:keys.length};
}
var BADGES=[
  ['first','🍽️','First Bite','Log your first food','#ff9b42',function(x){return x.foods},1],
  ['snap','🤖','AI Assist','Log a food that AI looked up for you','#f472b6',function(x){return x.ai},1],
  ['early','🌅','Early Bird','Log breakfast before 9 AM','#fbbf24',function(x){return x.early?1:0},1],
  ['s3','🔥','On Fire','Log food 3 days in a row','#ff6a2b',function(x){return x.streak},3],
  ['s7','⚡','Week Warrior','7-day logging streak','#ff6a2b',function(x){return x.streak},7],
  ['s14','🌟','Fortnight Strong','14-day logging streak','#ff6a2b',function(x){return x.streak},14],
  ['s30','👑','Monthly Master','30-day logging streak','#ff6a2b',function(x){return x.streak},30],
  ['pro1','💪','Protein Pro','Hit your protein goal','#7aa2ff',function(x){return x.pro},1],
  ['pro5','🥩','Protein Machine','Hit your protein goal 5 days in a row','#7aa2ff',function(x){return x.proRun},5],
  ['wat1','💧','Hydrated','Reach your water goal','#4cc3ff',function(x){return x.water},1],
  ['wat7','🌊','Water Week','Reach your water goal 7 days in a row','#4cc3ff',function(x){return x.waterRun},7],
  ['cal1','🎯','Bullseye','Finish a day within 10% of your calorie goal','#34d399',function(x){return x.cal},1],
  ['cal7','🏹','Sharpshooter','7 days within 10% of your goal','#34d399',function(x){return x.cal},7],
  ['w1','⚖️','Scale Starter','Log your first weigh-in','#c4b5fd',function(x){return x.weighs},1],
  ['w10','📈','Trend Tracker','Log 10 weigh-ins','#c4b5fd',function(x){return x.weighs},10],
  ['kg1','🥇','First Kilo','Move 1 kg toward your goal','#34d399',function(x){return x.change},1],
  ['kg5','🏆','Five Down','Move 5 kg toward your goal','#34d399',function(x){return x.change},5],
  ['goal','🎉','Goal Reached','Reach your target weight','#ffd166',function(x){return x.goalDone?1:0},1],
  ['f100','📚','Century','Log 100 foods','#ff9b42',function(x){return x.foods},100],
  ['d50','🗓️','Committed','Log food on 50 different days','#ff9b42',function(x){return x.days},50]
];
function badgeById(id){return BADGES.filter(function(b){return b[0]===id})[0]}
var evalT=null;
function queueEval(){clearTimeout(evalT);evalT=setTimeout(function(){evaluate(false)},500)}
function evaluate(boot){
  if(!S.profile)return;
  var x=stats(),got=S.badges=S.badges||{},fresh=[];
  BADGES.forEach(function(b){if(!got[b[0]]&&b[5](x)>=b[6]){got[b[0]]=Date.now();fresh.push(b)}});
  if(!boot)goalEvents();
  if(fresh.length){
    var first=!S.badgesSeen;S.badgesSeen=true;
    if(fresh.length>2){
      fresh.forEach(function(b){notify({kind:'badge',icon:b[1],col:b[4],title:'Badge: '+b[2],body:b[3]+'.',go:{badge:b[0]}},{quiet:true})});
      notify({kind:'badge',icon:'🏅',col:'#ffd166',title:'You earned '+fresh.length+' badges',body:first?'Based on what you’ve logged so far. Tap to see them.':'Tap to see them.',go:{tab:'profile'}},{quiet:true});
      banner(feed()[0]);
    }else fresh.forEach(function(b){notify({kind:'badge',icon:b[1],col:b[4],title:'Badge unlocked: '+b[2],body:b[3]+'.',go:{badge:b[0]}})});
    confetti();
  }
  if(fresh.length||!boot){var raw=snapshot();try{localStorage.setItem(KEY,raw)}catch(e){}}
  if(cur==='profile'&&fresh.length)renderProfile();
}
function badgesCard(){
  var got=S.badges||{},x=stats(),n=BADGES.filter(function(b){return got[b[0]]}).length;
  return'<div class="card"><div class="ch"><div><h2>Badges</h2><span class="sub">'+n+' of '+BADGES.length+' earned</span></div></div><div class="bgrid">'+
    BADGES.map(function(b){var on=!!got[b[0]],p=on?1:clamp(b[5](x)/b[6],0,1),C=2*Math.PI*27;
      return'<button class="bdg press'+(on?' on':'')+'" data-b="'+b[0]+'"><span class="bring"><svg viewBox="0 0 62 62"><circle class="bt" cx="31" cy="31" r="27" fill="none" stroke-width="3"/>'+
        (p>0?'<circle class="bp" cx="31" cy="31" r="27" fill="none" stroke-width="3" stroke-linecap="round" stroke-dasharray="'+C.toFixed(1)+'" stroke-dashoffset="'+(C*(1-p)).toFixed(1)+'" transform="rotate(-90 31 31)"/>':'')+
        '</svg><span class="be">'+b[1]+'</span></span><small>'+b[2]+'</small></button>'}).join('')+'</div></div>';
}
function bindBadges(root){root.querySelectorAll('[data-b]').forEach(function(el){el.onclick=function(){hap('light');badgeSheet(el.getAttribute('data-b'))}})}
function badgeSheet(id){
  var b=badgeById(id);if(!b)return;var got=(S.badges||{})[id],v=b[5](stats()),p=clamp(v/b[6],0,1);
  openSheet(b[2],'<div style="text-align:center;padding:4px 0 8px"><div class="bigb'+(got?' on':'')+'" style="--bc:'+b[4]+'">'+b[1]+'</div><p class="hint" style="margin-top:14px;font-size:15px">'+b[3]+'.</p>'+
    (got?'<p class="status ok" style="margin-top:8px">Earned '+new Date(got).toLocaleDateString(LOC,{day:'numeric',month:'long',year:'numeric'})+'</p>':
      '<div class="prog" style="margin:16px 0 6px"><i style="transform:scaleX('+p.toFixed(3)+')"></i></div><p class="sub num">'+(b[6]>1?r1(Math.max(0,Math.min(v,b[6])))+' of '+b[6]:'Not yet')+'</p>')+'</div>',
    function(){if(got)setTimeout(confetti,250)});
}
function confetti(){
  if(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  var c=document.createElement('canvas'),W=innerWidth,H=innerHeight,dpr=Math.min(2,devicePixelRatio||1);
  c.className='confetti';c.width=W*dpr;c.height=H*dpr;document.body.appendChild(c);
  var x=c.getContext('2d');x.scale(dpr,dpr);
  var cols=getComputedStyle(document.documentElement).getPropertyValue('color-scheme').indexOf('dark')>-1?['#f3f2ee','#9a9a96','#5c5c5a','#d8d7d2']:['#0d0d0e','#55555a','#9a9a9e','#c8c8c4'],P=[];
  for(var i=0;i<90;i++)P.push({x:W/2+(Math.random()-.5)*60,y:H*0.38,vx:(Math.random()-.5)*11,vy:-Math.random()*13-4,r:Math.random()*6+4,a:Math.random()*6,va:(Math.random()-.5)*.4,c:cols[i%cols.length]});
  var t0=performance.now();
  (function f(t){var e=t-t0;x.clearRect(0,0,W,H);
    P.forEach(function(p){p.vy+=0.38;p.vx*=0.985;p.x+=p.vx;p.y+=p.vy;p.a+=p.va;x.save();x.globalAlpha=Math.max(0,1-e/1800);x.translate(p.x,p.y);x.rotate(p.a);x.fillStyle=p.c;x.fillRect(-p.r/2,-p.r/4,p.r,p.r/2);x.restore()});
    if(e<1800)requestAnimationFrame(f);else c.remove()})(t0);
}

/* =========================================================
   TYPE-TO-LOG: food database, line parser, composer
   ========================================================= */
var STOP={'with':1,'of':1,'and':1,'the':1,'a':1,'an':1,'some':1,'little':1,'bit':1,'my':1,'had':1,'ate':1,'i':1,'for':1,'in':1,'x':1,'add':1,'plus':1,'homemade':1,'home':1,'made':1,'fresh':1};
function nrm(s){return String(s||'').toLowerCase().replace(/&/g,' and ').replace(/[’'`]/g,'').replace(/[^a-z0-9ऀ-ॿ.\/½¼¾\s-]/g,' ').replace(/-/g,' ').replace(/\s+/g,' ').trim()}
function stem(t){if(t.length>4&&/ies$/.test(t))return t.slice(0,-3)+'y';if(t.length>4&&/(oes|ches|shes)$/.test(t))return t.slice(0,-2);if(t.length>3&&/s$/.test(t)&&!/(ss|us|is)$/.test(t))return t.slice(0,-1);return t}
function toks(s){return nrm(s).split(' ').filter(function(t){return t&&!STOP[t]}).map(stem)}
var DB=[],DBK=[],DBX={};
function buildDB(){
  DB=(window.FOOD_DB||[]).map(function(r,i){return{id:'d'+i,name:r[0],al:r[1].split(';'),k:r[2],p:r[3],c:r[4],f:r[5],fi:r[6],units:r[7],pri:r[8]}});
  /* USDA FoodData Central, loaded after start-up (foods-usda.js); below Fuel's own foods in ranking */
  (window.FOOD_DB_USDA||[]).forEach(function(r,i){DB.push({id:'u'+i,name:r[0],al:r[1]?r[1].split(';'):[],k:r[2],p:r[3],c:r[4],f:r[5],fi:r[6],units:r[7],pri:r[8]||0,src:'usda'})});
  (S.myFoods||[]).forEach(function(m){DB.push(m)});
  DBK=[];DBX={};DB.forEach(function(f){
    var keys=[f.name.replace(/\(.*?\)/g,'')].concat(f.al);
    keys.forEach(function(k,ki){var t=toks(k);if(!t.length)return;var e={f:f,t:t,j:t.join(' '),nm:ki===0},n=DBK.push(e)-1,seen={};
      /* index by the first two letters of each word, so a search only scores keys that share a word start */
      t.forEach(function(w){var p=w.slice(0,2);if(seen[p])return;seen[p]=1;(DBX[p]||(DBX[p]=[])).push(n)})});
  });
  matchCache={};
}
var usdaLoading=false;
function loadUSDA(){
  if(usdaLoading||window.FOOD_DB_USDA)return;usdaLoading=true;
  var s=document.createElement('script');s.src='foods-usda.js';s.async=true;
  s.onload=function(){buildDB();if(CP)cpRender()};
  s.onerror=function(){usdaLoading=false};
  document.body.appendChild(s);
}
function lev1(a,b){if(Math.abs(a.length-b.length)>1)return false;var i=0,j=0,e=0;while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++}else{if(++e>1)return false;if(a.length>b.length)i++;else if(b.length>a.length)j++;else{i++;j++}}}return e+(a.length-i)+(b.length-j)<=1}
function tokMatch(q,k){if(q===k)return 1;if(q.length>=4&&k.indexOf(q)===0)return 0.85;if(k.length>=4&&q.indexOf(k)===0)return 0.8;if(q.length>=5&&k.length>=5&&lev1(q,k))return 0.75;return 0}
var matchCache={};
var BRANDS={kfc:1,mcdonald:1,wendy:1,popeye:1,starbuck:1,dunkin:1,subway:1,domino:1,chipotle:1,arby:1,hardee:1,kellogg:1,nestle:1,amul:1,haldiram:1,maggi:1,cadbury:1,britannia:1,parle:1,lay:1,oreo:1,nutella:1,quaker:1,heinz:1,pringle:1,cheerio:1,nabisco:1};
function search(q,limit){
  var qt=toks(q);if(!qt.length)return[];var key=qt.join(' ')+'|'+(limit||0);if(matchCache[key])return matchCache[key];
  var best={},qj=qt.join(' '),wantRaw=/\braw|dry\b/.test(q),cand={},list=[],qBrands=qt.filter(function(t){return BRANDS[t]});
  qt.forEach(function(w){(DBX[w.slice(0,2)]||[]).forEach(function(n){if(!cand[n]){cand[n]=1;list.push(DBK[n])}})});
  list.forEach(function(e){
    var s;
    if(e.j===qj)s=100;
    else{var m=0;qt.forEach(function(t){var b=0;for(var i=0;i<e.t.length;i++){var v=tokMatch(t,e.t[i]);if(v>b)b=v}m+=b});
      var qc=m/qt.length;if(qc<0.5)return;var kc=Math.min(1,m/e.t.length);s=62*qc+28*kc;}
    s+=e.f.pri*6+(e.nm?1:0);if(!wantRaw&&/\(raw|\(dry/.test(e.f.name))s-=6;
    /* a brand in the search must be in the food: "kfc chicken breast" is KFC's, not plain chicken */
    if(qBrands.length&&qBrands.some(function(b){return e.t.indexOf(b)<0&&e.f.name.toLowerCase().replace(/[’']/g,'').indexOf(b)<0}))s-=30;
    if(!best[e.f.id]||best[e.f.id].s<s)best[e.f.id]={f:e.f,s:s};
  });
  var out=Object.keys(best).map(function(k){return best[k]}).sort(function(a,b){return b.s-a.s}).slice(0,limit||8);
  matchCache[key]=out;return out;
}
var NUMW={a:1,an:1,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,twelve:12,dozen:12,half:0.5,quarter:0.25,ek:1,do:2,teen:3,char:4,aadha:0.5,adha:0.5};
var UNITW={piece:'pc',pieces:'pc',pc:'pc',pcs:'pc',no:'pc',nos:'pc',number:'pc',bowl:'bowl',bowls:'bowl',katori:'bowl',katoris:'bowl',vati:'bowl',cup:'cup',cups:'cup',mug:'cup',glass:'glass',glasses:'glass',plate:'plate',plates:'plate',slice:'slice',slices:'slice',tbsp:'tbsp',tablespoon:'tbsp',tablespoons:'tbsp',tbs:'tbsp',tsp:'tsp',teaspoon:'tsp',teaspoons:'tsp',spoon:'tsp',spoons:'tsp',chammach:'tsp',scoop:'scoop',scoops:'scoop',handful:'handful',mutthi:'handful',pack:'pack',packet:'pack',packets:'pack',pkt:'pack',bar:'bar',bars:'bar',can:'can',cans:'can',bottle:'bottle',bottles:'bottle',serving:'serving',servings:'serving',peg:'peg',pegs:'peg',shot:'shot',shots:'shot',cube:'cube',cubes:'cube',sachet:'sachet',g:'g',gm:'g',gms:'g',gram:'g',grams:'g',gr:'g',kg:'kg',ml:'ml',l:'l',ltr:'l',litre:'l',liter:'l',litres:'l'};
var SIZEW={small:'sm',chota:'sm',medium:'md',large:'lg',big:'lg',bada:'lg',full:'full',regular:'md'};
var GEN={bowl:150,cup:200,glass:250,plate:250,slice:30,tbsp:15,tsp:5,scoop:30,handful:30,pack:50,bar:40,can:330,bottle:500,serving:100,peg:30,shot:30,cube:15,sachet:8};
function parseNum(t){if(/^\d+(\.\d+)?$/.test(t))return parseFloat(t);if(/^\d+\/\d+$/.test(t)){var a=t.split('/');return+a[0]/+a[1]}if(t==='½')return 0.5;if(t==='¼')return 0.25;if(t==='¾')return 0.75;if(NUMW[t]!==undefined)return NUMW[t];return null}
function parseLine(raw){
  var s=nrm(raw).replace(/(\d)(g|gm|gms|kg|ml|l|ltr|pc|pcs|kcal|cal)\b/g,'$1 $2').replace(/\bx\s*(\d)/g,' $1').replace(/(\d)\s*x\b/g,'$1 ');
  if(!s)return null;
  var w=s.split(' '),qty=null,unit=null,size=null,rest=[],kcal=null,i,sizeWord=null,sizePos=0,unitWord=null,unitPos=0;
  for(i=0;i<w.length;i++){
    var t=w[i],n=parseNum(t);
    if(n!==null&&/^(kcal|cal|calories|calorie)$/.test(w[i+1]||'')){kcal=n;i++;continue}
    if(n!==null&&!(NUMW[t]&&t.length<=2&&qty!==null)){
      if(qty!==null&&/^\d+\/\d+$/.test(t))qty+=n;else if(qty===null)qty=n;else rest.push(t);continue}
    var prevNum=i>0&&parseNum(w[i-1])!==null,metric=/^(g|gm|gms|gram|grams|gr|kg|ml|l|ltr|litre|liter|litres)$/.test(t);
    if(UNITW[t]&&!unit&&(metric?prevNum:(qty!==null||i<w.length-1))){unit=UNITW[t];if(!metric){unitWord=t;unitPos=rest.length}continue}
    if(SIZEW[t]){size=SIZEW[t];sizeWord=t;sizePos=rest.length;continue}
    rest.push(t);
  }
  var q2=sizeWord?rest.slice(0,sizePos).concat([sizeWord],rest.slice(sizePos)).join(' '):null;
  /* the unit word may be part of the food's name: "protein bar", "burrito bowl", "espresso shot" */
  var q3=unitWord&&rest.length?rest.slice(0,unitPos).concat([unitWord],rest.slice(unitPos)).join(' '):null;
  /* "2 egg omelette" = one omelette made with 2 eggs */
  if(/omelet/.test(rest.join(' '))&&/\begg/.test(rest.join(' '))&&qty&&qty<=6){qty=qty/2;rest=rest.filter(function(x){return!/^egg/.test(x)})}
  return{raw:raw,q:rest.join(' '),q2:q2,q3:q3,qty:qty===null?1:qty,hasQty:qty!==null,unit:unit,size:size,kcal:kcal};
}
function unitGrams(f,unit,size){
  var u={};f.units.forEach(function(x){u[x[0]]=x[1]});
  var def=f.units[0];
  if(unit==='g'||unit==='ml')return{g:1,label:unit};if(unit==='kg'||unit==='l')return{g:1000,label:unit};
  var mult=size==='sm'?0.7:size==='lg'?1.35:1,label;
  if(size&&u[size]&&!unit)return{g:u[size],label:{sm:'small',md:'medium',lg:'large'}[size]};
  if(!unit){var dl=def[0]==='g'?'serving':def[0];return{g:(def[1]<=1?100:def[1])*mult,label:dl}}
  if(unit==='plate'&&size==='full')mult=1;
  var g=u[unit]||(unit==='pc'?(u.pc||def[1]):unit==='bowl'&&u.katori?u.katori:GEN[unit]||def[1]);
  return{g:g*mult,label:unit};
}
function fmtQty(q){return q===0.5?'½':q===0.25?'¼':q===1.5?'1½':String(r1(q))}
function resolve(p,ov){
  if(!p)return null;
  var f=null,score=0,alts=[];
  if(ov&&ov.fid){f=DB.filter(function(x){return x.id===ov.fid})[0]||null;score=100}
  if(!f&&p.q){alts=search(p.q,6);if(alts[0]){f=alts[0].f;score=alts[0].s}
    if(p.q2){var a2=search(p.q2,6);if(a2[0]&&a2[0].s>score+5){alts=a2;f=a2[0].f;score=a2[0].s;p=Object.assign({},p,{size:null})}}
    /* an exact name that includes the unit word beats a match on the rest alone */
    if(p.q3){var a3=search(p.q3,6);if(a3[0]&&(a3[0].s>=100||a3[0].s>score+5)){alts=a3;f=a3[0].f;score=a3[0].s;p=Object.assign({},p,{unit:null})}}}
  if(p.kcal!==null){
    var name=f&&score>=70?f.name:(p.q?p.q.replace(/\b\w/g,function(c){return c.toUpperCase()}):'Quick add');
    var ratio=f&&score>=70&&f.k?p.kcal/f.k:0;
    return{p:p,f:null,quick:true,name:name,grams:0,label:fmt(p.kcal)+' kcal',k:p.kcal,pr:f&&ratio?f.p*ratio:0,c:f&&ratio?f.c*ratio:0,fa:f&&ratio?f.f*ratio:0,fi:f&&ratio?f.fi*ratio:0,ok:true,alts:alts};
  }
  if(!f||score<70)return{p:p,f:null,ok:false,alts:alts};
  var ug=unitGrams(f,p.unit,p.size),grams=ov&&ov.g?ov.g:(p.unit==='g'||p.unit==='ml'||p.unit==='kg'||p.unit==='l')?p.qty*ug.g:p.qty*ug.g;
  var label=ov&&ov.g?fmt(grams)+' g':(p.unit==='g'||p.unit==='ml')?fmt(p.qty)+' '+p.unit:(p.unit==='kg'||p.unit==='l')?r1(p.qty)+' '+p.unit:fmtQty(p.qty)+' '+ug.label;
  var m=grams/100;
  return{p:p,f:f,ok:true,name:f.name,grams:grams,label:label,k:f.k*m,pr:f.p*m,c:f.c*m,fa:f.f*m,fi:f.fi*m,alts:alts,ai:f.src==='ai'};
}

/* ---- AI for lines the database can't match ---- */
function aiLinesPrompt(lines){
  return'Dietitian. For each food line, estimate the portion and nutrition (USDA FoodData Central, the national food tables of the dish\'s cuisine, or brand labels; typical preparation for that cuisine, moderate oil; 1 bowl or katori=150-250 g, 1 cup=240 ml, 1 glass=250 ml, 1 plate=300 g, 1 slice bread=30 g, 1 roti=35 g).\n'+
  lines.map(function(l,i){return(i+1)+'. '+l}).join('\n')+
  '\nJSON only: {"items":[{"line":1,"name":"food","per_unit_grams":0,"units":1,"unit":"pc|bowl|cup|glass|plate|slice|serving","kcal":0,"protein_g":0,"carbs_g":0,"fat_g":0,"fiber_g":0}]} Totals are for the whole line. Skip non-food lines.';
}
function askAILines(lines){
  var p=aiLinesPrompt(lines);
  function parse(text){var s=String(text||''),a=s.indexOf('{'),b=s.lastIndexOf('}');if(a<0)throw new Error('Could not read the AI reply.');return(JSON.parse(s.slice(a,b+1)).items)||[]}
  if(sampleFn)return Promise.resolve(sampleFn(p,{modelTier:'default',cache:false})).then(function(r){return parse(r&&r.text)});
  var key=getKey();if(!key)return Promise.reject(new Error('nokey'));
  if(key.indexOf('sk-ant-')===0)return fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'content-type':'application/json','x-api-key':key,'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'},
    body:JSON.stringify({model:'claude-sonnet-5-5',max_tokens:1500,messages:[{role:'user',content:p}]})}).then(function(r){if(!r.ok)throw new Error('AI error '+r.status);return r.json()}).then(function(j){return parse((j.content||[]).map(function(c){return c.text||''}).join(''))});
  return Promise.reject(new Error('nokey'));
}
/* gemini() parses meal JSON; use a raw variant for line batches */
var GEM_FAST=['gemini-flash-lite-latest','gemini-3.5-flash-lite','gemini-2.5-flash-lite','gemini-flash-latest','gemini-2.5-flash'];
function gemCall(key,model,p,mode){
  var cfg={temperature:0.1,maxOutputTokens:900,responseMimeType:'application/json'};
  if(mode==='level')cfg.thinkingConfig={thinkingLevel:'minimal'};else if(mode==='budget')cfg.thinkingConfig={thinkingBudget:0};
  var ctl=window.AbortController?new AbortController():null,tm=ctl?setTimeout(function(){ctl.abort()},20000):null;
  return fetch('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent',{method:'POST',signal:ctl?ctl.signal:undefined,headers:{'content-type':'application/json','x-goog-api-key':key},
    body:JSON.stringify({contents:[{role:'user',parts:[{text:p}]}],generationConfig:cfg})}).then(function(r){if(tm)clearTimeout(tm);return r},function(e){if(tm)clearTimeout(tm);throw e});
}
function geminiRaw(key,p){
  var order=S.prefs.gemModel?[S.prefs.gemModel].concat(GEM_FAST.filter(function(m){return m!==S.prefs.gemModel})):GEM_FAST.slice();
  var MODES=['level','budget','none'];
  function attempt(i,mi){
    var model=order[i];if(mi===undefined)mi=S.prefs.gemModel===model&&S.prefs.gemMode?MODES.indexOf(S.prefs.gemMode):0;
    var mode=MODES[Math.max(0,mi)];
    return gemCall(key,model,p,mode).then(function(r){
      if(r.status===400)return r.json().catch(function(){return{}}).then(function(j){var m=(j.error&&j.error.message)||'';
        if(/think/i.test(m)&&mi<2)return attempt(i,mi+1);if(i+1<order.length&&/not found|not supported|unknown name|invalid/i.test(m))return attempt(i+1);throw new Error('AI error: '+m.slice(0,100))});
      if(r.status===404&&i+1<order.length){if(S.prefs.gemModel===model)S.prefs.gemModel='';return attempt(i+1)}
      if(r.status===429){if(i+1<order.length)return attempt(i+1);throw new Error('Free AI limit reached for now. Try again in a minute.')}
      if(r.status===403||r.status===401)throw new Error('The Gemini key was refused. Check it in Profile.');
      if(!r.ok)throw new Error('AI error '+r.status);
      if(S.prefs.gemModel!==model||S.prefs.gemMode!==mode){S.prefs.gemModel=model;S.prefs.gemMode=mode;save()}
      return r.json().then(function(j){var c=j.candidates&&j.candidates[0];return c&&c.content&&c.content.parts?c.content.parts.map(function(x){return x.text||''}).join(''):''});
    },function(e){if(e&&e.name==='AbortError')throw new Error('The AI took too long. Check your connection and try again.');if(e instanceof TypeError)throw new Error('No internet connection.');throw e});
  }
  return attempt(0);
}
function aiResolveLines(lines){
  var key=getKey();
  if(!sampleFn&&!key&&cloudOn()){
    return cloudAI({kind:'lines',lines:lines}).then(function(t){var a=t.indexOf('{'),b=t.lastIndexOf('}');if(a<0)throw new Error('Could not read the AI reply.');return JSON.parse(t.slice(a,b+1)).items||[]});
  }
  if(!sampleFn&&key&&key.indexOf('sk-ant-')!==0){
    return geminiRaw(key,aiLinesPrompt(lines)).then(function(t){var a=t.indexOf('{'),b=t.lastIndexOf('}');if(a<0)throw new Error('Could not read the AI reply.');return JSON.parse(t.slice(a,b+1)).items||[]});
  }
  return askAILines(lines);
}
function learnFood(q,it){
  /* turn an AI answer into a saved food so the same line is instant next time */
  var units=Math.max(0.01,+it.units||1),g=Math.max(1,(+it.per_unit_grams||0)*units||+it.grams||100),m=100/g;
  var unit=UNITW[it.unit]||'serving';if(unit==='g')unit='serving';
  var f={id:'m'+uid('').slice(0,10),name:String(it.name||q).slice(0,60),al:[q.toLowerCase()],k:r1((+it.kcal||0)*m),p:r1((+it.protein_g||0)*m),c:r1((+it.carbs_g||0)*m),f:r1((+it.fat_g||0)*m),fi:r1((+it.fiber_g||0)*m),units:[[unit==='pc'?'pc':unit,r1(g/units)]],pri:2,src:'ai'};
  if(!(f.k>0))return null;
  S.myFoods=(S.myFoods||[]).filter(function(x){return x.al[0]!==f.al[0]});S.myFoods.push(f);
  return f;
}

/* ---- composer UI ---- */
var CP=null;
function composer(m,prefill){
  if(m)meal=m;
  CP={ov:{},open:'',ai:{},aiBusy:false,aiErr:''};$('sheet').classList.add('full');
  var PH={breakfast:'Breakfast? One per line:\n2 eggs\n1 slice toast\n1 cup coffee',lunch:'Lunch? One per line:\n1 chicken wrap\n1 apple\n1 can diet coke',snacks:'Snack? One per line:\n1 protein bar\n1 handful almonds',dinner:'Dinner? One per line:\n200g salmon\n1 cup rice\n1 bowl salad'};
  openSheet('Log food',mealChips()+
    '<div class="cptools"><button class="press" id="cpPhoto">'+ico('cam')+'<span>Photo</span></button><button class="press" id="cpSearch">'+ico('search')+'<span>Search</span></button><button class="press" id="cpQuick">'+ico('bolt')+'<span>Quick kcal</span></button></div>'+
    '<textarea id="cpT" class="cpt" placeholder="'+esc(PH[meal])+'" autocomplete="off" autocapitalize="sentences" spellcheck="false" enterkeyhint="enter">'+esc(prefill||'')+'</textarea>'+
    '<div id="cpL" class="cpl"></div>'+
    '<div class="cpbar" id="cpB"></div>',function(root){
    bindChips(root,function(){var ta=$('cpT');if(!ta.value)ta.placeholder=PH[meal];cpRender()});
    /* leaving the composer for another sheet: drop its state and full height first */
    function leave(fn){return function(){hap('light');CP=null;$('sheet').classList.remove('full');fn()}}
    $('cpPhoto').onclick=leave(function(){aiSheet('photo')});
    $('cpSearch').onclick=leave(function(){searchSheet()});
    $('cpQuick').onclick=leave(function(){quickSheet()});
    var ta=$('cpT'),t=null,settle=null;
    /* keep the sheet's scroll position while the box resizes, so the page doesn't jump on each key */
    function grow(){var sc=$('shB'),st=sc?sc.scrollTop:0;ta.style.height='auto';ta.style.height=Math.max(120,ta.scrollHeight)+'px';if(sc)sc.scrollTop=st}
    ta.addEventListener('input',function(ev){
      if(CP)CP.typingAt=Date.now();
      grow();cpRender();clearTimeout(t);clearTimeout(settle);
      /* once typing pauses, show the match for the line being typed */
      settle=setTimeout(function(){if(CP){CP.typingAt=0;cpRender()}},TYPE_PAUSE);
      /* AI only after a newline or a real pause, never for a half-typed word */
      if(ev&&ev.inputType==='insertLineBreak')cpAI();else t=setTimeout(cpAI,1400)});
    ta.addEventListener('blur',function(){clearTimeout(t);clearTimeout(settle);if(CP)CP.typingAt=0;cpRender();cpAI()});
    grow();setTimeout(function(){try{ta.focus()}catch(e){}},420);
    $('cpL').addEventListener('click',cpClick);
    $('cpL').addEventListener('change',function(e){var i=e.target.getAttribute('data-gi');if(i===null)return;var v=parseFloat(e.target.value);if(v>0){var r=cpResolved().filter(function(x){return x.i===i})[0],k=cpKey(segText(i));CP.ov[k]=Object.assign({},CP.ov[k]||{},{fid:r&&r.f?r.f.id:undefined,g:v});cpRender(true)}});
    cpRender();if(prefill)cpAI();
  },function(){CP=null});
}
window.__split=function(l){return splitItems(l)};window.__parse=function(l){var r=resolve(parseLine(l));return r?(r.ok?[r.name,r.label,Math.round(r.grams),Math.round(r.k),r1(r.pr)]:["NO MATCH",(r.alts[0]||{f:{name:"-"}}).f.name]):null};
function splitItems(line){
  var out=[];String(line).split(/[,;+]|\s\+\s/).forEach(function(seg){
    var w=seg.trim().split(/\s+/).filter(Boolean),start=0;
    for(var i=1;i<w.length;i++){
      var t=w[i].toLowerCase();if(parseNum(t)===null||NUMW[t]&&t.length<=2)continue;
      var prev=w[i-1].toLowerCase();if(parseNum(prev)!==null||UNITW[prev]||SIZEW[prev])continue;
      var tail=w.slice(i+1).filter(function(x){x=x.toLowerCase();return parseNum(x)===null&&!UNITW[x]&&!SIZEW[x]&&!/^(kcal|cal)$/.test(x)});
      if(!tail.length)continue;
      out.push(w.slice(start,i).join(' '));start=i;
    }
    if(start<w.length)out.push(w.slice(start).join(' '));
  });
  return out.filter(function(x){return x.trim()});
}
function cpSegs(){var ta=$('cpT');if(!ta)return[];var o=[];ta.value.split('\n').forEach(function(l,i){splitItems(l).forEach(function(sg,j){o.push({id:i+'_'+j,text:sg})})});return o}
function segText(id){var s1=cpSegs().filter(function(x){return x.id===id})[0];return s1?s1.text:''}
function cpLines(){var ta=$('cpT');return ta?ta.value.split('\n'):[]}
function cpKey(l){return nrm(l)}
var TYPE_PAUSE=600;
/* id of the item the caret is still typing (last item on the caret's line, caret at its end), else '' */
function cpTypingId(){
  var ta=$('cpT');if(!CP||!ta||!CP.typingAt||Date.now()-CP.typingAt>=TYPE_PAUSE||document.activeElement!==ta)return'';
  var pos=ta.selectionStart,before=ta.value.slice(0,pos),li=before.split('\n').length-1,line=ta.value.split('\n')[li]||'';
  var rest=ta.value.slice(pos).split('\n')[0];if(rest.trim())return'';
  var n=splitItems(line).length;return n?li+'_'+(n-1):'';
}
function cpResolved(){
  var tid=cpTypingId();
  return cpSegs().map(function(sg){var p=parseLine(sg.text);if(!p)return null;var ov=CP.ov[cpKey(sg.text)];var r=resolve(p,ov);if(r){r.i=sg.id;r.key=cpKey(sg.text);if(sg.id===tid&&!ov)r.typing=true}return r}).filter(Boolean);
}
function cpRender(keepOpen){
  if(!CP||!$('cpL'))return;
  var rs=cpResolved(),h='',t={k:0,p:0,c:0,f:0,fi:0};
  rs.forEach(function(r){
    /* the item still being typed gets a calm placeholder instead of flashing guesses or "not found" */
    if(r.typing){h+='<div class="cpr typing"><div class="cprh"><span class="cpn"><b>'+esc(r.p.raw.trim())+'</b><small>Typing…</small></span><span class="cpk num">·</span></div></div>';return}
    var st=r.ok?'ok':CP.aiBusy&&CP.ai[r.key]!=='fail'?'wait':'miss';
    if(r.ok){t.k+=r.k;t.p+=r.pr;t.c+=r.c;t.f+=r.fa;t.fi+=r.fi}
    h+='<div class="cpr '+st+(CP.open===r.i?' open':'')+'"><button class="cprh" data-row="'+r.i+'">'+
      '<span class="cpn"><b>'+(r.ok?esc(r.name)+(r.ai?'<span class="tag">AI</span>':''):esc(r.p.raw.trim()))+'</b><small class="num">'+
      (r.ok?esc(r.label)+(r.grams?' · '+fmt(r.grams)+' g':'')+' · P '+r1(r.pr)+' · C '+r1(r.c)+' · F '+r1(r.fa)+' · Fi '+r1(r.fi)
        :st==='wait'?'Looking it up…':aiReady()?'Not in the database yet. Tap to fix or wait for AI':'Not found. Tap to pick a food, or turn on Fuel AI in Profile')+'</small></span>'+
      '<span class="cpk num">'+(r.ok?fmt(r.k):st==='wait'?'<i class="spin"></i>':'?')+'</span></button>';
    if(CP.open===r.i){
      h+='<div class="cpx">';
      if(r.ok&&r.grams)h+='<div class="stp"><button class="press" data-gs="'+r.i+'" data-d="-10">−</button><input class="num" type="number" inputmode="decimal" data-gi="'+r.i+'" value="'+Math.round(r.grams)+'" aria-label="Grams"><button class="press" data-gs="'+r.i+'" data-d="10">+</button><span>grams</span></div>';
      var alts=(r.alts||[]).filter(function(a){return!r.f||a.f.id!==r.f.id}).slice(0,5);
      if(alts.length)h+='<div class="sub" style="margin:8px 0 6px">Did you mean</div><div class="alts">'+alts.map(function(a){return'<button class="alt press" data-pick="'+r.i+'" data-fid="'+a.f.id+'">'+esc(a.f.name)+'<small class="num">'+fmt(a.f.k)+' kcal/100 g</small></button>'}).join('')+'</div>';
      if(aiReady())h+='<button class="btn2 press" data-ai="'+r.i+'" style="margin-top:8px">Ask AI about this line</button>';
      h+='</div>';
    }
    h+='</div>';
  });
  if(!rs.length)h='<div class="cphint"><b>Type what you ate, one item per line.</b><br>Amounts are optional: <span class="kbd">2 eggs</span> <span class="kbd">200g chicken breast</span> <span class="kbd">half plate biryani</span> <span class="kbd">1 glass milk</span> <span class="kbd">250 kcal snack</span><br><button class="link" id="cpBrowse">Browse all '+fmt(DB.length)+' foods</button></div>';
  if(CP.aiErr)h+='<p class="err" style="margin-top:8px">'+esc(CP.aiErr)+'</p>';
  $('cpL').innerHTML=h;
  var br=$('cpBrowse');if(br)br.onclick=function(){CP=null;$('sheet').classList.remove('full');searchSheet()};
  /* projected daily progress */
  var day=sum(dayList(viewDate)),P=plan(),B=budget(viewDate),okN=rs.filter(function(r){return r.ok&&!r.typing}).length,typN=rs.filter(function(r){return r.typing}).length;
  /* light segment = already eaten today, solid = this meal; the label shows where the day ends up */
  function bar(lbl,col,cur0,add,tg){var a=Math.min(1,cur0/tg),b=Math.min(1-a,add/tg),pc=Math.round((cur0+add)/tg*100);return'<div class="pb"><div class="pbl"><span>'+lbl+'</span><span class="num"><b>+'+fmt(add)+'g</b> · '+pc+'%</span></div><div class="pbt"><i style="width:'+(a*100).toFixed(1)+'%;opacity:.35"></i><i style="width:'+(b*100).toFixed(1)+'%;'+(pc>110?'background:var(--bad)!important':'')+'"></i></div></div>'}
  var left=B-day.k-(okN?t.k:0);
  $('cpB').innerHTML='<div class="cpsum"><span class="big3 num">'+fmt(t.k)+'<small> kcal</small></span><span class="sub">'+(left>=0?fmt(left)+' kcal left'+(okN?' after this':' today'):'<span style="color:var(--bad)">'+fmt(-left)+' kcal over'+(okN?' after this':'')+'</span>')+'</span></div>'+
    '<div class="pbs">'+bar('Protein','var(--pro)',day.p,t.p,P.p)+bar('Carbs','var(--carb)',day.c,t.c,P.c)+bar('Fat','var(--fat)',day.f,t.f,P.f)+bar('Fibre','var(--fib)',day.fi,t.fi,P.fi)+'</div>'+
    '<button class="btn press" id="cpGo"'+(okN?'':' disabled')+'>'+(okN?'Add '+okN+(okN===1?' item':' items')+' to '+mealName(meal):'Add to '+mealName(meal))+'</button>'+
    (rs.length-typN>okN&&okN?'<p class="hint" style="text-align:center;margin-top:6px">Lines without a match are skipped.</p>':'');
  $('cpGo').onclick=cpCommit;
}
function cpClick(e){
  var row=e.target.closest('[data-row]');if(row){var i=row.getAttribute('data-row');hap('tick');CP.open=CP.open===i?'':i;cpRender();return}
  var pk=e.target.closest('[data-pick]');if(pk){var l=segText(pk.getAttribute('data-pick'));CP.ov[cpKey(l)]={fid:pk.getAttribute('data-fid')};CP.open='';hap('light');cpRender();return}
  var gs=e.target.closest('[data-gs]');if(gs){var i2=gs.getAttribute('data-gs'),r=cpResolved().filter(function(x){return x.i===i2})[0];if(!r)return;var l2=segText(i2),k=cpKey(l2);
    CP.ov[k]=Object.assign({},CP.ov[k]||{},{fid:r.f?r.f.id:undefined,g:Math.max(5,Math.round(r.grams)+(+gs.getAttribute('data-d')))});hap('tick');cpRender();return}
  var ai=e.target.closest('[data-ai]');if(ai){var l3=segText(ai.getAttribute('data-ai'));delete CP.ov[cpKey(l3)];CP.force=CP.force||{};CP.force[cpKey(l3)]=1;CP.open='';cpAI(true);}
}
function cpAI(){
  if(!CP||CP.aiBusy||!aiReady())return;
  var rs=cpResolved(),need=rs.filter(function(r){return!r.typing&&(!r.ok||(CP.force&&CP.force[r.key]))&&r.p.q&&CP.ai[r.key]!=='fail'&&CP.ai[r.key]!=='done'});
  if(!need.length)return;
  CP.aiBusy=true;CP.aiErr='';need.forEach(function(r){CP.ai[r.key]='wait'});cpRender();
  aiResolveLines(need.map(function(r){return r.p.raw.trim()})).then(function(items){
    if(!CP)return;
    items.forEach(function(it){var r=need[(+it.line||0)-1];if(!r)return;var q=r.p.q;
      /* store per-unit so other amounts reuse it */
      var f=learnFood(q,it);if(f){CP.ai[r.key]='done';if(CP.force)delete CP.force[r.key];CP.ov[r.key]={fid:f.id}}});
    need.forEach(function(r){if(CP.ai[r.key]==='wait')CP.ai[r.key]='fail'});
    save();buildDB();
    CP.aiBusy=false;cpRender();hap('light');
    if(cpResolved().some(function(r){return!r.ok&&!r.typing&&r.p.q&&CP.ai[r.key]!=='fail'&&CP.ai[r.key]!=='done'}))cpAI();
  },function(e){if(!CP)return;CP.aiBusy=false;need.forEach(function(r){CP.ai[r.key]='fail'});
    CP.aiErr=e.message==='nokey'?'Add a free Gemini key in Profile so AI can fill in foods that aren’t in the database.':(e.message||'AI lookup failed.');cpRender()});
}
function cpCommit(){
  if(CP)CP.typingAt=0;
  var rs=cpResolved().filter(function(r){return r.ok});if(!rs.length)return;
  var waterMl=0;rs=rs.filter(function(r){if(r.f&&r.f.name==='Water'){waterMl+=r.grams;return false}return true});
  if(waterMl>0){S.water[viewDate]=(+S.water[viewDate]||0)+Math.round(waterMl);if(S.prefs.health)healthSave('dietaryWater',waterMl/1000,viewDate)}
  if(!rs.length){S.lastComposer=$('cpT').value;CP=null;closeSheet();save();renderToday();hap('success');toast('Added '+r1(waterMl/1000)+' L water');return}
  var list=rs.map(function(r){
    if(r.quick)return{name:r.name,unit:'serving',label:r.label,qty:1,k:r.k,p:r.pr,c:r.c,f:r.fa,fi:r.fi,src:'custom'};
    var g=Math.max(1,r.grams);return{name:r.name,unit:'g',label:r.label,qty:g,step:10,k:r.k/g,p:r.pr/g,c:r.c/g,f:r.fa/g,fi:r.fi/g,src:r.ai?'ai':'db'};
  });
  var k=rs.reduce(function(a,r){return a+r.k},0),n=list.length;
  S.lastComposer=$('cpT').value;CP=null;closeSheet();
  addEntries(list,'Added '+n+(n===1?' item':' items')+' · '+fmt(k)+' kcal');
}

/* =========================================================
   FASTING TIMER  (S.fast = {start, goalH} while fasting; S.fasts = finished fasts, newest first)
   ========================================================= */
var FAST_GOALS=[14,16,18,20];
function fastGoal(){return S.prefs.fastGoal||16}
function hms(ms){var s=Math.floor(Math.max(0,ms)/1000),h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60;return h+':'+String(m).padStart(2,'0')+':'+String(x).padStart(2,'0')}
function hmTxt(ms){var m=Math.round(Math.max(0,ms)/60000);return Math.floor(m/60)+' h '+(m%60)+' min'}
function clockTxt(t){return new Date(t).toLocaleTimeString(LOC,{hour:'numeric',minute:'2-digit'})}
function renderFast(){
  var el=$('fastCard');if(!el)return;var F=S.fast,h;
  if(F){
    var goal=F.goalH*3600000,run=Date.now()-F.start,done=run>=goal;
    h='<div class="ftop"><b class="num" id="fT">'+hms(run)+'</b><span class="fgoal'+(done?' ok':'')+'" id="fS">'+(done?'Goal reached':'of '+F.goalH+' h')+'</span></div>'+
      '<div class="fbar"><i id="fB" style="width:'+Math.min(100,run/goal*100).toFixed(2)+'%"></i></div>'+
      '<div class="fmeta"><span>Started '+clockTxt(F.start)+'</span><span>Eat from '+clockTxt(F.start+goal)+'</span></div>'+
      '<button class="btn2 press" id="fEnd">End fast</button>';
  }else{
    var last=(S.fasts||[])[0],g=fastGoal();
    h='<div class="fchips">'+FAST_GOALS.map(function(x){return'<button class="press'+(x===g?' on':'')+'" data-fg="'+x+'">'+x+':'+(24-x)+'</button>'}).join('')+'</div>'+
      '<p class="hint fnote">'+(last?'Last fast '+hmTxt(last.end-last.start)+(last.end-last.start>=last.goalH*3600000?' · goal reached':' · ended early'):'Fast for '+g+' hours, eat in the other '+(24-g)+'. The timer keeps going when Fuel is closed.')+'</p>'+
      '<button class="btn press" id="fStart">Start '+g+' h fast</button>';
  }
  el.innerHTML=h;
  var sub=$('fSub');if(sub)sub.textContent=F?F.goalH+':'+(24-F.goalH):'';
  var st=$('fStart');if(st)st.onclick=fastStart;
  var en=$('fEnd');if(en)en.onclick=function(){fastEnd(false)};
  el.querySelectorAll('[data-fg]').forEach(function(b){b.onclick=function(){hap('tick');S.prefs.fastGoal=+b.getAttribute('data-fg');save();renderFast()}});
}
function fastStart(){
  S.fast={start:Date.now(),goalH:fastGoal()};save();hap('success');renderFast();
  toast('Fast started · eat from '+clockTxt(S.fast.start+S.fast.goalH*3600000));
  fastNotif();liveFast();
}
function fastEnd(quiet){
  var F=S.fast;if(!F)return;
  var rec={start:F.start,end:Date.now(),goalH:F.goalH};
  if(rec.end-rec.start<60000){S.fast=null;save();hap('light');renderFast();fastNotif();liveFast();if(!quiet)toast('Fast cancelled');return}
  S.fasts=[rec].concat(S.fasts||[]).slice(0,60);S.fast=null;save();hap('medium');renderFast();fastNotif();liveFast();
  if(!quiet)toast('Fast ended · '+hmTxt(rec.end-rec.start),function(){S.fasts=S.fasts.slice(1);S.fast=F;save();renderFast();fastNotif();liveFast()});
}
/* a lock-screen notification when the goal is reached (only if notifications are on) */
function fastNotif(){
  if(!NATIVE)return;
  call('LocalNotifications','cancel',{notifications:[{id:900}]}).catch(function(){}).then(function(){
    if(!S.fast||!rem().on)return;var at=S.fast.start+S.fast.goalH*3600000;if(at<=Date.now()+30000)return;
    return call('LocalNotifications','schedule',{notifications:[{id:900,title:'Fast complete ✅',body:S.fast.goalH+' hours done. Your eating window is open.',schedule:{at:new Date(at)},extra:{go:'today'}}]});
  }).catch(function(){});
}
setInterval(function(){
  if(!S.fast||cur!=='today'||document.visibilityState!=='visible')return;
  var t=$('fT');if(!t)return;var run=Date.now()-S.fast.start,goal=S.fast.goalH*3600000;
  t.textContent=hms(run);$('fB').style.width=Math.min(100,run/goal*100).toFixed(2)+'%';
  if(run>=goal&&!$('fS').classList.contains('ok'))renderFast();
},1000);

/* =========================================================
   LIVE ACTIVITIES  (Dynamic Island + Lock Screen, iPhone only, native plugin "FuelLive")
   ========================================================= */
var liveT=null,liveKey='',liveFastKey='';
function liveBudget(force){
  if(!IOS||!S.profile)return;
  if(force)liveKey='';
  clearTimeout(liveT);liveT=setTimeout(function(){
    if(S.prefs.live===false){if(liveKey!=='off'){liveKey='off';call('FuelLive','budgetEnd').catch(function(){})}return}
    var t=today(),s=sum(dayList(t)),B=budget(t),P=plan(),end=pd(t);end.setHours(23,59,59,0);
    var d={left:Math.round(B-s.k),eaten:Math.round(s.k),budget:Math.round(B),
      protein:P.p?s.p/P.p:0,carbs:P.c?s.c/P.c:0,fat:P.f?s.f/P.f:0,proteinLeft:Math.max(0,Math.round(P.p-s.p)),staleAt:+end};
    var key=JSON.stringify(d);if(key===liveKey)return;liveKey=key;
    call('FuelLive','budget',d).catch(function(){liveKey=''});
  },500);
}
function liveFast(){
  if(!IOS)return;
  var want=S.fast&&S.prefs.liveFast!==false,key=want?S.fast.start+':'+S.fast.goalH:'';
  if(key===liveFastKey)return;liveFastKey=key;
  if(want)call('FuelLive','fastStart',{start:S.fast.start,end:S.fast.start+S.fast.goalH*3600000,goalH:S.fast.goalH}).catch(function(){liveFastKey=''});
  else call('FuelLive','fastEnd').catch(function(){});
}

/* =========================================================
   STEPS FROM THE IPHONE MOTION SENSOR (automatic, no HealthKit needed)
   ========================================================= */
var motionBusy=false,motionLast=0;
function syncMotion(loud){
  if(!IOS||motionBusy)return Promise.resolve(false);
  if(S.prefs.motion===false)return Promise.resolve(false);
  motionBusy=true;
  return call('FuelMotion','stepsByDay',{days:7}).then(function(r){
    motionBusy=false;motionLast=Date.now();
    var H=S.health,t=today(),kg=currentWeight()||70;H.days=H.days||{};
    ((r&&r.days)||[]).forEach(function(d){
      var day=H.days[d.date]=H.days[d.date]||{};
      var steps=Math.round(+d.steps||0),km=(+d.distance||0)/1000;
      if(!km&&steps)km=steps*0.00075;
      var act=Math.round(0.5*kg*km); /* net walking cost about 0.5 kcal per kg per km */
      if(!(day.src==='shortcut'&&(day.steps||0)>steps)){day.steps=steps;day.active=Math.max(act,day.src==='shortcut'?day.active||0:0);day.src='motion'}
    });
    if(H.days[t]){H.steps=H.days[t].steps;H.stepsDay=t;H.active=H.days[t].active;H.activeDay=t}
    S.prefs.motion=true;S.health.motionAt=Date.now();save();
    renderToday();if(cur==='profile')renderProfile();
    if(loud)toast('Steps updated: '+fmt(H.steps||0)+' today');
    return true;
  },function(e){
    motionBusy=false;
    var m=String(e&&(e.code||e.message)||'');
    if(/denied|restricted|not authorized|authoriz/i.test(m)){S.prefs.motion='denied';save();renderToday();if(cur==='profile')renderProfile()}
    return false;
  });
}
function motionDeniedSheet(){
  openSheet('Allow step counting','<p class="hint">Fuel reads steps from your iPhone’s motion sensor, the same one Apple Health uses. iOS has it switched off for Fuel.</p><p class="hint">Open <b style="color:var(--ink)">Settings → Apps → Fuel</b> and turn on <b style="color:var(--ink)">Motion & Fitness</b>. Also check <b style="color:var(--ink)">Settings → Privacy & Security → Motion & Fitness → Fitness Tracking</b> is on.</p><button class="btn press" id="ok">Try again</button>',function(){$('ok').onclick=function(){S.prefs.motion=true;closeSheet();syncMotion(true)}});
}

/* ---------- appearance ---------- */
/* [id, name, background, signal colour, ink, card] */
var THEMES=[['graphite','Graphite','#0c0c0d','#ff6a3d','#ecebe6','#1d1d1f'],['carbon','Carbon','#000000','#d2ff45','#f2f2f0','#171717'],['slate','Slate','#0b0e12','#7cb6ff','#e7ecf1','#1a1f26'],['paper','Paper','#f1efea','#df4a1f','#171614','#fbfaf7']];
/* the old colourful themes map onto the nearest new one */
var THEME_MAP={lime:'carbon',sunset:'graphite',crimson:'graphite',gold:'graphite',dark:'graphite',auto:'graphite',ocean:'slate',violet:'slate',light:'paper',mint:'paper'};
function themeNow(){var t=S.prefs.theme||'graphite';t=THEME_MAP[t]||t;for(var i=0;i<THEMES.length;i++)if(THEMES[i][0]===t)return THEMES[i];return THEMES[0]}
function isLight(th){return th[0]==='paper'}
function applyTheme(){
  var th=themeNow(),lt=isLight(th);document.documentElement.setAttribute('data-theme',th[0]);
  var m=document.querySelector('meta[name=theme-color]');if(m)m.setAttribute('content',th[2]);
  if(NATIVE){call('StatusBar','setStyle',{style:lt?'LIGHT':'DARK'}).catch(function(){});call('Keyboard','setStyle',{style:lt?'LIGHT':'DARK'}).catch(function(){})}
  budMood='';if($('bud'))renderToday();
}
function themeSwatch(th){return'<svg viewBox="0 0 60 72"><rect width="60" height="72" fill="'+th[2]+'"/><circle cx="30" cy="28" r="17" fill="none" stroke="'+th[5]+'" stroke-width="4"/><circle cx="30" cy="28" r="17" fill="none" stroke="'+th[3]+'" stroke-width="4" stroke-linecap="round" stroke-dasharray="70 200" transform="rotate(-90 30 28)"/><circle cx="30" cy="28" r="10" fill="none" stroke="'+th[4]+'" stroke-width="3" stroke-linecap="round" stroke-dasharray="36 200" transform="rotate(-90 30 28)" opacity=".85"/><rect x="9" y="54" width="42" height="4" rx="2" fill="'+th[5]+'"/><rect x="9" y="54" width="26" height="4" rx="2" fill="'+th[4]+'"/><rect x="9" y="62" width="16" height="3" rx="1.5" fill="'+th[3]+'"/></svg>'}
function themeCard(){var cur0=themeNow()[0];return'<div class="card"><div class="ch" style="margin-bottom:0"><div><h2>Theme</h2><span class="sub">'+themeNow()[1]+' · one signal colour, everything else calm</span></div></div><div class="thg" id="thg">'+THEMES.map(function(th){return'<button class="thb press" data-th="'+th[0]+'" aria-pressed="'+(th[0]===cur0)+'"><span class="sw6">'+themeSwatch(th)+'</span>'+th[1]+'</button>'}).join('')+'</div></div>'}


/* =========================================================
   BOOT
   ========================================================= */
function boot(){
  try{buildDB()}catch(e){}
  var intro=$('intro'),reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  setTimeout(function(){intro.classList.add('done');document.body.classList.remove('booting');
    setTimeout(function(){intro.remove()},600)},reduce?50:1500);
  loadSync();
  try{applyTheme()}catch(e){}
  renderToday();
  setTimeout(function(){$('p-today').classList.add('quiet')},900);
  setTimeout(loadUSDA,700);
  var ready=NATIVE?loadDurable():Promise.resolve(false);
  ready.then(function(changed){
    if(changed){dirty();buildDB();applyTheme();renderToday()}
    if(!S.profile)openOnboarding(0);
    if(S.prefs.health)syncHealth(false);
    if(S.prefs.cloudAI===undefined)S.prefs.cloudAI=true;
    initClaude();initUrls();burstInbox();
    if(IOS){if(S.prefs.live===undefined)S.prefs.live=true;if(S.prefs.liveFast===undefined)S.prefs.liveFast=true;liveBudget(true);liveFast()}
    if(IOS&&S.profile&&!S.prefs.health&&S.prefs.motion!=='denied'&&S.prefs.motion!==false){S.prefs.hkBlocked=true;setTimeout(function(){syncMotion(false)},1800)}
    setInterval(function(){if(document.visibilityState==='visible'&&S.prefs.motion===true)syncMotion(false)},60000);
    if(S.prefs.rem&&S.prefs.rem.on){S.prefs.rem.on=false;save()}
    initNotifTaps();queueReminders();setTimeout(offerReminders,2600);
    setTimeout(function(){dailyDigest();evaluate(true)},1300);
    setInterval(function(){if(document.visibilityState==='visible')checkInbox()},20000);
  });
  document.addEventListener('visibilitychange',function(){
    if(document.visibilityState==='visible'){
      if(viewDate!==today()&&viewDate===sh(today(),-1))viewDate=today();
      dirty();renderToday();
      if(S.prefs.health&&Date.now()-S.lastSync>60000)syncHealth(false);
      burstInbox();setTimeout(dailyDigest,600);queueReminders();
      /* iOS ends Live Activities after about 8 hours: bring them back when Fuel is opened */
      liveBudget(true);liveFastKey='';liveFast();
      if(S.prefs.motion===true&&Date.now()-motionLast>20000)syncMotion(false);
    }
  });
  window.addEventListener('resize',function(){placePills()});
}
boot();
})();
