BEGIN;
CREATE TABLE public.acc_onboarding_student_outbox (
 reference_no text NOT NULL REFERENCES public.acc_onboarding_cases(reference_no),
 kind text NOT NULL CHECK(kind IN ('FEE_SCHEDULE','STUDENT_CARD','EMAIL_CREDENTIAL')),
 task_kind text NOT NULL CHECK(task_kind IN ('BURSARY','STUDENT_CARD','INSTITUTIONAL_EMAIL')),
 recipient text NOT NULL, subject text NOT NULL, body text, token_hash text NOT NULL,
 expires_at timestamptz NOT NULL, status text NOT NULL DEFAULT 'QUEUED' CHECK(status IN ('QUEUED','SENDING','SENT','REVIEW_REQUIRED')),
 claim_id uuid UNIQUE, claimed_at timestamptz, sent_at timestamptz,gmail_message_id text,
 PRIMARY KEY(reference_no,kind)
);
ALTER TABLE public.acc_onboarding_student_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.acc_onboarding_student_outbox FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.acc_onboarding_student_outbox TO service_role;
CREATE INDEX acc_onboarding_student_queue_idx ON public.acc_onboarding_student_outbox(status,expires_at);
CREATE FUNCTION public.acc_onboarding_complete_and_queue_student(
 p_ref text,p_version integer,p_state jsonb,p_kind text,p_payload text,p_hash text,p_expires timestamptz,p_recipient text,p_subject text,p_body text
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE k text; s text; valid boolean;
BEGIN
 k=CASE p_kind WHEN 'FEE_SCHEDULE' THEN 'BURSARY' WHEN 'STUDENT_CARD' THEN 'STUDENT_CARD' WHEN 'EMAIL_CREDENTIAL' THEN 'INSTITUTIONAL_EMAIL' END;
 IF k IS NULL OR p_state->'tasks'->k->>'status' IS DISTINCT FROM 'COMPLETED' THEN RAISE EXCEPTION 'Invalid artifact'; END IF;
 valid=coalesce(p_recipient ~* '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$',false)
 AND EXISTS(SELECT 1 FROM public.acc_loa_issuance l WHERE l.reference_no=p_ref AND l.status='SENT' AND lower(trim(l.recipient))=lower(trim(p_recipient)) AND l.matric_no=p_state->>'matric');
 s=CASE WHEN valid THEN 'QUEUED' ELSE 'REVIEW_REQUIRED' END;
 p_state=jsonb_set(p_state,ARRAY['tasks',k,'delivery'],to_jsonb(s));
 IF NOT public.acc_onboarding_complete_artifact(p_ref,p_version,p_state,p_kind,p_payload,p_hash,p_expires) THEN RETURN 'CONFLICT'; END IF;
 IF valid THEN
 INSERT INTO public.acc_onboarding_student_outbox(reference_no,kind,task_kind,recipient,subject,body,token_hash,expires_at)
 VALUES(p_ref,p_kind,k,p_recipient,p_subject,p_body,p_hash,p_expires);
 END IF;
 RETURN s;
END;$$;
CREATE FUNCTION public.acc_onboarding_claim_student()
RETURNS TABLE(reference_no text,kind text,claim_id uuid,recipient text,subject text,body text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE q public.acc_onboarding_student_outbox%ROWTYPE; cid uuid;
BEGIN
 FOR q IN SELECT o.* FROM public.acc_onboarding_student_outbox o WHERE (o.status='SENDING' AND o.claimed_at<now()-interval '2 hours') OR (o.status='QUEUED' AND o.expires_at<=now()) FOR UPDATE SKIP LOCKED LOOP
  UPDATE public.acc_onboarding_student_outbox o SET status='REVIEW_REQUIRED',body=NULL WHERE o.reference_no=q.reference_no AND o.kind=q.kind;
  UPDATE public.acc_onboarding_cases c SET state=jsonb_set(c.state,ARRAY['tasks',q.task_kind,'delivery'],'"REVIEW_REQUIRED"'),version=version+1,updated_at=now() WHERE c.reference_no=q.reference_no;
 END LOOP;
 LOOP
 SELECT o.* INTO q FROM public.acc_onboarding_student_outbox o WHERE o.status='QUEUED' ORDER BY o.expires_at,o.reference_no,o.kind LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.acc_loa_issuance l WHERE l.reference_no=q.reference_no AND l.status='SENT' AND lower(trim(l.recipient))=lower(trim(q.recipient)))
 OR NOT EXISTS(SELECT 1 FROM public.acc_onboarding_artifacts a WHERE a.reference_no=q.reference_no AND a.kind=q.kind AND a.token_hash=q.token_hash AND a.consumed_at IS NULL AND a.expires_at>now())
 OR NOT EXISTS(SELECT 1 FROM public.acc_onboarding_cases c WHERE c.reference_no=q.reference_no AND c.state->'tasks'->q.task_kind->>'delivery'='QUEUED') THEN
  UPDATE public.acc_onboarding_student_outbox o SET status='REVIEW_REQUIRED',body=NULL WHERE o.reference_no=q.reference_no AND o.kind=q.kind;
  UPDATE public.acc_onboarding_cases c SET state=jsonb_set(c.state,ARRAY['tasks',q.task_kind,'delivery'],'"REVIEW_REQUIRED"'),version=version+1,updated_at=now() WHERE c.reference_no=q.reference_no;
  CONTINUE;
 END IF;
 cid=gen_random_uuid();
 UPDATE public.acc_onboarding_student_outbox o SET status='SENDING',claim_id=cid,claimed_at=now() WHERE o.reference_no=q.reference_no AND o.kind=q.kind;
 UPDATE public.acc_onboarding_cases c SET state=jsonb_set(c.state,ARRAY['tasks',q.task_kind,'delivery'],'"SENDING"'),version=version+1,updated_at=now() WHERE c.reference_no=q.reference_no;
 RETURN QUERY SELECT q.reference_no,q.kind,cid,q.recipient,q.subject,q.body; RETURN;
 END LOOP;
END;$$;
CREATE FUNCTION public.acc_onboarding_finish_student(p_claim uuid,p_message_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE q public.acc_onboarding_student_outbox%ROWTYPE; s text;
BEGIN
 s=CASE WHEN p_message_id IS NOT NULL AND length(p_message_id) BETWEEN 8 AND 200 THEN 'SENT' ELSE 'REVIEW_REQUIRED' END;
 UPDATE public.acc_onboarding_student_outbox o SET status=s,body=NULL,gmail_message_id=CASE WHEN s='SENT' THEN p_message_id END,sent_at=CASE WHEN s='SENT' THEN now() END
 WHERE o.claim_id=p_claim AND o.status='SENDING' RETURNING o.* INTO q;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.acc_onboarding_cases c SET state=jsonb_set(c.state,ARRAY['tasks',q.task_kind,'delivery'],to_jsonb(s)),version=version+1,updated_at=now() WHERE c.reference_no=q.reference_no;
 RETURN true;
END;$$;
REVOKE ALL ON FUNCTION public.acc_onboarding_complete_and_queue_student(text,integer,jsonb,text,text,text,timestamptz,text,text,text),public.acc_onboarding_claim_student(),public.acc_onboarding_finish_student(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.acc_onboarding_complete_and_queue_student(text,integer,jsonb,text,text,text,timestamptz,text,text,text),public.acc_onboarding_claim_student(),public.acc_onboarding_finish_student(uuid,text) TO service_role;
COMMIT;
