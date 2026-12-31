BEGIN;
CREATE FUNCTION public.acc_onboarding_claim_notification_for(p_ref text)
RETURNS TABLE(reference_no text,kind text,claim_id uuid,recipient text,subject text,body text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE q public.acc_onboarding_notification_outbox%ROWTYPE; current_email text; new_claim uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.acc_onboarding_notification_events e JOIN public.acc_loa_issuance l ON l.reference_no=e.reference_no AND l.gmail_message_id=e.loa_message_id WHERE e.reference_no=p_ref AND e.status='QUEUED' AND l.status='SENT') THEN RETURN; END IF;
 FOR q IN SELECT o.* FROM public.acc_onboarding_notification_outbox o WHERE o.reference_no=p_ref AND o.status='QUEUED' AND o.expires_at>now() ORDER BY o.kind FOR UPDATE SKIP LOCKED LOOP
  IF q.kind='ACADEMIC' THEN
   SELECT coordinator_email INTO current_email FROM public.acc_programme_coordinators WHERE programme_code=q.programme_code AND is_active;
  ELSE
   SELECT config->q.kind->>'email' INTO current_email FROM public.acc_onboarding_settings WHERE id='department';
  END IF;
  IF current_email IS DISTINCT FROM q.recipient OR NOT EXISTS(SELECT 1 FROM public.acc_onboarding_cases c WHERE c.reference_no=q.reference_no AND c.state->'tasks'->q.kind->>'notification'='QUEUED' AND c.state->'tasks'->q.kind->>'email'=q.recipient) THEN
   UPDATE public.acc_onboarding_notification_outbox o SET status='REVIEW_REQUIRED',body=NULL WHERE o.reference_no=q.reference_no AND o.kind=q.kind;
   UPDATE public.acc_onboarding_cases c SET state=jsonb_set(c.state,ARRAY['tasks',q.kind,'notification'],'"REVIEW_REQUIRED"'),version=version+1,updated_at=now() WHERE c.reference_no=q.reference_no;
   CONTINUE;
  END IF;
  new_claim=gen_random_uuid();
  UPDATE public.acc_onboarding_notification_outbox o SET status='SENDING',claim_id=new_claim,claimed_at=now() WHERE o.reference_no=q.reference_no AND o.kind=q.kind;
  UPDATE public.acc_onboarding_cases c SET state=jsonb_set(c.state,ARRAY['tasks',q.kind,'notification'],'"SENDING"'),version=version+1,updated_at=now() WHERE c.reference_no=q.reference_no;
  RETURN QUERY SELECT q.reference_no,q.kind,new_claim,q.recipient,q.subject,q.body;
 END LOOP;
END;$$;
REVOKE ALL ON FUNCTION public.acc_onboarding_claim_notification_for(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.acc_onboarding_claim_notification_for(text) TO service_role;
COMMIT;
