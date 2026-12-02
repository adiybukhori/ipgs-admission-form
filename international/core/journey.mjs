// Pure workflow rules. Integrations must obtain evidence from ACC and the verified payment ledger.
const paid = (items, fee) => items.some(x => x.kind === fee && x.state === 'verified' && x.currency === 'MYR' && Number.isSafeInteger(x.amountMinor) && x.amountMinor > 0);
export function evaluateInternationalJourney(record, fees) {
  if (!record || typeof record.reference !== 'string' || !record.reference.trim()) throw new Error('ACC reference required');
  if (record.programme !== 'MBA_ODL_INTERNATIONAL') throw new Error('Not an international MBA ODL record');
  const kinds=['screening','tuition','registration','emgs','ia','prerequisite'];
  for (const kind of kinds) if (!Number.isSafeInteger(fees?.[kind]) || fees[kind] <= 0) throw new Error('Invalid fee configuration: '+kind);
  const ledger = Array.isArray(record.verifiedPayments) ? record.verifiedPayments : [];
  // Only full, matched, non-refunded MYR obligations are accepted. The trusted adapter owns reconciliation.
  const confirmed = kind => paid(ledger,kind) && ledger.some(x=>x.kind===kind && x.state==='verified' && x.currency==='MYR' && x.amountMinor===fees[kind] && x.reference===record.reference && typeof x.transactionId==='string' && x.transactionId.length>0);
  const decision = record.screeningDecision;
  const base = {canScreen:false,canIssueCol:false,canStartEmgs:false,commissionEligible:false};
  const stage=(name, extra={})=>({...base,stage:name,...extra});
  if (!record.emailVerified || !record.applicationComplete) return stage('APPLICATION_INCOMPLETE');
  if (!confirmed('screening')) return stage('SCREENING_PAYMENT_PENDING');
  if (decision==='FAIL' && record.authorizedDecision===true) return stage('SCREENING_UNSUCCESSFUL');
  if (record.authorizedDecision!==true || !['PASS','IA','PREREQUISITE','IA_AND_PREREQUISITE'].includes(decision)) return stage('SCREENING_REVIEW',{canScreen:true});
  const needsIa=decision==='IA'||decision==='IA_AND_PREREQUISITE';
  const needsPrereq=decision==='PREREQUISITE'||decision==='IA_AND_PREREQUISITE';
  if (needsIa && (!confirmed('ia') || record.iaPassed!==true)) return stage('IA_PENDING');
  if (needsPrereq && (!confirmed('prerequisite') || record.prerequisitePassed!==true)) return stage('PREREQUISITE_PENDING');
  if (!record.colIssued) return stage('COL_READY',{canIssueCol:true});
  const full=['tuition','registration','emgs'].every(confirmed);
  if (!full) return stage('FULL_PAYMENT_PENDING');
  return stage('EMGS_READY',{canStartEmgs:true,commissionEligible:record.partnerApproved===true && !!record.partnerCode});
}
