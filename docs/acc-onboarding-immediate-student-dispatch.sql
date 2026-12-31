BEGIN;
CREATE FUNCTION public.acc_onboarding_claim_student_for(p_ref text,p_kind text)
RETURNS TABLE(reference_no text,kind text,claim_id uuid,recipient text,subject text,body text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE q public.acc_onboarding_student_outbox%ROWTYPE; cid uuid;
BEGIN
 SELECT o.* INTO q FROM public.acc_onboarding_student_outbox o WHERE o.reference_no=p_ref AND o.kind=p_kind AND o.status='QUEUED' AND o.expires_at>now() FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.acc_loa_issuance l WHERE l.reference_no=q.reference_no AND l.status='SENT' AND lower(trim(l.recipient))=lower(trim(q.recipient)))
 OR NOT EXISTS(SELECT 1 FROM public.acc_onboarding_artifacts a WHERE a.reference_no=q.reference_no AND a.kind=q.kind AND a.token_hash=q.token_hash AND a.consumed_at IS NULL AND a.expires_at>now())
 OR NOT EXISTS(SELECT 1 FROM public.acc_onboarding_cases c WHERE c.reference_no=q.reference_no AND c.state->'tasks'->q.task_kind->>'delivery'='QUEUED' AND c.state->'tasks'->q.task_kind->>'status'='COMPLETED') THEN
  UPDATE public.acc_onboarding_student_outbox o SET status='REVIEW_REQUIRED',body=NULL WHERE o.reference_no=q.reference_no AND o.kind=q.kind;
  UPDATE public.acc_onboarding_cases c SET state=jsonb_set(c.state,ARRAY['tasks',q.task_kind,'delivery'],'"REVIEW_REQUIRED"'),version=version+1,updated_at=now() WHERE c.reference_no=q.reference_no;
  RETURN;
 END IF;
 cid=gen_random_uuid();
 UPDATE public.acc_onboarding_student_outbox o SET status='SENDING',claim_id=cid,claimed_at=now() WHERE o.reference_no=q.reference_no AND o.kind=q.kind;
 UPDATE public.acc_onboarding_cases c SET state=jsonb_set(c.state,ARRAY['tasks',q.task_kind,'delivery'],'"SENDING"'),version=version+1,updated_at=now() WHERE c.reference_no=q.reference_no;
 RETURN QUERY SELECT q.reference_no,q.kind,cid,q.recipient,q.subject,q.body; RETURN;
END;$$;
REVOKE ALL ON FUNCTION public.acc_onboarding_claim_student_for(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.acc_onboarding_claim_student_for(text,text) TO service_role;
COMMIT;
