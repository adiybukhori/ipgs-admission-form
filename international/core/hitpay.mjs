import { createHmac, timingSafeEqual } from 'node:crypto';
// Server-only adapter; no browser imports. Only sandbox allowed at this stage.
const API='https://api.sandbox.hit-pay.com/v1/payment-requests';
const allowed=['screening','tuition','registration','emgs','ia','prerequisite'];
function minor(value) {
  const s=String(value);
  if(!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole,dec='']=s.split('.');
  const n=Number(whole)*100+Number(dec.padEnd(2,'0'));
  return Number.isSafeInteger(n)?n:null;
}
function requireOrder(order){
  if(!order || !allowed.includes(order.kind) || !Number.isSafeInteger(order.amountMinor) || order.amountMinor<=0 ||
     !/^[A-Za-z0-9_-]{8,100}$/.test(order.orderId||'') || !order.reference) throw new Error('Invalid authoritative payment order');
}
function httpsUrl(value){
  const u=new URL(value);
  if(u.protocol!=='https:'||u.username||u.password) throw new Error('HTTPS required');
  return u;
}
export function verifyEventSignature(rawBody, signature, salt) {
  if(!salt || !/^[a-f0-9]{64}$/i.test(signature||'')) return false;
  if(!(typeof rawBody==='string'||Buffer.isBuffer(rawBody))) return false;
  const expected=createHmac('sha256',salt).update(rawBody).digest();
  return timingSafeEqual(expected,Buffer.from(signature,'hex'));
}
export function createSandboxHitPay({apiKey,redirectUrl,fetchImpl=fetch}){
  if(!apiKey) throw new Error('Sandbox API key required');
  const redirect=httpsUrl(redirectUrl).href;
  async function request(path,method,body){
    const r=await fetchImpl(API+path,{method,redirect:'error',signal:AbortSignal.timeout(15000),headers:{'X-BUSINESS-API-KEY':apiKey,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    if(!r.ok) throw new Error('HitPay request failed: '+r.status);
    return r.json();
  }
  return {
    // Caller must atomically reserve an ACC order before creating checkout. Do not auto-retry POST.
    async createCheckout(order){
      requireOrder(order);
      const result=await request('','POST',{amount:(order.amountMinor/100).toFixed(2),currency:'MYR',purpose:'International MBA ODL - '+order.kind,reference_number:order.orderId,redirect_url:redirect,allow_repeated_payments:false});
      const url=httpsUrl(result.url);
      if(url.hostname!=='securecheckout.sandbox.hit-pay.com') throw new Error('Unexpected checkout host');
      if(!result.id||result.reference_number!==order.orderId||minor(result.amount)!==order.amountMinor||String(result.currency).toUpperCase()!=='MYR') throw new Error('Payment request mismatch');
      return {requestId:result.id,checkoutUrl:url.href};
    },
    async verifyCheckout(order){
      requireOrder(order);
      if(!/^[a-zA-Z0-9-]{8,100}$/.test(order.requestId||'')) throw new Error('Invalid payment request ID');
      const result=await request('/'+encodeURIComponent(order.requestId),'GET');
      if(result.id!==order.requestId||result.reference_number!==order.orderId||minor(result.amount)!==order.amountMinor||String(result.currency).toUpperCase()!=='MYR') throw new Error('Payment request mismatch');
      // A server-verified completed payment request is a reconciliation candidate, not a ledger write.
      return {orderId:order.orderId,reference:order.reference,kind:order.kind,amountMinor:order.amountMinor,currency:'MYR',requestId:order.requestId,completed:result.status==='completed'};
    }
  };
}
