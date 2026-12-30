(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.ACCYearReport=api;
})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const MYT='Asia/Kuala_Lumpur', YEAR=/^(19|20|21)\d{2}$/;
  function dateYear(value){
    if(!value)return '';
    const s=String(value).trim();
    let m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    let y,mo,d;
    if(m){[,d,mo,y]=m;}
    else if((m=s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/))){[,y,mo,d]=m;}
    if(m){
      const check=new Date(Date.UTC(+y,+mo-1,+d));
      if(check.getUTCFullYear()!==+y||check.getUTCMonth()!==+mo-1||check.getUTCDate()!==+d||+m[4]>23||+m[5]>59||+m[6]>59)return '';
      return YEAR.test(y)?y:'';
    }
    // Explicit timezone required for ISO timestamps; browser locale must never decide the year.
    if(!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(s))return '';
    const dt=new Date(s);
    if(!Number.isFinite(dt.getTime()))return '';
    return new Intl.DateTimeFormat('en-GB',{year:'numeric',timeZone:MYT}).format(dt);
  }
  function intakeYear(value){
    const matches=String(value||'').match(/\b(?:19|20|21)\d{2}\b/g)||[];
    return matches.length===1?matches[0]:'';
  }
  function activated(r){return String(r?.workflow?.['SKY Activation Status']||r?.app?.['SKY Activation Status']||r?.appAdmin?.sky_activation_status||'').trim().toUpperCase()==='ACTIVATED'}
  function years(r){return {
    application:dateYear(r?.app?.['Submitted At']),
    intake:intakeYear(r?.app?.['Intake']||r?.workflow?.['Intake']),
    activation:activated(r)?dateYear(r?.appAdmin?.sky_activated_at||r?.workflow?.['SKY Activated At']||r?.app?.['SKY Activated At']):''
  }}
  function validRows(rows){
    const seen=new Set();
    return rows.filter(r=>{
      if(!r?.ref||seen.has(r.ref)||String(r.workflow?.['Application Status']||r.app?.['Application Status']||'').toUpperCase()==='TEST')return false;
      seen.add(r.ref);return true;
    });
  }
  function matches(r,basis,year){return !year||(year==='unknown'?!years(r)[basis]:years(r)[basis]===year)}
  function availableYears(rows,basis){
    return [...new Set(['2026','2027',...validRows(rows).map(r=>years(r)[basis]).filter(Boolean)])].sort((a,b)=>Number(b)-Number(a));
  }
  function summary(rows,year){
    const live=validRows(rows), active=live.filter(activated);
    return {applications:live.filter(r=>years(r).application===year).length,intake:live.filter(r=>years(r).intake===year).length,activations:active.filter(r=>years(r).activation===year).length,pending:live.filter(r=>years(r).application===year&&!activated(r)).length,unknownActivation:active.filter(r=>!years(r).activation).length};
  }
  function csvCell(v){let s=String(v??'');if(/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
  function csv(rows){return rows.map(r=>r.map(csvCell).join(',')).join('\r\n')}
  return {dateYear,intakeYear,activated,years,validRows,matches,availableYears,summary,csv};
});
