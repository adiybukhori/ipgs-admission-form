BEGIN;
CREATE TABLE public.acc_onboarding_weekly_summary (
 week_start date NOT NULL,kind text NOT NULL,recipient text NOT NULL,claim_id uuid NOT NULL UNIQUE,
 status text NOT NULL CHECK(status IN ('SENDING','SENT','REVIEW_REQUIRED')),claimed_at timestamptz NOT NULL DEFAULT now(),gmail_message_id text,
 PRIMARY KEY(week_start,kind,recipient)
);
ALTER TABLE public.acc_onboarding_weekly_summary ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.acc_onboarding_weekly_summary FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.acc_onboarding_weekly_summary TO service_role;
CREATE FUNCTION public.acc_onboarding_claim_weekly_summary()
RETURNS TABLE(kind text,recipient text,claim_id uuid,subject text,body text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE wk date; r record; cid uuid; local_time timestamp;
BEGIN
 local_time=now() AT TIME ZONE 'Asia/Kuala_Lumpur';
 IF extract(isodow from local_time)<>5 OR local_time::time<time '15:00' THEN RETURN; END IF;
 wk=date_trunc('week',local_time)::date;
 UPDATE public.acc_onboarding_weekly_summary s SET status='REVIEW_REQUIRED' WHERE s.status='SENDING' AND s.claimed_at<now()-interval '2 hours';
 FOR r IN
 SELECT o.kind,o.recipient,
 count(*) AS total,
 count(*) FILTER(WHERE c.state->'tasks'->o.kind->>'status'='COMPLETED') AS completed,
 string_agg(o.reference_no,', ' ORDER BY o.reference_no) FILTER (WHERE c.state->'tasks'->o.kind->>'status' IS DISTINCT FROM 'COMPLETED') AS pending_refs,
 string_agg(o.reference_no,', ' ORDER BY o.reference_no) FILTER (WHERE c.state->'tasks'->o.kind->>'status'='COMPLETED' AND o.sent_at >= wk::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur') AS completed_this_week,
 count(*) FILTER(WHERE o.sent_at >= wk::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur') AS this_week
 FROM public.acc_onboarding_notification_outbox o JOIN public.acc_onboarding_cases c ON c.reference_no=o.reference_no
 WHERE o.status='SENT' AND c.state->'tasks'->o.kind->>'email'=o.recipient
 AND CASE WHEN o.kind='ACADEMIC' THEN EXISTS(SELECT 1 FROM public.acc_programme_coordinators d WHERE d.programme_code=o.programme_code AND d.is_active AND d.coordinator_email=o.recipient)
 ELSE EXISTS(SELECT 1 FROM public.acc_onboarding_settings s WHERE s.id='department' AND s.config->o.kind->>'email'=o.recipient) END
 GROUP BY o.kind,o.recipient
 HAVING count(*) FILTER(WHERE c.state->'tasks'->o.kind->>'status' IS DISTINCT FROM 'COMPLETED' OR o.sent_at >= wk::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur')>0
 LOOP
 cid=gen_random_uuid();
 INSERT INTO public.acc_onboarding_weekly_summary(week_start,kind,recipient,claim_id,status) VALUES(wk,r.kind,r.recipient,cid,'SENDING') ON CONFLICT DO NOTHING;
 IF FOUND THEN
 RETURN QUERY SELECT r.kind,r.recipient,cid,('[ACC Weekly] '||r.kind||' — '||wk::text)::text,
 ('Dear Team,'||E'\n\n'||'Weekly ACC onboarding summary:'||E'\n'||'New notifications sent this week: '||r.this_week||E'\n'||'Total confirmed notifications: '||r.total||E'\n'||'Completed: '||r.completed||E'\n'||'Pending: '||(r.total-r.completed)||E'\n\n'||'Pending references: '||coalesce(r.pending_refs,'None')||E'\n'||'Completed references from this week: '||coalesce(r.completed_this_week,'None')||E'\n\n'||'Please refer to the original task email for the secure action link. Contact Registry if the link has expired.'||E'\n\nIPGS Registry')::text;
 RETURN;
 END IF;
 END LOOP;
END;$$;
CREATE FUNCTION public.acc_onboarding_finish_weekly(p_claim uuid,p_message_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
BEGIN
 UPDATE public.acc_onboarding_weekly_summary s SET status=CASE WHEN p_message_id IS NOT NULL AND length(p_message_id) BETWEEN 8 AND 200 THEN 'SENT' ELSE 'REVIEW_REQUIRED' END,gmail_message_id=p_message_id WHERE s.claim_id=p_claim AND s.status='SENDING';
 RETURN FOUND;
END;$$;
REVOKE ALL ON FUNCTION public.acc_onboarding_claim_weekly_summary(),public.acc_onboarding_finish_weekly(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.acc_onboarding_claim_weekly_summary(),public.acc_onboarding_finish_weekly(uuid,text) TO service_role;
COMMIT;
