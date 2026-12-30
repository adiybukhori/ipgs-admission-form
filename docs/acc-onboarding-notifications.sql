BEGIN;
CREATE TABLE public.acc_onboarding_notification_events (
 reference_no text PRIMARY KEY, loa_message_id text NOT NULL, status text NOT NULL CHECK(status IN ('QUEUED','REVIEW_REQUIRED')), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.acc_onboarding_notification_outbox (
 reference_no text NOT NULL REFERENCES public.acc_onboarding_notification_events(reference_no),
 kind text NOT NULL CHECK(kind IN ('ACADEMIC','BURSARY','STUDENT_CARD','INSTITUTIONAL_EMAIL')),
 programme_code text NOT NULL, recipient text NOT NULL CHECK(recipient ~* '^[a-z0-9._%+-]+@innovative\.edu\.my$'),
 subject text NOT NULL, body text, expires_at timestamptz NOT NULL, status text NOT NULL DEFAULT 'QUEUED' CHECK(status IN ('QUEUED','SENDING','SENT','REVIEW_REQUIRED')),
 claim_id uuid, claimed_at timestamptz, sent_at timestamptz, gmail_message_id text,
 PRIMARY KEY(reference_no,kind)
);
ALTER TABLE public.acc_onboarding_notification_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.acc_onboarding_notification_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.acc_onboarding_notification_events,public.acc_onboarding_notification_outbox FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.acc_onboarding_notification_events,public.acc_onboarding_notification_outbox TO service_role;
CREATE INDEX acc_onboarding_notification_queue_idx ON public.acc_onboarding_notification_outbox(status,expires_at);
CREATE FUNCTION public.acc_onboarding_queue_notifications(p_ref text,p_version integer,p_state jsonb,p_messages jsonb,p_programme text,p_loa_message text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.acc_loa_issuance WHERE reference_no=p_ref AND status='SENT' AND gmail_message_id=p_loa_message AND matric_no=p_state->>'matric') THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.acc_onboarding_notification_events WHERE reference_no=p_ref) THEN RETURN true; END IF;
 INSERT INTO public.acc_onboarding_notification_events(reference_no,loa_message_id,status) VALUES(p_ref,p_loa_message,'QUEUED') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN true; END IF;
 IF p_version=0 THEN
  INSERT INTO public.acc_onboarding_cases(reference_no,version,state) VALUES(p_ref,1,p_state) ON CONFLICT DO NOTHING;
 ELSE
  UPDATE public.acc_onboarding_cases SET version=version+1,state=p_state,updated_at=now() WHERE reference_no=p_ref AND version=p_version;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'Concurrent handover update'; END IF;
 INSERT INTO public.acc_onboarding_notification_outbox(reference_no,kind,programme_code,recipient,subject,body,expires_at)
 SELECT p_ref,m.kind,p_programme,m.recipient,m.subject,m.body,m.expires_at
 FROM jsonb_to_recordset(p_messages) AS m(kind text,recipient text,subject text,body text,expires_at timestamptz);
 RETURN true;
END;$$;
CREATE FUNCTION public.acc_onboarding_note_queue_failure(p_ref text,p_loa_message text)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=public,pg_temp AS $$
 INSERT INTO public.acc_onboarding_notification_events(reference_no,loa_message_id,status)
 SELECT p_ref,p_loa_message,'REVIEW_REQUIRED' WHERE EXISTS (SELECT 1 FROM public.acc_loa_issuance WHERE reference_no=p_ref AND status='SENT' AND gmail_message_id=p_loa_message)
 ON CONFLICT DO NOTHING;
$$;
CREATE FUNCTION public.acc_onboarding_claim_notification()
RETURNS TABLE(reference_no text,kind text,claim_id uuid,recipient text,subject text,body text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE q public.acc_onboarding_notification_outbox%ROWTYPE; current_email text; new_claim uuid;
BEGIN
 -- An interrupted or ambiguous send is never retried automatically.
 FOR q IN SELECT o.* FROM public.acc_onboarding_notification_outbox o WHERE (o.status='SENDING' AND o.claimed_at<now()-interval '2 hours') OR (o.status='QUEUED' AND o.expires_at<=now()) FOR UPDATE SKIP LOCKED LOOP
  UPDATE public.acc_onboarding_notification_outbox o SET status='REVIEW_REQUIRED',body=NULL WHERE o.reference_no=q.reference_no AND o.kind=q.kind;
  UPDATE public.acc_onboarding_cases c SET state=jsonb_set(c.state,ARRAY['tasks',q.kind,'notification'],'"REVIEW_REQUIRED"'),version=version+1,updated_at=now() WHERE c.reference_no=q.reference_no;
 END LOOP;
 LOOP
  SELECT o.* INTO q FROM public.acc_onboarding_notification_outbox o WHERE o.status='QUEUED' ORDER BY o.expires_at,o.reference_no,o.kind LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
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
  RETURN;
 END LOOP;
END;$$;
CREATE FUNCTION public.acc_onboarding_finish_notification(p_claim uuid,p_message_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE q public.acc_onboarding_notification_outbox%ROWTYPE; final_status text;
BEGIN
 final_status=CASE WHEN p_message_id IS NOT NULL AND length(p_message_id) BETWEEN 8 AND 200 THEN 'SENT' ELSE 'REVIEW_REQUIRED' END;
 UPDATE public.acc_onboarding_notification_outbox o SET status=final_status,body=NULL,gmail_message_id=CASE WHEN final_status='SENT' THEN p_message_id END,sent_at=CASE WHEN final_status='SENT' THEN now() END
 WHERE o.claim_id=p_claim AND o.status='SENDING' RETURNING o.* INTO q;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.acc_onboarding_cases c SET state=jsonb_set(c.state,ARRAY['tasks',q.kind,'notification'],to_jsonb(final_status)),version=version+1,updated_at=now() WHERE c.reference_no=q.reference_no;
 RETURN true;
END;$$;
REVOKE ALL ON FUNCTION public.acc_onboarding_queue_notifications(text,integer,jsonb,jsonb,text,text),public.acc_onboarding_note_queue_failure(text,text),public.acc_onboarding_claim_notification(),public.acc_onboarding_finish_notification(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.acc_onboarding_queue_notifications(text,integer,jsonb,jsonb,text,text),public.acc_onboarding_note_queue_failure(text,text),public.acc_onboarding_claim_notification(),public.acc_onboarding_finish_notification(uuid,text) TO service_role;
COMMIT;
