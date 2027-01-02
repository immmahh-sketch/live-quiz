-- ---------------------------------------------------------------------
-- Work on the question bank inside the database, and send back only the
-- rows that are wanted. Reading a whole type in the quiz-api function to
-- check for repeats, change one item or fill a browse screen cost up to
-- 8 MB of the Free plan's 5 GB monthly egress a time (2 Jan 2027).
--
-- Only functions: no table, column or row is changed by running this.
-- ---------------------------------------------------------------------

-- norm() as the quiz-api function has it: lower case, no accents or punctuation, no leading article
create or replace function quiz_norm(s text) returns text language sql immutable as $$
  select regexp_replace(btrim(regexp_replace(replace(
    regexp_replace(normalize(lower(coalesce(s, '')), nfd), '[\u0300-\u036f]', '', 'g'),
    '&', ' and '), '[^a-z0-9]+', ' ', 'g')), '^(the|a|an) ', '')
$$;

-- bankKey(): what makes two items the same question
-- (plpgsql, which keeps its plan from row to row: as SQL functions these were several times slower)
create or replace function quiz_bank_key(q jsonb) returns text language plpgsql immutable as $$
declare kind text := q->>'kind'; typ text := q->>'type'; m jsonb := q->'media';
begin
  if kind = 'conundrum' then return 'cn:' || quiz_norm(q->'answers'->>0); end if;
  if typ = 'unique' then
    return 'uq:' || quiz_norm((
      select string_agg(case when jsonb_typeof(e.p) = 'string' then e.p #>> '{}' else coalesce(e.p->>'p', '') end, ' ' order by e.o)
      from jsonb_array_elements(case when jsonb_typeof(q->'prompts') = 'array' then q->'prompts' else '[]'::jsonb end) with ordinality as e(p, o)
      where e.o <= 4));
  end if;
  if kind = 'reveal' then return 'rv:' || quiz_norm(q->'answers'->>0); end if;
  if m->>'kind' = 'youtube' and coalesce(m->>'videoId', '') <> '' then return 'yt:' || (m->>'videoId'); end if;
  if m->>'kind' = 'image' and coalesce(m->>'source', '') <> '' and coalesce(q->>'text', '') ~* 'which .*(flag|picture|this)' then return 'img:' || (m->>'source'); end if;
  if typ in ('dingbat', 'twenty') then return quiz_norm(q->'answers'->>0); end if;
  if typ = 'tune' then return quiz_norm(concat(q->>'track', ' ', q->>'artist')); end if;
  if typ = 'pin' then return quiz_norm(coalesce(nullif(q->>'place', ''), q->>'text')); end if;
  return quiz_norm(coalesce(nullif(q->>'phrase', ''), q->>'text'));
end $$;

-- the named text of every element of a list inside an item, joined in order
create or replace function quiz_bank_join(list jsonb, field text, other text) returns text language sql immutable as $$
  select coalesce(string_agg(coalesce(nullif(e.v->>field, ''), e.v->>other, ''), ' ' order by e.o), '')
  from jsonb_array_elements(case when jsonb_typeof(list) = 'array' then list else '[]'::jsonb end) with ordinality as e(v, o)
$$;

-- bankAnswer(): the right answer as plain text
create or replace function quiz_bank_answer(q jsonb) returns text language plpgsql immutable as $$
begin
  return coalesce(case q->>'type'
    when 'choice' then (select o->>'text' from jsonb_array_elements(case when jsonb_typeof(q->'options') = 'array' then q->'options' else '[]'::jsonb end) o where o->>'id' = q->>'correct' limit 1)
    when 'tf' then q->>'answer'
    when 'wheel' then q->>'phrase'
    when 'pin' then q->>'place'
    when 'tune' then concat(q->>'track', ' ', q->>'artist')
    when 'smash' then concat(q->>'pictureAnswer', ' ', q->>'clueAnswer')
    when 'order' then quiz_bank_join(coalesce(q->'items', q->'pairs'), 'text', 'left')
    when 'sort' then quiz_bank_join(coalesce(q->'items', q->'pairs'), 'text', 'left')
    when 'match' then quiz_bank_join(coalesce(q->'items', q->'pairs'), 'text', 'left')
    when 'wipeout' then quiz_bank_join(q->'right', 'text', 'text')
    when 'race' then quiz_bank_join(q->'bank', 'text', 'text')
    when 'cards' then quiz_bank_join(q->'cards', 'label', 'label')
    else q->'answers'->>0
  end, '');
end $$;

-- The rows of a type that any of these questions might repeat. It errs on the generous side: the quiz-api
-- function's nearDuplicate() still makes the decision, on these few rows instead of the whole type.
-- probes: [{ key, words: [...], answer, list }]
create or replace function quiz_bank_alike(t text, probes jsonb, stop text[], survey_stop text[]) returns jsonb
-- reads every row of the type, so it gets longer than the 8 seconds other requests have
language sql stable set statement_timeout = '30s' as $$
  with p as (
    select e.o as i, coalesce(e.x->>'key', '') as k, coalesce(e.x->>'answer', '') as a, coalesce((e.x->>'list')::boolean, false) as l,
           array(select jsonb_array_elements_text(coalesce(e.x->'words', '[]'::jsonb))) as w
    from jsonb_array_elements(probes) with ordinality as e(x, o)
  ),
  r as materialized (
    select id, quiz_bank_key(q) as k, coalesce(q->>'kind', '') = 'survey' as survey from quiz_bank where type = t
  ),
  rw as materialized (
    select distinct r.id, u.w
    from r cross join lateral unnest(string_to_array(case when position(':' in r.k) > 0 then quiz_norm(r.k) else r.k end, ' ')) as u(w)
    where length(u.w) >= 3 and u.w <> all(stop) and not (r.survey and u.w = any(survey_stop))
      and exists (select 1 from p where cardinality(p.w) > 0)
  ),
  size as (select id, count(*) as n from rw group by id),
  pw as (select p.i, u.w, cardinality(p.w) as n from p cross join lateral unnest(p.w) as u(w)),
  hit as (select pw.i, rw.id, count(*) as s, min(pw.n) as pn from pw join rw on rw.w = pw.w group by pw.i, rw.id),
  near as (
    select h.id, h.i, h.s >= 0.75 * least(h.pn, s.n) as sure
    from hit h join size s on s.id = h.id
    where h.s >= 0.4 * least(h.pn, s.n)
  ),
  found as (
    select r.id from r join p on r.k = p.k where p.k <> ''
    union
    select b.id from quiz_bank b join p on p.l and p.a <> '' where b.type = t and quiz_norm(quiz_bank_answer(b.q)) = p.a
    union
    select n.id from near n join p on p.i = n.i join quiz_bank b on b.id = n.id
    where n.sure or (p.a <> '' and quiz_norm(quiz_bank_answer(b.q)) = p.a)
  )
  select coalesce(jsonb_agg(b.q order by b.pos), '[]'::jsonb) from quiz_bank b where b.id in (select id from found)
$$;

-- A themed pick: the unused rows that share a telling word with the round's brief (or are named by it), plus
-- the words that counted. A word counts only when it turns up in no more than 3% of the type (at least 8 rows).
create or replace function quiz_bank_themed(t text, words text[], about text, fallback int) returns jsonb
language sql volatile as $$
  with r as materialized (
    select id, pos, q, quiz_norm(q->>'category') as cat, quiz_norm(q->>'text') as txt,
      string_to_array(quiz_norm(concat_ws(' ', q->>'category',
        (select string_agg(x, ' ') from jsonb_array_elements_text(case when jsonb_typeof(q->'tags') = 'array' then q->'tags' else '[]'::jsonb end) x),
        q->>'text', q->>'place', q->>'phrase',
        (select string_agg(x, ' ') from jsonb_array_elements_text(case when jsonb_typeof(q->'answers') = 'array' then q->'answers' else '[]'::jsonb end) x))), ' ') as have
    from quiz_bank where type = t and not used
  ),
  want as materialized (
    select u.w from unnest(words) as u(w)
    where (select count(*) from r where u.w = any(r.have)) <= greatest(8, round((select count(*) from r) * 0.03))
  ),
  m as (
    select id from r
    where (length(cat) >= 4 and position(' ' || cat || ' ' in about) > 0)
       or (length(txt) >= 6 and position(' ' || txt || ' ' in about) > 0)
       or have && array(select w from want)
  ),
  spare as (select id from r where fallback > 0 order by random() limit greatest(fallback, 0))
  select jsonb_build_object(
    'words', coalesce((select jsonb_agg(w) from want), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(q order by pos) from r where id in (select id from m union select id from spare)), '[]'::jsonb))
$$;

-- One page of a type for the builder's browse screen, with the counts above it. cat null = every category.
create or replace function quiz_bank_page(t text, cat text, show text, diff text, find text, lim int, off int) returns jsonb
language sql stable as $$
  with b as materialized (
    select q, pos, used, difficulty, category, coalesce(q->'used'->>'rejected', 'false') = 'true' as rej
    from quiz_bank where type = t and (cat is null or category = cat)
  ),
  f as materialized (
    select q, pos from b
    where (show = 'all' or (show = 'rejected' and rej) or (show = 'fresh' and not used) or (show = 'used' and used and not rej))
      and (diff = 'all' or (diff = 'unrated' and difficulty not in ('easy', 'medium', 'hard')) or difficulty = diff)
      and (coalesce(find, '') = '' or position(lower(find) in lower(concat_ws(' ', q->>'text', q->>'phrase', q->>'place',
            quiz_bank_answer(q), q->>'answer1', q->>'answer2', q->>'smash', category))) > 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from b),
    'unused', (select count(*) from b where not used),
    'rejected', (select count(*) from b where rej),
    'matched', (select count(*) from f),
    'rows', coalesce((select jsonb_agg(x.q order by x.pos) from (select q, pos from f order by pos limit least(greatest(lim, 1), 500) offset greatest(off, 0)) x), '[]'::jsonb))
$$;

create or replace function quiz_bank_count(t text) returns int language sql stable as $$
  select count(*)::int from quiz_bank where type = t
$$;

-- The bank panel's counts, one line per type and category: [type, category, used, easy, medium, hard, unrated]
-- (the last four are unused items)
create or replace function quiz_bank_tally() returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_array(type, category, u, e, m, h, x) order by type, category), '[]'::jsonb)
  from (
    select type, category,
      coalesce(sum(n) filter (where used), 0) as u,
      coalesce(sum(n) filter (where not used and difficulty = 'easy'), 0) as e,
      coalesce(sum(n) filter (where not used and difficulty = 'medium'), 0) as m,
      coalesce(sum(n) filter (where not used and difficulty = 'hard'), 0) as h,
      coalesce(sum(n) filter (where not used and difficulty not in ('easy', 'medium', 'hard')), 0) as x
    from quiz_bank_counts group by type, category
  ) g
$$;

-- Restock: everything a finished quiz took from the bank goes back to fresh (rejected stays rejected).
create or replace function quiz_bank_release(quiz text) returns jsonb language sql volatile as $$
  with u as (
    update quiz_bank set q = q - 'used', used = false
    where used and q->'used'->>'quiz' = quiz and coalesce(q->'used'->>'rejected', 'false') <> 'true'
    returning type
  )
  select coalesce(jsonb_object_agg(type, n), '{}'::jsonb) from (select type, count(*) as n from u group by type) x
$$;

-- only the quiz-api function (service role) may call any of these
do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname in ('quiz_norm', 'quiz_bank_key', 'quiz_bank_join', 'quiz_bank_answer', 'quiz_bank_alike', 'quiz_bank_themed', 'quiz_bank_page', 'quiz_bank_count', 'quiz_bank_tally', 'quiz_bank_release')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
