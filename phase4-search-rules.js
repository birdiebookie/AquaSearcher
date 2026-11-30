/* AquaSearcher final search rules — water first, then equal access/anomaly weighting.
   This layer is intentionally additive: it preserves the pilot login, map, imagery,
   detector and existing water-boundary verification. */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const clamp=v=>Math.max(0,Math.min(100,Math.round(Number(v)||0)));
const FEET_PER_MILE=5280;
function distanceFt(a,b){
  if(!a||!b)return Infinity;
  const R=20902260.5,p1=a.lat*Math.PI/180,p2=b.lat*Math.PI/180;
  const dp=(b.lat-a.lat)*Math.PI/180,dl=(b.lng-a.lng)*Math.PI/180;
  const h=Math.sin(dp/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;
  return 2*R*Math.atan2(Math.sqrt(h),Math.sqrt(1-h));
}
function validWater(f){
  if(!f||f.isPinTest||f.accessPoint||f.waterBoundaryIsFlowline)return false;
  const w=Number(f.waterWidthFt),l=Number(f.waterLengthFt);
  if(!Number.isFinite(w)||!Number.isFinite(l)||w<30||l<40)return false;
  const text=[f.name,f.ftype,f._osmTags?.name,f._osmTags?.waterway,f._osmTags?.amenity,f._osmTags?.leisure].join(' ').toLowerCase();
  if(/fountain|swimming.?pool|splash.?pad|drinking.?water|water.?point|watering.?place|ornamental/.test(text))return false;
  if(/amenity=fountain|leisure=swimming_pool/.test(text))return false;
  if(!Array.isArray(f.waterBoundaryGeometry?.rings)||!f.waterBoundaryGeometry.rings.length)return false;
  return true;
}
function accessClass(a){
  const t=String(a.accessType||a.type||a.kind||'').toLowerCase();
  const n=String(a.name||a.roadName||'').toLowerCase();
  if(/boat.?ramp|launch|slipway/.test(t+' '+n)||(/official/.test(t)&&/ramp|launch/.test(n)))return {name:'boat ramp / launch',base:100};
  if(/road.?end/.test(t))return {name:'road ending at water',base:96};
  if(/official/.test(t))return {name:'official water access',base:92};
  if(/dock|pier|marina/.test(t+' '+n))return {name:'dock / pier / marina',base:82};
  if(/road.?shore|approach/.test(t))return {name:'road / shoreline approach',base:78};
  if(/mapped/.test(t))return {name:'mapped water access',base:70};
  return {name:t||'mapped access',base:55};
}
function accessScore(f){
  const list=(window.aquaV16Access||[]).filter(a=>Number.isFinite(+a.lat)&&Number.isFinite(+(a.lng??a.lon)));
  let best=clamp(f.access||0),bestType=f.accessType||'';
  let bestDistance=Number.isFinite(Number(f.accessDistanceFt))?Number(f.accessDistanceFt):Infinity;
  let bestName='';
  for(const a of list){
    const d=distanceFt(f,{lat:+a.lat,lng:+(a.lng??a.lon)});
    if(d>2640)continue;
    const c=accessClass(a);
    const proximity=d<=75?1:d<=150?.94:d<=250?.84:d<=500?.68:d<=1000?.42:.18;
    const score=clamp(c.base*proximity);
    if(score>best){best=score;bestType=c.name;bestDistance=d;bestName=a.name||a.roadName||'';}
  }
  if(bestDistance===Infinity&&Number.isFinite(Number(f.accessDistance)))bestDistance=Number(f.accessDistance)*FEET_PER_MILE;
  return {score:best,type:bestType,distanceFt:Number.isFinite(bestDistance)?Math.round(bestDistance):null,name:bestName};
}
function anomalyScore(f){
  const h=f.hist||{};
  return clamp(Math.max(Number(h.heroScore)||0,Number(h.changeConfidence)||0,Number(h.best)||0,Number(f.historicalChange)||0,Number(f.changeScore)||0));
}
window.aquaScoreFinding=function(f){
  if(!f||f.isPinTest||f.accessPoint)return f;
  const a=accessScore(f),h=anomalyScore(f);
  f.accessPriorityScore=a.score;f.anomalyPriorityScore=h;
  f.priority=clamp((a.score+h)/2);
  f.accessType=a.type||f.accessType||'none';
  f.accessDistanceFt=a.distanceFt??f.accessDistanceFt??null;
  f.priorityRule='Equal weighting: access 50% + historical anomaly 50% after water qualification';
  f.priorityBreakdown={access:a.score,anomaly:h,accessType:a.type,accessDistanceFt:a.distanceFt,accessName:a.name};
  f.label=f.priority>=80?'HIGH':f.priority>=55?'MEDIUM':'LOW';
  return f;
};
function applyRules(){
  const arr=window.__aquaFindings||window.findings;
  if(!Array.isArray(arr)||!arr.length)return false;
  const pin=arr.find(f=>f?.isPinTest);
  const before=arr.filter(f=>f&&!f.isPinTest&&!f.accessPoint).length;
  const kept=arr.filter(f=>f?.isPinTest||f?.accessPoint||validWater(f));
  arr.splice(0,arr.length,...kept);
  const water=arr.filter(f=>validWater(f));
  for(const f of water){
    const a=accessScore(f),h=anomalyScore(f);
    f.accessPriorityScore=a.score;
    f.anomalyPriorityScore=h;
    f.priority=clamp((a.score+h)/2);
    f.accessType=a.type||f.accessType||'none';
    f.accessDistanceFt=a.distanceFt??f.accessDistanceFt??null;
    f.priorityRule='Equal weighting: access 50% + historical anomaly 50% after water qualification';
    f.priorityBreakdown={access:a.score,anomaly:h,accessType:a.type,accessDistanceFt:a.distanceFt,accessName:a.name};
    f.label=f.priority>=80?'HIGH':f.priority>=55?'MEDIUM':'LOW';
    f.why='Qualified water ('+Math.round(f.waterLengthFt)+' × '+Math.round(f.waterWidthFt)+' ft). Access '+a.score+'/100 ('+(a.type||'not established')+') and historical anomaly '+h+'/100 receive equal weight.';
  }
  water.sort((a,b)=>(b.priority-a.priority)||(b.anomalyPriorityScore-a.anomalyPriorityScore));
  if(typeof window.render==='function')window.render();
  if(typeof window.redraw==='function')window.redraw();
  if($('status')){
    const removed=Math.max(0,before-water.length);
    $('status').textContent='AquaSearcher rules applied: '+water.length+' qualifying water bodies (minimum 40 ft long × 30 ft wide); '+removed+' undersized, non-polygon or excluded features withheld. Ranking = 50% access + 50% historical anomaly. Vehicle detection follows.';
  }
  return true;
}
function addRulesPanel(){
  const aside=document.querySelector('aside');
  if(!aside||$('aquaRulesPanel'))return;
  const panel=document.createElement('div');panel.id='aquaRulesPanel';
  panel.style.cssText='margin:12px 0;padding:10px;border:1px solid #9fc5d8;border-radius:8px;background:#eef8fc;font-size:11px;line-height:1.45';
  panel.innerHTML='<b>AQUASEARCHER SEARCH RULES</b><br>1. Water must be at least <b>40 ft long × 30 ft wide</b>.<br>2. Reject fountains, pools, undersized creeks, ditches and other unsuitable features.<br>3. After water qualifies: <b>Access 50% + historical anomalies 50%</b>.<br>4. Access favors roads ending at water and official boat ramps / launches.<br>5. Vehicle detection runs on the strongest qualified targets.';
  const h=[...aside.querySelectorAll('h3')].find(x=>/search rules/i.test(x.textContent));
  if(h)h.insertAdjacentElement('afterend',panel);else aside.appendChild(panel);
}
function install(){
  addRulesPanel();
  const start=$('start');
  if(!start||typeof start.onclick!=='function'||start.__aquaPhase4Wrapped)return;
  start.__aquaPhase4Wrapped=true;
  const previous=start.onclick;
  start.onclick=async function(...args){
    const result=await previous.apply(this,args);
    if(window.state==='searching'||$('pct')?.textContent!=='100%'){
      // Search completion is the only safe point to replace the ranking.
      let tries=0;
      while(tries++<30&&$('pct')?.textContent!=='100%')await new Promise(r=>setTimeout(r,500));
    }
    applyRules();
    setTimeout(applyRules,700);
    setTimeout(applyRules,1800);
    // After qualification and equal-weight ranking, scan the top five water
    // targets for vehicles. The detector itself enforces mapped-water boundaries.
    try{
      const catalog=await window.getCatalog();
      const releases=window.releases(catalog);
      const targets=(window.__aquaFindings||[]).filter(validWater).sort((a,b)=>b.priority-a.priority).slice(0,5);
      for(let i=0;i<targets.length;i++){
        if($('scan'))$('scan').textContent='Priority 4 vehicle detection: target '+(i+1)+'/'+targets.length;
        try{await window.vehicleScan(targets[i],releases,true)}catch(e){console.warn('Priority 4 vehicle scan',e)}
      }
      applyRules();
    }catch(e){console.warn('Priority 4 detector queue unavailable',e)}
    return result;
  };
  window.aquaSearcherRules={apply:applyRules,version:'40x30-access50-anomaly50'};
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>setTimeout(install,6500),{once:true});
else setTimeout(install,6500);
window.addEventListener('load',()=>setTimeout(install,6500));
})();
