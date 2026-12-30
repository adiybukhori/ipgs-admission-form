-- Additive only. No historical records are updated.
BEGIN;
CREATE TABLE IF NOT EXISTS public.acc_onboarding_cases (
  reference_no text PRIMARY KEY CHECK (reference_no ~ '^IUC-ADM-[A-Za-z0-9-]+$'),
  version integer NOT NULL DEFAULT 0 CHECK(version>=0),
  state jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(state)='object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.acc_onboarding_settings (
  id text PRIMARY KEY CHECK (id='department'),
  version integer NOT NULL DEFAULT 0,
  config jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(config)='object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.acc_onboarding_artifacts (
  reference_no text NOT NULL REFERENCES public.acc_onboarding_cases(reference_no),
  kind text NOT NULL CHECK(kind IN ('FEE_SCHEDULE','STUDENT_CARD','EMAIL_CREDENTIAL')),
  version integer NOT NULL DEFAULT 1,
  payload text NOT NULL CHECK(length(payload)<=3000000),
  token_hash text CHECK(token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(reference_no,kind)
);
ALTER TABLE public.acc_onboarding_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.acc_onboarding_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.acc_onboarding_artifacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.acc_onboarding_cases, public.acc_onboarding_settings, public.acc_onboarding_artifacts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.acc_onboarding_cases, public.acc_onboarding_settings, public.acc_onboarding_artifacts TO service_role;
CREATE OR REPLACE FUNCTION public.acc_onboarding_complete_artifact(
 p_ref text,p_version integer,p_state jsonb,p_kind text,p_payload text,p_hash text,p_expires timestamptz
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
BEGIN
 UPDATE public.acc_onboarding_cases SET state=p_state,version=version+1,updated_at=now()
 WHERE reference_no=p_ref AND version=p_version;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO public.acc_onboarding_artifacts(reference_no,kind,payload,token_hash,expires_at,created_at)
 VALUES(p_ref,p_kind,p_payload,p_hash,p_expires,now())
 ON CONFLICT(reference_no,kind) DO UPDATE SET payload=excluded.payload,token_hash=excluded.token_hash,
 expires_at=excluded.expires_at,consumed_at=NULL,version=acc_onboarding_artifacts.version+1,created_at=now();
 RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.acc_onboarding_complete_artifact(text,integer,jsonb,text,text,text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.acc_onboarding_complete_artifact(text,integer,jsonb,text,text,text,timestamptz) TO service_role;
COMMIT;
