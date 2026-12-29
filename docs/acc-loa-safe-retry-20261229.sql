alter table public.acc_loa_jobs add column if not exists auto_retry_count integer not null default 0 check(auto_retry_count between 0 and 3);
create table if not exists public.acc_loa_retry_history (
 id bigint generated always as identity primary key,
 reference_no text not null,
 retry_mode text not null check(retry_mode in ('AUTO','MANUAL')),
 actor text not null,
 job_snapshot jsonb not null,
 ledger_snapshot jsonb not null,
 retried_at timestamptz not null default now()
);
alter table public.acc_loa_retry_history enable row level security;
revoke all on public.acc_loa_retry_history from public, anon, authenticated;
grant select,insert on public.acc_loa_retry_history to service_role;
grant usage,select on sequence public.acc_loa_retry_history_id_seq to service_role;

create or replace function public.acc_loa_requeue_safe(p_ref text,p_mode text,p_actor text)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
declare j public.acc_loa_jobs%rowtype; l public.acc_loa_issuance%rowtype;
begin
 if p_mode not in ('AUTO','MANUAL') or p_mode is null or p_ref is null or p_ref not like 'IUC-ADM-V2-%' then return false; end if;
 perform pg_advisory_xact_lock(72361127);
 select * into j from public.acc_loa_jobs where reference_no=p_ref for update;
 if not found or j.status<>'REVIEW_REQUIRED' or j.kind<>'ISSUE' or j.revision<>1 then return false; end if;
 select * into l from public.acc_loa_issuance where reference_no=p_ref for update;
 if not found or l.status<>'REVIEW_REQUIRED' or l.revision<>1 or l.matric_no<>j.matric_no or l.recipient is not null or l.sent_at is not null or l.gmail_message_id is not null or l.pdf_files is distinct from '[]'::jsonb then return false; end if;
 if l.failure_reason is null or not (l.failure_reason='ACC gateway pdf failed; inspect gateway and ledger. No automatic retry.' or l.failure_reason ~ '^PDF_GATEWAY_TRANSIENT_HTTP_(429|5[0-9]{2})$') then return false; end if;
 if p_mode='AUTO' and (j.auto_retry_count>=3 or l.failure_reason !~ '^PDF_GATEWAY_TRANSIENT_HTTP_(429|5[0-9]{2})$') then return false; end if;
 if not exists(select 1 from public.acc_application_admin a where a.reference_no=p_ref and a.sky_activation_status='ACTIVATED' and a.sky_student_id=j.matric_no) then return false; end if;
 if exists(select 1 from public.acc_loa_revision_requests r where r.reference_no=p_ref) then return false; end if;
 insert into public.acc_loa_retry_history(reference_no,retry_mode,actor,job_snapshot,ledger_snapshot) values(p_ref,p_mode,left(coalesce(nullif(p_actor,''),'Registry'),120),to_jsonb(j),to_jsonb(l));
 delete from public.acc_loa_issuance where reference_no=p_ref;
 update public.acc_loa_jobs set status='QUEUED', failure_reason=null, dispatch_token=null,dispatch_at=null,started_at=null,updated_at=now(),auto_retry_count=j.auto_retry_count+case when p_mode='AUTO' then 1 else 0 end where reference_no=p_ref;
 return true;
end;$$;
revoke all on function public.acc_loa_requeue_safe(text,text,text) from public,anon,authenticated;
grant execute on function public.acc_loa_requeue_safe(text,text,text) to service_role;