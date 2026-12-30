(function(){
  'use strict';
  const R=window.ACCYearReport, el=id=>document.getElementById(id);
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function opts(id,rows,basis){const node=el(id);if(!node)return;const old=node.value;
    node.innerHTML='<option value="">All years</option>'+R.availableYears(rows,basis).map(y=>'<option value="'+y+'">'+y+'</option>').join('')+'<option value="unknown">'+(basis==='activation'?'Undated / not activated':'Unknown year')+'</option>';
    node.value=[...node.options].some(x=>x.value===old)?old:'';
  }
  function data(){return typeof activeV2Records==='function'?activeV2Records():[]}
  function reportRows(){const basis=el('annualBasis').value,year=el('annualYear').value,prog=el('annualProgramme').value;
    return R.validRows(data()).filter(r=>(!prog||r.app?.Programme===prog)&&(basis!=='activation'||R.activated(r))&&R.matches(r,basis,year));
  }
  function render(){
    const rows=data(),basis=el('annualBasis')?.value||'application';
    opts('appYearFilter',rows,el('appYearBasis')?.value||'application');opts('activatedYearFilter',rows,'activation');
    if(!el('annualRows'))return;
    opts('annualYear',rows,basis);
    if(basis==='activation'){const option=el('annualYear').querySelector('option[value="unknown"]');if(option)option.textContent='Activated · date missing'}
    const progs=[...new Set(rows.map(r=>r.app?.Programme).filter(Boolean))].sort(),p=el('annualProgramme'),old=p.value;
    p.innerHTML='<option value="">All programmes</option>'+progs.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join('');p.value=progs.includes(old)?old:'';
    const filtered=reportRows(),yearSet=R.availableYears(rows,basis);
    const scope=R.validRows(rows).filter(r=>!p.value||r.app?.Programme===p.value);
    el('annualComparison').innerHTML=yearSet.map(y=>{const s=R.summary(scope,y);return '<tr><td>'+y+'</td><td>'+s.applications+'</td><td>'+s.intake+'</td><td>'+s.activations+'</td><td>'+s.pending+'</td></tr>'}).join('');
    const unknown=scope.filter(r=>R.activated(r)&&!R.years(r).activation).length;
    el('annualCount').textContent=filtered.length+' records · '+unknown+' activated with missing / unrecognised activation date (not allocated to a year)';
    if(db.ACC_APPLICATION_ADMIN_STATUS!=='READY')el('annualCount').textContent+=' · SKY metadata unavailable; activation figures are provisional.';
    el('annualRows').innerHTML=filtered.map(r=>{const y=R.years(r);return '<tr><td>'+esc(r.app?.['Student Name']||r.ref)+'<div class="subline">'+esc(r.ref)+'</div></td><td>'+esc(r.app?.Programme||'—')+'</td><td>'+esc(y.application||'Unknown')+'</td><td>'+esc(y.intake||'Unknown')+'</td><td>'+esc(y.activation||(R.activated(r)?'Date missing':'Not activated'))+'</td><td>'+esc(R.activated(r)?'Activated':'Not activated')+'</td></tr>'}).join('')||'<tr><td colspan="6" class="empty">No matching records.</td></tr>';
  }
  window.renderAccAnnualReport=render;
  window.accAnnualAppFilter=function(){opts('appYearFilter',data(),el('appYearBasis').value);renderApplications()};
  window.exportAccAnnualReport=function(){const rows=[['Reference','Student Name','Programme','Application Year','Intake Year','Activation Year','SKY Status'],...reportRows().map(r=>{const y=R.years(r);return [r.ref,r.app?.['Student Name'],r.app?.Programme,y.application,y.intake,y.activation,R.activated(r)?'Activated':'Not activated']})];
    const blob=new Blob(['\uFEFF'+R.csv(rows)],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ACC_'+el('annualBasis').value+'_'+(el('annualYear').value||'all')+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
})();
