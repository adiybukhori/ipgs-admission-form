// Email-safe markup: all untrusted text is escaped and action URLs are restricted.
const escape=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const physical='https://forms.gle/rDVdXAbzenxnUEeRA';
export const departmentActions={
 ACADEMIC:'Accept Student Handover & Set Up LMS',
 BURSARY:'Prepare Fee Schedule',
 STUDENT_CARD:'Upload E-Student Card',
 INSTITUTIONAL_EMAIL:'Submit Institutional Email Details'
};
export const studentActions={
 FEE_SCHEDULE:'Download Fee Schedule',
 STUDENT_CARD:'Download E-Student Card',
 EMAIL_CREDENTIAL:'Access Institutional Email Details'
};
function secureUrl(value,kind){
 const u=new URL(value);
 if(u.origin!=='https://ipgs-admission-form.innovative.edu.my'||u.pathname!=='/onboarding-task.html'||u.username||u.password||u.search||!/^IUC-ADM-/.test(new URLSearchParams(u.hash.slice(1)).get('ref')||'')||new URLSearchParams(u.hash.slice(1)).get('kind')!==kind||!/^[a-f0-9]{64}$/.test(new URLSearchParams(u.hash.slice(1)).get('token')||''))throw Error('Invalid onboarding URL.');
 return u.href;
}
function button(label,url,secondary=false){
 return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:19px 0"><tr><td align="center" bgcolor="'+(secondary?'#F1EDFA':'#35236B')+'" style="border-radius:8px;border:1px solid '+(secondary?'#D9D0EB':'#35236B')+';"><a href="'+escape(url)+'" style="display:block;padding:15px 12px;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;color:'+(secondary?'#35236B':'#FFFFFF')+';text-decoration:none;border-radius:8px;">'+escape(label)+'</a></td></tr></table>';
}
function frame(title,name,content){
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#F5F3F9;font-family:Arial,sans-serif;color:#273047;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F3F9;"><tr><td align="center" style="padding:24px 10px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FFFFFF;border:1px solid #E6E0EF;border-radius:12px;"><tr><td style="padding:26px 28px;background:#35236B;color:#FFFFFF;border-radius:12px 12px 0 0;"><div style="font-size:12px;letter-spacing:1px;color:#E8DFFB;">INNOVATIVE UNIVERSITY COLLEGE · IPGS</div><h1 style="font-size:23px;line-height:1.35;margin:10px 0 0;">'+escape(title)+'</h1></td></tr><tr><td style="padding:28px;font-size:14px;line-height:1.7;"><p style="margin:0 0 16px;">Dear '+escape(name)+',</p>'+content+'<p style="margin:24px 0 0;">Warm regards,<br><strong>IPGS Registry</strong><br>Innovative University College</p></td></tr><tr><td style="padding:16px 28px;background:#F8F6FC;color:#666078;font-size:11px;text-align:center;">Official IPGS onboarding communication</td></tr></table></td></tr></table></body></html>';
}
export function renderDepartmentEmail({kind,title,name,student,matric,programme,intake,note,url}){
 if(!departmentActions[kind])throw Error('Invalid department email kind.');
 const rows=[['Student',student],['Matric No.',matric],['Programme',programme],['Intake',intake]].map(([k,v])=>'<tr><td style="padding:7px 12px;color:#645C77;width:32%;vertical-align:top;">'+escape(k)+'</td><td style="padding:7px 12px;font-weight:bold;">'+escape(v)+'</td></tr>').join('');
 return frame(title,name,'<p>The official Letter of Admission has been issued. Your action is required for the following student.</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8F6FC;border:1px solid #E6E0EF;border-radius:8px;">'+rows+'</table><p>'+escape(note)+'</p>'+button(departmentActions[kind],secureUrl(url,kind))+'<p style="font-size:12px;color:#6A647A;">This personal secure link expires in 7 days. Do not forward it. Updates made on the task page are reflected in ACC.</p>');
}
export function renderStudentEmail({kind,title,name,guide,url}){
 if(!studentActions[kind])throw Error('Invalid student email kind.');
 const extra=kind==='STUDENT_CARD'?'<p style="margin-top:25px;"><strong>Need a physical student ID card?</strong><br>If you would like a physical card, please complete the official application below.</p>'+button('Request Physical Student ID Card',physical,true):'';
 return frame(title,name,'<p>Your '+escape(title.replace(/^Your /,''))+' is ready. Please use the secure button below.</p>'+button(studentActions[kind],secureUrl(url,kind))+(guide?'<p>'+escape(guide).replace(/\n/g,'<br>')+'</p>':'')+extra+'<p style="font-size:12px;color:#6A647A;">Keep your personal secure link private. '+(kind==='EMAIL_CREDENTIAL'?'The link expires in 2 days and can only be opened once.':'The link expires in 14 days.')+'</p>');
}
